import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { LocalTranslator } from '../packages/providers/local-translator.ts';
import { partialObject } from '../packages/providers/chat.ts';
import { PROFILES } from '../packages/protocol/languages.ts';
import type { TranslationDiagnostic } from '../packages/protocol/index.ts';

function translator(behavior = 'normal') {
  let spawned = 0;
  const t = new LocalTranslator({ model: 'qwen3.5-4b-q4', workerFactory: () => {
    spawned++;
    return spawn(process.execPath, ['tests/fixtures/fake-translate-worker.mjs', behavior],
      { stdio: ['pipe', 'pipe', 'pipe'], env: spawned > 1 ? { SECOND: '1' } : {} });
  } });
  return { t, spawned: () => spawned };
}
const input = (text: string) => ({ text, mode: 'auto' as const, glossary: [] });

test('local translator returns the parsed object from the worker, skipping an empty thinking block', async t => {
  const { t: local } = translator(); t.after(() => local.close());
  const diagnostics: TranslationDiagnostic[] = [];
  const result = await local.translate(input('Hello'), new AbortController().signal, d => diagnostics.push(d));
  assert.deepEqual(result, { source: 'en', target: 'ja', text: '[ja] Hello' });
  assert.deepEqual(diagnostics, [{ response: 'completed', outputTokenLimitReached: false }]);
});

test('requests are answered in order by id, and an aborted request rejects at once without blocking the next', async t => {
  const { t: local } = translator('slow'); t.after(() => local.close());
  await local.start();
  const abort = new AbortController();
  const first = local.translate(input('one'), abort.signal);
  const second = local.translate(input('two'), new AbortController().signal);
  const started = performance.now();
  abort.abort();
  await assert.rejects(first, /cancelled/);
  assert(performance.now() - started < 100, 'abort waited for the generation');
  assert.equal((await second).text, '[ja] two');
});

test('a worker that exits fails its requests, and the next request starts a new worker', async t => {
  const { t: local, spawned } = translator('crash-once'); t.after(() => local.close());
  await assert.rejects(local.translate(input('lost'), new AbortController().signal));
  assert.equal((await local.translate(input('again'), new AbortController().signal)).text, '[ja] again');
  assert.equal(spawned(), 2);
});

test('an output cut at the token limit or text with no object is a failed translation, never shown', async t => {
  for (const [behavior, response] of [['length', 'incomplete'], ['garbage', 'invalid']] as const) {
    const { t: local } = translator(behavior); t.after(() => local.close());
    const diagnostics: TranslationDiagnostic[] = [];
    await assert.rejects(local.translate(input('Hello'), new AbortController().signal, d => diagnostics.push(d)));
    assert.equal(diagnostics[0]!.response, response);
  }
});

test('in Auto, the recognized language sets the direction the local model is asked for', async t => {
  const sent: string[] = [];
  const local = new LocalTranslator({ model: 'qwen3.5-4b-q4', workerFactory: () => {
    const child = spawn(process.execPath, ['tests/fixtures/fake-translate-worker.mjs', 'normal'], { stdio: ['pipe', 'pipe', 'pipe'], env: {} });
    const write = child.stdin.write.bind(child.stdin);
    child.stdin.write = ((chunk: string) => { sent.push(chunk); return write(chunk); }) as typeof child.stdin.write;
    return child;
  } });
  t.after(() => local.close());
  await local.translate({ text: 'こんにちは', mode: 'auto', glossary: [], sourceLanguage: 'ja' }, new AbortController().signal);
  await local.translate({ text: 'Hmm', mode: 'auto', glossary: [], sourceLanguage: 'unknown' }, new AbortController().signal);
  const modes = sent.map(line => JSON.parse(JSON.parse(line).user).mode);
  assert.deepEqual(modes, ['ja-en', 'auto']);
});
test('a directed request gives the model its reply opening, unless replyOpening is false; Auto with no language does not', async t => {
  const sent: string[] = [];
  const make = (replyOpening?: boolean) => new LocalTranslator({ model: 'qwen3.5-4b-q4', ...(replyOpening === undefined ? {} : { replyOpening }), workerFactory: () => {
    const child = spawn(process.execPath, ['tests/fixtures/fake-translate-worker.mjs', 'normal'], { stdio: ['pipe', 'pipe', 'pipe'], env: {} });
    const write = child.stdin.write.bind(child.stdin);
    child.stdin.write = ((chunk: string) => { sent.push(chunk); return write(chunk); }) as typeof child.stdin.write;
    return child;
  } });
  const live = make(), generated = make(false);
  t.after(() => { live.close(); generated.close(); });
  await live.translate({ text: 'こんにちは', mode: 'auto', glossary: [], sourceLanguage: 'ja' }, new AbortController().signal);
  await live.translate({ text: 'Hmm', mode: 'auto', glossary: [], sourceLanguage: 'unknown' }, new AbortController().signal);
  await generated.translate({ text: 'こんにちは', mode: 'auto', glossary: [], sourceLanguage: 'ja' }, new AbortController().signal);
  assert.deepEqual(sent.map(line => JSON.parse(line).opening), ['{"source":"ja","target":"en","text":"', undefined, undefined]);
});
test('a directed request into a language whose profile lists foreign writing asks the worker to avoid it, unless scriptGuard is false', async t => {
  const sent: string[] = [];
  const make = (pair: ['en', 'ko'] | ['en', 'ja'], scriptGuard?: boolean) => new LocalTranslator({ model: 'qwen3.5-4b-q4', pair, ...(scriptGuard === undefined ? {} : { scriptGuard }), workerFactory: () => {
    const child = spawn(process.execPath, ['tests/fixtures/fake-translate-worker.mjs', 'normal'], { stdio: ['pipe', 'pipe', 'pipe'], env: {} });
    const write = child.stdin.write.bind(child.stdin);
    child.stdin.write = ((chunk: string) => { sent.push(chunk); return write(chunk); }) as typeof child.stdin.write;
    return child;
  } });
  const korean = make(['en', 'ko']), unguarded = make(['en', 'ko'], false), japanese = make(['en', 'ja']);
  t.after(() => { korean.close(); unguarded.close(); japanese.close(); });
  const ask = (local: LocalTranslator, text: string, sourceLanguage: 'en' | 'ko' | 'unknown') =>
    local.translate({ text, mode: 'auto', glossary: [], sourceLanguage }, new AbortController().signal).catch(() => {});
  await ask(korean, 'Hello.', 'en');       // into Korean: guarded
  await ask(korean, '안녕하세요.', 'ko');    // into English: nothing to avoid
  await ask(korean, 'Hmm', 'unknown');     // no direction: the model decides, unguarded
  await ask(unguarded, 'Hello.', 'en');
  await ask(japanese, 'Hello.', 'en');     // Japanese lists none
  assert.deepEqual(sent.map(line => JSON.parse(line).avoid), [PROFILES.ko!.foreign, undefined, undefined, undefined, undefined]);
  assert.ok(PROFILES.ko!.foreign?.includes('CJK'));
});
test('in a pair of one script, context rows in the other language are not sent to the local model', async t => {
  const sent: string[] = [];
  const make = (pair: ['en', 'es'] | ['en', 'ja']) => new LocalTranslator({ model: 'qwen3.5-4b-q4', pair, workerFactory: () => {
    const child = spawn(process.execPath, ['tests/fixtures/fake-translate-worker.mjs', 'normal'], { stdio: ['pipe', 'pipe', 'pipe'], env: {} });
    const write = child.stdin.write.bind(child.stdin);
    child.stdin.write = ((chunk: string) => { sent.push(chunk); return write(chunk); }) as typeof child.stdin.write;
    return child;
  } });
  const context = [{ original: 'Hello there.', translation: 'Hola.', source: 'en' as const }, { original: 'Buenas.', translation: 'Hi.', source: 'es' as const }];
  const spanish = make(['en', 'es']), japanese = make(['en', 'ja']);
  t.after(() => { spanish.close(); japanese.close(); });
  await spanish.translate({ text: 'Vamos.', mode: 'auto', glossary: [], sourceLanguage: 'es', context }, new AbortController().signal).catch(() => {});
  await japanese.translate({ text: 'Hello.', mode: 'auto', glossary: [], sourceLanguage: 'en',
    context: [{ original: 'はい。', translation: 'Yes.', source: 'ja' }] }, new AbortController().signal).catch(() => {});
  const contexts = sent.map(line => JSON.parse(JSON.parse(line).user).context.map((row: { source: string }) => row.source));
  assert.deepEqual(contexts, [['es'], ['ja']]);
});

test('a reply that hands the source text back is asked for once more without context', async t => {
  const { t: local } = translator('echo'); t.after(() => local.close());
  const context = [{ original: 'Before.', translation: '前。', source: 'en' as const }];
  assert.equal((await local.translate({ ...input('of him, who was...'), context }, new AbortController().signal)).text, '[ja] of him, who was...');
});

test('a streamed reply parses once source and target are known, up to its last whole character', () => {
  assert.equal(partialObject('<think>\n\n</think>\n\n{"source":"en","tar'), null);
  assert.equal(partialObject('{"source":"en","target":"ja"'), null);
  assert.deepEqual(partialObject('{"source":"en","target":"ja","text":"'), { source: 'en', target: 'ja', text: '' });
  assert.deepEqual(partialObject('{"source": "en", "target": "ja", "text": "a\\"b\\n\\u3053\\'), { source: 'en', target: 'ja', text: 'a"b\nこ' });
  assert.deepEqual(partialObject('{"source":"en","target":"ja","text":"x\\u30'), { source: 'en', target: 'ja', text: 'x' });
  assert.deepEqual(partialObject('{"source":"en","target":"ja","text":"done"}'), { source: 'en', target: 'ja', text: 'done' });
  assert.equal(partialObject('{"source":"en","target":"ja","text":"bad \\q'), null);
});
test('local translator streams text so far, each a new prefix, and still returns the validated reply', async t => {
  const { t: local } = translator('stream'); t.after(() => local.close());
  const partials: string[] = [];
  const result = await local.translate(input('say "hi"'), new AbortController().signal, undefined, p => partials.push(p.text));
  assert.equal(result.text, '[ja] say "hi"');
  assert(partials.length > 3 && partials.every((p, i) => result.text.startsWith(p) && (i === 0 || p.length > partials[i - 1]!.length)));
  assert(partials.includes('[ja] say "'));
});

test('prepare sends the worker the start of the next request, everything before its text, and no request', async t => {
  const sent: string[] = [];
  const local = new LocalTranslator({ model: 'qwen3.5-4b-q4', pair: ['en', 'es'], prepare: true, workerFactory: () => {
    const child = spawn(process.execPath, ['tests/fixtures/fake-translate-worker.mjs', 'normal'], { stdio: ['pipe', 'pipe', 'pipe'], env: {} });
    const write = child.stdin.write.bind(child.stdin);
    child.stdin.write = ((chunk: string) => { sent.push(chunk); return write(chunk); }) as typeof child.stdin.write;
    return child;
  } });
  t.after(() => local.close());
  const context = [{ original: 'Hola a todos.', translation: 'Hello, everyone.', source: 'es' as const }, { original: 'Thanks.', translation: 'Gracias.', source: 'en' as const }];
  const next = { mode: 'auto' as const, glossary: [{ term: 'Acme', translation: 'Acme' }], sourceLanguage: 'es' as const, context };
  local.prepare(next);
  assert.equal(sent.length, 0, 'nothing is sent before the worker runs');
  await local.start();
  local.prepare(next);
  await local.translate({ ...next, text: 'Dice "hola" otra vez.' }, new AbortController().signal);
  const [prepare, request] = sent.map(line => JSON.parse(line));
  assert.deepEqual(Object.keys(prepare).sort(), ['prepare', 'system', 'user']);
  assert.equal(prepare.system, request.system);
  assert(request.user.startsWith(prepare.user) && prepare.user.endsWith('"text":"'), 'the prepared start is the request up to its text');
  // The start is as the request is directed: Spanish to English, with only the Spanish row as context.
  assert.equal(JSON.parse(request.user).mode, 'es-en');
  assert.deepEqual(JSON.parse(request.user).context, [context[0]]);
});
test('prepare sends nothing unless it is turned on, with the prompt cache off, or while a request is waiting', async t => {
  for (const options of [{}, { prepare: true, promptCache: false }, { prepare: true }]) {
    const sent: string[] = [];
    const local = new LocalTranslator({ model: 'qwen3.5-4b-q4', ...options, workerFactory: () => {
      const child = spawn(process.execPath, ['tests/fixtures/fake-translate-worker.mjs', 'slow'], { stdio: ['pipe', 'pipe', 'pipe'], env: {} });
      const write = child.stdin.write.bind(child.stdin);
      child.stdin.write = ((chunk: string) => { sent.push(chunk); return write(chunk); }) as typeof child.stdin.write;
      return child;
    } });
    t.after(() => local.close());
    await local.start();
    const running = Object.keys(options).length === 1 ? local.translate(input('one'), new AbortController().signal) : null;
    await new Promise(resolve => setTimeout(resolve, 20));
    local.prepare({ mode: 'auto', glossary: [], sourceLanguage: 'en', context: [] });
    await running;
    assert.equal(sent.filter(line => 'prepare' in JSON.parse(line)).length, 0);
  }
});
