"""Private stdio RPC: stdout is protocol only; no audio/transcript diagnostic logs."""
import base64
import json
import re
import sys
from engine import Engine
from languages import PROFILES


def send(message):
    sys.stdout.write(json.dumps(message, ensure_ascii=False) + '\n')
    sys.stdout.flush()


def main(engine_factory=Engine):
    # Factory injection is for the explicit offline experiment worker, never RPC/config input.
    engine = engine_factory(sys.argv[1])
    # --separate-encoders: detection and decode each run the encoder, as before 2026-11-26. Replays set it to compare.
    if any(flag != '--separate-encoders' for flag in sys.argv[2:]):
        raise ValueError('Unknown worker option')
    if sys.argv[2:]:
        engine.share_encoder = False
    # Compile/warm inference before capture, not on the first audience utterance.
    engine.warm()
    send({'type': 'ready'})
    while True:
        # 30 s of 24 kHz PCM16 is 1.92 MB in base64, the engine's audio limit.
        line = sys.stdin.buffer.readline(2_000_001)
        if not line:
            return
        if len(line) > 2_000_000 or not line.endswith(b'\n'):
            raise ValueError('Invalid RPC frame')
        request = json.loads(line)
        if not {'id', 'audio', 'language'} <= set(request) <= {'id', 'audio', 'language', 'prompt', 'pair'} \
                or not isinstance(request['id'], str) or len(request['id']) > 100:
            raise ValueError('Invalid RPC request')
        pair = request.get('pair')
        if pair is not None and (not isinstance(pair, list) or len(pair) != 2 or any(p not in PROFILES for p in pair)):
            raise ValueError('Invalid RPC request')
        pcm = base64.b64decode(request['audio'], validate=True)
        result = engine.transcribe(pcm, request['language'], request.get('prompt'), **({'pair': pair} if pair else {}))
        send({'type': 'final', 'id': request['id'], 'text': result['text'],
              'language': result['language'] if result['language'] in PROFILES else 'unknown',
              'inferenceMs': round(result['seconds'] * 1000), 'rejected': result['rejected'],
              'segments': result['segments'],
              'measurement': {'recognitionLanguage': result['language'] if isinstance(result['language'], str)
                              and re.fullmatch('[a-z]{2,3}', result['language']) else 'unknown',
                              'recognitionClipped': result['clipped'], 'quality': result['quality']}})


if __name__ == '__main__':
    try:
        main()
    except Exception:
        send({'type': 'error'})
        raise SystemExit(1)
