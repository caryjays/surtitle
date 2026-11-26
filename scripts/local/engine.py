"""MLX inference shared by benchmark and pipe worker. No networking or persistence."""
import os
from pathlib import Path
import time

os.environ['HF_HUB_OFFLINE'] = '1'
os.environ['HF_HUB_DISABLE_IMPLICIT_TOKEN'] = '1'
os.environ['TOKENIZERS_PARALLELISM'] = 'false'

import mlx.core as mx
import mlx.nn as nn
import mlx_whisper
from mlx_whisper.transcribe import ModelHolder
import numpy as np
from scipy.signal import resample_poly
from languages import PROFILES
from quality import PAIR_RETRY_LOGPROB, SHARED_DETECTION, accepted_segments, pair_retry_language, quality_metadata, script_matches, segment_ends
from speech_gate import SpeechGate

ROOT = Path(__file__).resolve().parents[2]


class SharedEncoder:
    """Whisper's encoder, keeping its last result. A window's language detection, its decode and a pair retry then share
    one pass when they are given the same input, instead of running one each; any other input is computed as before.

    margin, an experiment and None live: seconds of the padding after the audio that are still encoded. Whisper encodes
    30 s whatever the audio's length; with a margin, the frames of zeros past it are left out and the decoder reads a
    shorter encoding. Only offline experiments set it."""

    KEPT = 2  # the decode's input, and the one mlx-whisper's own detection reads when the worker falls back to it

    def __init__(self, encoder):
        self.encoder, self.kept, self.margin = encoder, [], None

    def __call__(self, mel):
        for seen, features in self.kept:
            if seen.shape == mel.shape and seen.dtype == mel.dtype and mx.array_equal(seen, mel).item():
                return features
        features = self.encoder(mel) if self.margin is None else self.short(mel)
        mx.eval(features)
        self.kept = [(mel, features), *self.kept][:self.KEPT]
        return features

    def forget(self):
        self.kept = []

    def short(self, mel):
        """The encoder over the audio and margin seconds of the zeros after it, in place of the whole 30 s input."""
        used = np.flatnonzero(np.array(mx.any(mel != 0, axis=(0, 2))))
        frames = min(mel.shape[1], (int(used[-1]) + 1 if len(used) else 0) + round(self.margin * 100))
        frames += frames % 2
        if frames >= mel.shape[1]:
            return self.encoder(mel)
        e = self.encoder
        x = nn.gelu(e.conv2(nn.gelu(e.conv1(mel[:, :frames]))))
        x = x + e._positional_embedding[:x.shape[1]]
        for block in e.blocks:
            x, _, _ = block(x)
        return e.ln_post(x)

    def __getattr__(self, name):
        return getattr(self.encoder, name)


class Engine:
    def __init__(self, model, share_encoder=True):
        """share_encoder: in Auto, detect the language over the input the decode encodes, so both use one encoder pass.
        Off, detection reads the audio followed by silence, as mlx-whisper does, and each step encodes for itself."""
        if model not in ('small-q4', 'turbo-q4'):
            raise ValueError('Unknown local model')
        self.path = ROOT / '.local/models' / model
        if not (self.path / 'weights.npz').is_file() or not (self.path / 'config.json').is_file():
            raise ValueError('Run local model setup first')
        start = time.perf_counter()
        whisper = ModelHolder.get_model(str(self.path), mx.float16)
        if not isinstance(whisper.encoder, SharedEncoder):
            whisper.encoder = SharedEncoder(whisper.encoder)
        if not isinstance(whisper.encoder, SharedEncoder):
            raise RuntimeError('Encoder wrapper was not installed')
        self.share_encoder, self.encoder = share_encoder, whisper.encoder
        mx.synchronize()
        self.speech_gate = SpeechGate()
        self.load_seconds = time.perf_counter() - start

    def warm(self):
        # Deliberately bypass speech rejection ONLY for synthetic compilation.
        self.speech_gate.has_speech(np.zeros(16_000, dtype=np.float32))
        self._decode(np.zeros(16_000, dtype=np.float32), 'en', None)
        mx.synchronize()

    def _decode(self, audio, language, prompt):
        return mlx_whisper.transcribe(
            audio, path_or_hf_repo=str(self.path), language=language, task='transcribe',
            temperature=0.0, condition_on_previous_text=False, verbose=None,
            word_timestamps=False, fp16=True, initial_prompt=prompt,
        )

    def detect(self, audio, shared=False):
        """Whisper's language probabilities for 16 kHz audio. With shared, over the input the decode's first window
        encodes, the audio followed by zeros, so the decode that follows reuses the encoder pass; otherwise over the
        audio followed by silence, as mlx-whisper's own detection reads it."""
        from mlx_whisper.audio import N_FRAMES, N_SAMPLES, log_mel_spectrogram, pad_or_trim
        from mlx_whisper.decoding import detect_language
        model = ModelHolder.get_model(str(self.path), mx.float16)
        mel = log_mel_spectrogram(audio, n_mels=model.dims.n_mels, padding=N_SAMPLES)
        if shared:
            mel = mel[:min(N_FRAMES, mel.shape[-2] - N_FRAMES)]
        mel = pad_or_trim(mel, N_FRAMES, axis=-2)
        _, probs = detect_language(model, mel.astype(mx.float16))
        return probs[0] if isinstance(probs, list) else probs

    def languages(self, audio):
        """Language probabilities for a decode in Auto: over the decode's own input when that detection is sure, so the
        decode reuses its encoder pass, and otherwise as mlx-whisper detects, over the audio followed by silence."""
        probs = self.detect(audio, shared=True)
        return probs if max(probs.values()) >= SHARED_DETECTION else self.detect(audio)

    def transcribe(self, pcm24, language=None, prompt=None, *, pair=None, speech_threshold=0.5, min_logprob=-1.0):
        if (language is not None and language not in PROFILES) or not 4800 <= len(pcm24) <= 24_000 * 2 * 30 or len(pcm24) % 2:
            raise ValueError('Invalid local audio')
        if pair is not None and (not isinstance(pair, (list, tuple)) or len(pair) != 2 or any(p not in PROFILES for p in pair)):
            raise ValueError('Invalid language pair')
        if prompt is not None and (not isinstance(prompt, str) or len(prompt) > 1000):
            raise ValueError('Invalid vocabulary prompt')
        start = time.perf_counter()
        audio = np.frombuffer(pcm24, dtype='<i2').astype(np.float32) / 32768
        audio = resample_poly(audio, 2, 3).astype(np.float32)
        if not self.speech_gate.has_speech(audio, threshold=speech_threshold):
            return {'text': '', 'rejected': True, 'language': language or 'unknown', 'segments': [],
                    'seconds': time.perf_counter() - start, 'quality': quality_metadata(True), 'clipped': False}
        probs = None
        if language is None and self.share_encoder:
            # One encoder pass serves detection, the decode and a retry: the decode is given the language detected here.
            probs = self.languages(audio)
            result = self._decode(audio, max(probs, key=probs.get), prompt)
        else:
            result = self._decode(audio, language, prompt)
        mx.synchronize()
        kept, rejected, quality = accepted_segments(result, min_logprob=min_logprob, audio_seconds=len(audio) / 16_000)
        if language is None and pair and kept and result.get('language') not in pair:
            # Detected outside the session pair: misheard pair speech decodes again in the pair, third-language speech
            # does not, and the adapter locks nothing from a decode outside the pair.
            retry = pair_retry_language(probs if probs is not None else self.detect(audio), pair)
            if retry:
                again = self._decode(audio, retry, prompt)
                mx.synchronize()
                kept2, rejected2, quality2 = accepted_segments(again, min_logprob=min_logprob, audio_seconds=len(audio) / 16_000)
                confident = (quality2.get('logprobMin') if quality2.get('logprobMin') is not None else float('-inf')) >= PAIR_RETRY_LOGPROB
                if kept2 and confident and script_matches(''.join(s['text'] for s in kept2), retry):
                    result, kept, rejected, quality = {**again, 'language': retry}, kept2, rejected2, {**quality2, 'pairRetries': 1}
        text = ''.join(s['text'] for s in kept).strip()
        return {'text': text[:4000], 'rejected': rejected, 'segments': segment_ends(kept, len(audio) / 16),
                'language': result.get('language', 'unknown'),
                'seconds': time.perf_counter() - start, 'quality': quality, 'clipped': len(text) > 4000}

