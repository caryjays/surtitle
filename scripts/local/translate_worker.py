"""Private stdio RPC for local translation: stdout is protocol only; no transcript diagnostic logs.

Requests are JSON lines {id, system, user, maxTokens} with an optional opening and an optional avoid, or {cancel: id} to
stop a queued or running request. An opening is the known start of the reply: it ends the prompt instead of being
generated, and the reply and its partials include it. avoid lists writing the reply must not hold, as Unicode
character-name prefixes: no token that decodes to such a character can be generated.
While a request generates, {type: 'partial', id, text} carries its reply so far, at most every PARTIAL_S.
Each request then gets exactly one reply, {type: 'result', ...} or {type: 'cancelled', id}.

With --prompt-cache after the model name, the model state for a start that prompts share, the instructions and usually
the glossary, is computed once and copied for each request instead of being computed again. The adapter passes it unless told not to.

{prepare: id, system, user} names the start of a request expected next: the same system message, and its user message
up to where the text to translate begins. With --prompt-cache the worker computes the model state for it ahead of the
request, which then has only its text left to read. It gets no reply; a request whose prompt does not start that way is
served as if it had never been sent, and only the newest one waiting is computed.

A result carries timings and counts, never text: firstTokenMs from the request's start to its first generated token, and
cachedTokens, the prompt tokens whose state was reused."""
import copy
import json
import pathlib
import queue
import secrets
import sys
import re
import threading
import time

import mlx.core as mx
from mlx_lm import load, stream_generate
from mlx_lm.models.cache import make_prompt_cache
from mlx_lm.sample_utils import make_sampler

from prefix_cache import Prefixes
from script_mask import holding

ROOT = pathlib.Path(__file__).resolve().parents[2]
MODELS = json.loads((ROOT / 'scripts/local/translators.json').read_text())
lock = threading.Lock()
PARTIAL_S = 0.1
# A prepared start stops this many tokens short of where the text begins: the tokens there can join with the text's own.
PREPARE_MARGIN = 2
PREPARE_MIN = 16  # tokens past a stored prefix; fewer are not worth a pass of their own


def send(message):
    with lock:
        sys.stdout.write(json.dumps(message, ensure_ascii=False) + '\n')
        sys.stdout.flush()


def valid(request):
    keys, opening, avoid = {'id', 'system', 'user', 'maxTokens'}, request.get('opening', ''), request.get('avoid', [])
    return (keys <= set(request) <= keys | {'opening', 'avoid'} and isinstance(opening, str) and len(opening) <= 200
            and isinstance(avoid, list) and len(avoid) <= 8
            and all(isinstance(a, str) and re.fullmatch(r'[A-Z][A-Z ]{0,39}', a) for a in avoid)
            and isinstance(request['id'], str) and len(request['id']) <= 100
            and isinstance(request['system'], str) and len(request['system']) <= 20_000
            and isinstance(request['user'], str) and len(request['user']) <= 40_000
            and isinstance(request['maxTokens'], int) and 1 <= request['maxTokens'] <= 2048)


def valid_prepare(request):
    return (set(request) == {'prepare', 'system', 'user'} and isinstance(request['prepare'], str) and len(request['prepare']) <= 100
            and isinstance(request['system'], str) and len(request['system']) <= 20_000
            and isinstance(request['user'], str) and len(request['user']) <= 40_000)


def main():
    name, flags = sys.argv[1], sys.argv[2:]
    if name not in MODELS or any(flag != '--prompt-cache' for flag in flags):
        raise ValueError('Unknown translation model or option')
    model, tokenizer = load(str(ROOT / '.local/models' / name))
    sampler = make_sampler(temp=0.0)
    prefixes, states = (Prefixes(), {}) if flags else (None, {})

    prepared = {'tokens': None, 'state': None}
    mark = secrets.token_hex(16)

    def template(system, user):
        # Thinking off: a caption needs the answer, not a reasoning preamble.
        return tokenizer.apply_chat_template(
            [{'role': 'system', 'content': system}, {'role': 'user', 'content': user}],
            tokenize=False, add_generation_prompt=True, enable_thinking=False)

    def prepare(system, user):
        """Computes the model state for the start of the request expected next, from the longest stored prefix."""
        if prefixes is None:
            return
        text = template(system, user + mark)
        tokens = tokenizer.encode(text[:text.rindex(mark)], add_special_tokens=False)[:-PREPARE_MARGIN]
        if tokens == prepared['tokens']:
            return
        key, length = prefixes.longest(tokens)
        if len(tokens) - length < PREPARE_MIN:
            return
        state = copy.deepcopy(states[key]) if key is not None else make_prompt_cache(model)
        model(mx.array(tokens[length:])[None], cache=state)
        mx.eval([c.state for c in state])
        prepared.update(tokens=tokens, state=state)

    def state_for(prompt):
        """The prompt still to run and the model state before it, or the whole prompt and None. The state is a copy of a
        stored prefix's, or the prepared one, which serves a single request."""
        if prefixes is None:
            return prompt, None
        ready = prepared['tokens']
        if ready is not None and len(ready) < len(prompt) and prompt[:len(ready)] == ready:
            prefixes.seen(prompt)
            state = prepared['state']
            prepared.update(tokens=None, state=None)
            return prompt[len(ready):], state
        key, length, learn = prefixes.plan(prompt)
        if learn:
            state = copy.deepcopy(states[key]) if key is not None else make_prompt_cache(model)
            model(mx.array(prompt[length:learn])[None], cache=state)
            mx.eval([c.state for c in state])
            key, evicted = prefixes.add(prompt[:learn])
            states[key], length = state, learn
            for old in evicted:
                del states[old]
        if key is None:
            return prompt, None
        return prompt[length:], copy.deepcopy(states[key])

    # Each token decoded on its own, for the masks of requests that name writing to avoid.
    pieces = tokenizer._tokenizer.batch_decode([[i] for i in range(max(tokenizer.vocab.values()) + 1)])
    masks = {}

    def avoiding(prefixes):
        """A logits processor under which no token holding such writing can be generated; built once per kind."""
        if prefixes not in masks:
            size = model(mx.array([[0]])).shape[-1]  # the model's output can be wider than the tokenizer's vocabulary
            mask = mx.zeros(max(size, len(pieces)))
            if banned := holding(pieces, prefixes):
                mask[mx.array(banned)] = -mx.inf
            masks[prefixes] = mask[:size]
        return lambda tokens, logits: logits + masks[prefixes]

    def generate(system, user, max_tokens, stop=lambda: False, progress=lambda text: None, opening='', avoid=()):
        began = time.perf_counter()
        prompt = tokenizer.encode(template(system, user) + opening, add_special_tokens=False)
        text, last, sent, first = opening, None, time.perf_counter(), None
        total = len(prompt)
        prompt, state = state_for(prompt)
        for last in stream_generate(model, tokenizer, prompt, max_tokens=max_tokens, sampler=sampler,
                                    **({'logits_processors': [avoiding(tuple(avoid))]} if avoid else {}),
                                    **({'prompt_cache': state} if state is not None else {})):
            first = first if first is not None else time.perf_counter() - began
            last.prompt_tokens = total  # the whole prompt, whatever part of it was reused
            last.cached_tokens, last.first_token_s = total - len(prompt), first
            text += last.text
            if stop():
                return None, last
            if time.perf_counter() - sent >= PARTIAL_S:
                progress(text)
                sent = time.perf_counter()
        return text, last

    # Compile and warm before the first caption.
    generate('Reply with one word.', 'Ready?', 4)
    send({'type': 'ready'})

    requests, cancelled, newest = queue.Queue(), set(), {'prepare': None}

    def read():
        while line := sys.stdin.buffer.readline(100_001):
            if len(line) > 100_000 or not line.endswith(b'\n'):
                break
            request = json.loads(line)
            if set(request) == {'cancel'} and isinstance(request['cancel'], str):
                cancelled.add(request['cancel'])
            elif 'prepare' in request and valid_prepare(request):
                newest['prepare'] = request['prepare']
                requests.put(request)
            elif valid(request):
                requests.put(request)
            else:
                break
        requests.put(None)

    threading.Thread(target=read, daemon=True).start()
    while (request := requests.get()) is not None:
        if 'prepare' in request:
            if request['prepare'] == newest['prepare']:
                prepare(request['system'], request['user'])
            continue
        if request['id'] in cancelled:
            cancelled.discard(request['id'])
            send({'type': 'cancelled', 'id': request['id']})
            continue
        start = time.perf_counter()
        text, last = generate(request['system'], request['user'], request['maxTokens'], lambda: request['id'] in cancelled,
                              lambda text: send({'type': 'partial', 'id': request['id'], 'text': text}), request.get('opening', ''),
                              request.get('avoid', ()))
        if text is None:
            cancelled.discard(request['id'])
            send({'type': 'cancelled', 'id': request['id']})
            continue
        send({'type': 'result', 'id': request['id'], 'text': text, 'inferenceMs': round((time.perf_counter() - start) * 1000),
              'promptTokens': last.prompt_tokens if last else 0, 'generationTokens': last.generation_tokens if last else 0,
              'cachedTokens': last.cached_tokens if last else 0, 'firstTokenMs': round((last.first_token_s if last else 0) * 1000),
              'finish': (last.finish_reason if last else None) or 'stop'})


if __name__ == '__main__':
    try:
        main()
    except Exception:
        send({'type': 'error'})
        raise SystemExit(1)
