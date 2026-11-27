// Pure decisions for rolling segmentation. LocalTranscriber owns audio, the worker and events.
// Design and measurements: docs/log/2026-10-26-rolling-recognition-design.md.
import { PROFILES } from '../protocol/languages.ts';

export type WorkerSegment = { endMs: number; text: string };

export const ROLLING = {
  intervalMs: 1000, // new audio between decodes; one decode in flight at most
  minWindowMs: 500,
  settleMs: 500, // a segment must end this long before the newest audio to lock
  // A decode sent once a stretch has been quiet this long becomes its closing decode if the stretch then closes. No decode
  // is sent in a shorter quiet, where it would hold the worker when the close comes.
  pauseMs: 300,
  forceMs: 25_000, // lock without agreement rather than approach Whisper's 30 s input
  maxWindowMs: 29_000,
  noiseMs: 3000, // no segments over this long a window means noise; keep only the last second
  keepMs: 1000,
  // After a noise trim, the next lock needs a decode this confident: a stretch held open by music or noise otherwise
  // locks the first time two hallucinated decodes happen to agree.
  noiseConfirmLogprob: -0.5,
  sentenceRowMs: 3000, // a row closes at sentence punctuation once it holds this much locked audio
  maxRowMs: 8000, // or at this much, which is what closes Japanese rows in continuous speech
  stockMs: 6000,
  // Consecutive decodes outside the pair, about a second each, before an empty row shows a marker for them.
  otherMarkDecodes: 3,
};

// A letter, mark or digit of a script written with spaces between words: Latin with its accents, Hangul and the like.
// Kana and Chinese characters are left out, since their text has no spaces and agreement may end at any character.
const WORD = String.raw`(?![\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}])[\p{L}\p{M}\p{N}]`;
const WORD_END = new RegExp(`${WORD}$`, 'u');
const WORD_START = new RegExp(`^${WORD}`, 'u');
const LAST_WORD = new RegExp(`(?:${WORD})+$`, 'u');

// Text two consecutive hypotheses agree on, never ending inside a word or number of a script written with spaces.
export function stablePrefix(previous: string, current: string) {
  let n = 0;
  while (n < previous.length && n < current.length && previous[n] === current[n]) n++;
  const stable = current.slice(0, n);
  return WORD_END.test(stable) && WORD_START.test(current.slice(n)) ? stable.replace(LAST_WORD, '') : stable;
}

export function hypothesis(segments: WorkerSegment[]) {
  return segments.map(s => s.text).join('').trimStart();
}

// How many leading segments to lock: whole segments inside the stable text that ended at least settleMs
// before the newest audio. At the end of a stretch everything locks; past forceMs all but the last does.
export function lockCount(segments: WorkerSegment[], stable: string, windowMs: number, final: boolean, settleMs = ROLLING.settleMs) {
  if (final) return { count: segments.length, forced: false };
  let count = 0;
  for (let i = 0; i < segments.length; i++) {
    if (hypothesis(segments.slice(0, i + 1)).length > stable.length || segments[i]!.endMs > windowMs - settleMs) break;
    count = i + 1;
  }
  if (!count && windowMs >= ROLLING.forceMs && segments.length) return { count: Math.max(1, segments.length - 1), forced: true };
  return { count, forced: false };
}

// prefixLock: how many characters at the end of the earlier decode's text may differ from the newer decode's: the word or
// character it was cut inside.
export const PREFIX_LOCK_CHARS = 4;
// prefixLock, an experiment: how many leading segments one decode may lock without the next decode's agreement. The decode
// before it, cut about a second earlier, could not hold a segment's end; when it agrees with this decode on all of its own
// text but its last looseChars characters, the settled segments lock as far as that agreement reaches into them, so only
// the newest second of a segment is heard once. A segment with none of its text in the agreement does not lock.
export function prefixLockCount(segments: WorkerSegment[], previous: string, agreement: string, windowMs: number, settleMs = ROLLING.settleMs, looseChars = PREFIX_LOCK_CHARS) {
  if (!previous.trim() || previous.trimEnd().length - agreement.length > looseChars) return 0;
  let count = 0;
  while (count < segments.length && segments[count]!.endMs <= windowMs - settleMs) count++;
  while (count > 0 && hypothesis(segments.slice(0, count - 1)).length >= agreement.length) count--;
  return count;
}

// Append locked text to a row, keeping a space between words that Whisper sometimes omits, in any script written with spaces.
const JOIN_END = new RegExp(`(?:${WORD}|[.,!?;:'")»])$`, 'u');
const JOIN_START = new RegExp(`^(?:${WORD}|["'(¿¡«])`, 'u');
export function joinText(row: string, text: string) {
  if (!row) return text.trimStart();
  if (/\s$/.test(row) || /^\s/.test(text)) return row + text;
  return JOIN_END.test(row) && JOIN_START.test(text) ? `${row} ${text}` : row + text;
}

// ends lists the sentence-final characters of the session's languages; closing quotes and brackets may follow.
export function endsSentence(text: string, ends: string) {
  const set = [...ends].map(c => c.replace(/[\\\]^-]/g, '\\$&')).join('');
  return new RegExp(`[${set}][\\s"'”’」』）)]*$`, 'u').test(text);
}

// Sign-offs Whisper emits in place of ordinary speech, from every language profile, since a hallucination
// need not be in the session's languages. scripts/local/quality.py reads the same profiles.
const STOCK_PHRASES = Object.values(PROFILES).flatMap(profile => profile.stockPhrases);
const STOCK_PATTERNS = Object.values(PROFILES).flatMap(profile => profile.stockPatterns ?? []).map(source => new RegExp(`^(?:${source})$`, 'u'));
const compact = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\p{S}\s]/gu, '');
export function isStockPhrase(text: string) {
  let rest = compact(text);
  if (!rest) return false;
  if (STOCK_PATTERNS.some(pattern => pattern.test(rest))) return true;
  for (const phrase of STOCK_PHRASES) rest = rest.replaceAll(compact(phrase), '');
  return !rest;
}

// Text without case, spacing or punctuation: two decodes of the same speech often differ only in those.
export function loose(text: string) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}
// The position in text just after its first `count` letters and digits.
function afterLoose(text: string, count: number) {
  let n = 0;
  for (let seen = 0; n < text.length && seen < count; n++) if (/[\p{L}\p{N}]/u.test(text[n]!)) seen++;
  return n;
}
// What is left of an agreed tail once `locked` text, heard at its start, has locked: nothing if they do not match.
export function agreedRest(agreed: string, locked: string) {
  const start = loose(locked);
  return loose(agreed).startsWith(start) ? agreed.slice(afterLoose(agreed, start.length)).replace(/^[^\p{L}\p{N}]+/u, '') : '';
}
// The agreed tail to show: the newest agreement, unless it covers less speech than the one shown, which then stays.
// Agreement shrinks when one decode wavers and after every lock, whose trimmed window is decoded afresh.
export function agreedTail(shown: string, candidate: string) {
  return loose(candidate).length < loose(shown).length ? shown : candidate;
}
// An unlocked tail for display: the agreed text as shown, then what the newest decode adds to it.
export function tailAfterAgreed(agreed: string, tail: string) {
  if (!agreed) return tail;
  const start = loose(agreed);
  return loose(tail).startsWith(start) ? agreed + tail.slice(afterLoose(tail, start.length)) : agreed;
}
