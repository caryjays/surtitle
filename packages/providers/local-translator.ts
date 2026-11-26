import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { DEFAULT_PAIR, Source, Translation, inPair, type Pair, type Script, type TranslationDiagnostic, type TranslationInput } from '../protocol/index.ts';
import { profile } from '../protocol/languages.ts';
import type { PartialTranslation, Translator } from './types.ts';
import { chatMessages, extractObject, partialObject } from './chat.ts';

const Reply = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }).strict(),
  z.object({ type: z.literal('error') }).strict(),
  z.object({ type: z.literal('cancelled'), id: z.string().uuid() }).strict(),
  z.object({ type: z.literal('partial'), id: z.string().uuid(), text: z.string().max(16_000) }).strict(),
  z.object({ type: z.literal('result'), id: z.string().uuid(), text: z.string().max(16_000), inferenceMs: z.number().nonnegative().max(600_000),
    promptTokens: z.number().int().nonnegative(), generationTokens: z.number().int().nonnegative(), finish: z.string().max(20),
    cachedTokens: z.number().int().nonnegative().optional(), firstTokenMs: z.number().nonnegative().max(600_000).optional() }).strict(),
]);
type Result = Extract<z.infer<typeof Reply>, { type: 'result' }>;
// Pinned in scripts/local/translators.json.
export const LOCAL_TRANSLATION_MODELS = ['qwen3.5-4b-q4', 'qwen3.5-2b-q4'] as const;
export type LocalTranslationModel = typeof LOCAL_TRANSLATION_MODELS[number];
export type LocalTranslatorOptions = {
  model: LocalTranslationModel; python?: string; pair?: Pair; script?: Script | null; instructions?: string; maxTokens?: number;
  startupTimeoutMs?: number; workerFactory?: () => ChildProcessWithoutNullStreams;
  // Reuse the model state of the start that prompts share instead of computing it for every request. On unless false.
  promptCache?: boolean;
  // When the direction is known, the reply's opening up to its text is given to the model, not generated. On unless false.
  replyOpening?: boolean;
  // When the direction is known, writing the target language's profile lists as foreign cannot be generated. On unless false.
  scriptGuard?: boolean;
  // Compute the start of the next request, everything before its text, ahead of it. Off unless true, an experiment that
  // only replays set, and only with promptCache: replies can differ in wording from those of a request read in one pass.
  prepare?: boolean;
  // Per-request generation timing, for the eval and the service's diagnostics. Never text. cachedTokens: prompt tokens
  // whose model state was reused; firstTokenMs: from the worker starting the request to its first generated token.
  onTiming?: (timing: { inferenceMs: number; promptTokens: number; generationTokens: number; cachedTokens?: number; firstTokenMs?: number }) => void;
};
// Stands where a request's text will be while its start is prepared; the worker is sent what comes before it.
const TEXT_MARK = '\u0001surtitle-text\u0001';

// A translation model on this Mac behind a stdio worker: no port, no network, no key. One request generates at a time;
// the rest wait in the worker's queue. A worker that exits is started again by the next request.
export class LocalTranslator implements Translator {
  private worker?: ChildProcessWithoutNullStreams;
  private starting?: Promise<void>;
  private output = '';
  private pending = new Map<string, { resolve: (r: Result) => void; reject: (e: Error) => void; partial: (text: string) => void }>();
  constructor(private options: LocalTranslatorOptions) {}
  // Loads and warms the model; the service calls it at startup so the first caption does not pay for the load.
  start() {
    this.starting ??= new Promise<void>((resolve, reject) => {
      const worker = this.options.workerFactory?.() ?? spawn(this.options.python ?? '.local/venv/bin/python',
        ['-u', 'scripts/local/translate_worker.py', this.options.model, ...(this.options.promptCache === false ? [] : ['--prompt-cache'])], {
          // No .env, API key, HF token, PYTHONPATH or arbitrary parent environment reaches the worker.
          env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'en_US.UTF-8',
            HF_HUB_OFFLINE: '1', HF_HUB_DISABLE_IMPLICIT_TOKEN: '1', PYTHONUNBUFFERED: '1' },
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      this.worker = worker; this.output = '';
      let ready = false;
      const deadline = setTimeout(() => fail(), this.options.startupTimeoutMs ?? 120_000);
      const fail = () => {
        clearTimeout(deadline);
        if (this.worker !== worker) return;
        this.worker = undefined; this.starting = undefined;
        worker.stdin.destroy(); worker.kill('SIGKILL');
        for (const job of this.pending.values()) job.reject(new Error('local translation unavailable'));
        this.pending.clear();
        if (!ready) reject(new Error('local translation unavailable'));
      };
      worker.stderr.resume(); // Never print raw inference errors or caption text.
      worker.on('error', fail); worker.on('exit', fail); worker.stdin.on('error', fail);
      worker.stdout.setEncoding('utf8');
      worker.stdout.on('data', (chunk: string) => {
        this.output += chunk;
        if (this.output.length > 64_000) { fail(); return; }
        let end: number;
        while ((end = this.output.indexOf('\n')) >= 0) {
          const line = this.output.slice(0, end); this.output = this.output.slice(end + 1);
          let reply: z.infer<typeof Reply>;
          try { reply = Reply.parse(JSON.parse(line)); } catch { fail(); return; }
          if (reply.type === 'ready') { if (ready) { fail(); return; } ready = true; clearTimeout(deadline); resolve(); }
          else if (reply.type === 'error') { fail(); return; }
          else if (reply.type === 'partial') this.pending.get(reply.id)?.partial(reply.text);
          else {
            const job = this.pending.get(reply.id); this.pending.delete(reply.id);
            if (reply.type === 'result') job?.resolve(reply); else job?.reject(new Error('cancelled'));
          }
        }
      });
    });
    return this.starting;
  }
  // The request as the worker is asked it: its direction and the context rows it carries.
  private direct(input: TranslationInput, pair: Pair): TranslationInput {
    // A 4B model given Auto often rewrites the source in its own language instead of translating it. In Auto, the
    // recognizer's language of the pair sets the direction; with no such language the model still decides.
    const source = input.mode === 'auto' && input.sourceLanguage && inPair(pair, input.sourceLanguage) ? input.sourceLanguage : null;
    // Two languages in one script: right after the speech switches language, context rows going the other way pull the
    // model into answering in the source language or calling it unknown, so only rows of this row's language are sent.
    const oneScript = profile(pair[0]).scoring === profile(pair[1]).scoring;
    const context = source && oneScript && input.context ? input.context.filter(row => row.source === source) : input.context;
    return source ? { ...input, mode: `${source}-${pair.find(l => l !== source)}`, ...(context ? { context } : {}) } : input;
  }
  // The request expected next, without its text: the worker computes the model state for everything before the text while
  // nothing waits on it, so the request itself has only its text left to read. A guess that turns out wrong, a row in the
  // other language or with other context, costs the request nothing: it is served as if this had not been called.
  prepare(input: Omit<TranslationInput, 'text'>) {
    if (!this.options.prepare || this.options.promptCache === false || !this.worker || this.pending.size) return;
    const pair = this.options.pair ?? DEFAULT_PAIR;
    let system: string, user: string;
    try { ({ system, user } = chatMessages(this.direct({ ...input, text: TEXT_MARK }, pair), this.options.instructions, pair, this.options.script)); } catch { return; }
    const mark = JSON.stringify(TEXT_MARK).slice(1, -1), cut = user.lastIndexOf(mark);
    if (cut < 0 || user.slice(cut + mark.length) !== '"}') return;
    this.worker.stdin.write(JSON.stringify({ prepare: randomUUID(), system, user: user.slice(0, cut) }) + '\n');
  }
  async translate(input: TranslationInput, signal: AbortSignal, diagnostic?: (value: TranslationDiagnostic) => void,
    partial?: (value: PartialTranslation) => void) {
    const pair = this.options.pair ?? DEFAULT_PAIR;
    const directed = this.direct(input, pair);
    try { await this.start(); } catch { diagnostic?.({ response: 'network-error' }); throw new Error('local translation unavailable'); }
    if (signal.aborted) throw new Error('cancelled');
    const first = await this.ask(directed, pair, signal, diagnostic, partial);
    // The source text handed back as its own translation, seen for a fragment after context in its language: ask once
    // more without the context. A name alone comes back unchanged both times and stands.
    const echoed = first.source !== 'unknown' && first.text.trim() === input.text.trim() && directed.context?.length;
    return echoed && !signal.aborted ? this.ask({ ...directed, context: [] }, pair, signal, diagnostic, partial) : first;
  }
  private async ask(input: TranslationInput, pair: Pair, signal: AbortSignal, diagnostic?: (value: TranslationDiagnostic) => void,
    partial?: (value: PartialTranslation) => void) {
    const { system, user } = chatMessages(input, this.options.instructions, pair, this.options.script);
    const id = randomUUID(); const worker = this.worker!;
    let shown = '';
    const progress = (reply: string) => {
      const value = partialObject(reply);
      if (!partial || !value || value.text === shown) return;
      const source = Source.safeParse(value.source), target = Source.safeParse(value.target);
      if (!source.success || !target.success) return;
      shown = value.text; partial({ source: source.data, target: target.data, text: value.text });
    };
    const result = await new Promise<Result>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, partial: progress });
      // A timeout, clear or new session stops the generation instead of letting it hold the model.
      signal.addEventListener('abort', () => {
        if (!this.pending.delete(id)) return;
        reject(new Error('cancelled'));
        if (this.worker === worker) worker.stdin.write(JSON.stringify({ cancel: id }) + '\n');
      }, { once: true });
      const direction = /^([a-z]{2,3})-([a-z]{2,3})$/.exec(input.mode);
      const opening = this.options.replyOpening !== false && direction ? { opening: `{"source":"${direction[1]}","target":"${direction[2]}","text":"` } : {};
      const avoid = this.options.scriptGuard !== false && direction ? profile(direction[2]!).foreign : undefined;
      worker.stdin.write(JSON.stringify({ id, system, user, maxTokens: this.options.maxTokens ?? 512, ...opening, ...(avoid ? { avoid } : {}) }) + '\n');
    });
    this.options.onTiming?.({ inferenceMs: result.inferenceMs, promptTokens: result.promptTokens, generationTokens: result.generationTokens,
      cachedTokens: result.cachedTokens, firstTokenMs: result.firstTokenMs });
    if (result.finish === 'length') { diagnostic?.({ response: 'incomplete', outputTokenLimitReached: true }); throw new Error('incomplete translation'); }
    try {
      const translation = Translation.parse(extractObject(result.text));
      diagnostic?.({ response: 'completed', outputTokenLimitReached: false });
      return translation;
    } catch {
      diagnostic?.({ response: 'invalid' });
      throw new Error('translation response unavailable');
    }
  }
  setPair(pair: Pair, script?: Script | null) { this.options = { ...this.options, pair, script: script ?? null }; }
  close() {
    const worker = this.worker; this.worker = undefined; this.starting = undefined;
    for (const job of this.pending.values()) job.reject(new Error('closed'));
    this.pending.clear();
    worker?.stdin.destroy(); worker?.kill('SIGKILL');
  }
}
