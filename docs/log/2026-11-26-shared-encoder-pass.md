# One encoder pass for detection and decode in Auto

2026-11-26, on the Air on mains power, branch `speed-session`. No paid calls and no microphone. Local recognition `turbo-q4`, local translator `qwen3.5-4b-q4`. Timings, counts and rates only. The maintainer lifted the recognition tuning pause for decode cost, and asked that a change go live only if its results match the old path.

## Where a decode's time goes

Stage times of one decode with nothing else on the GPU, medians over six windows each of an English and a Japanese held-out talk:

| Audio in the window | Encoder pass | Decode with the language given | Decode in Auto |
| --- | --- | --- | --- |
| 2 s | 0.31 s | 0.33 to 0.34 s | 0.65 s |
| 5 s | 0.31 s | 0.35 to 0.37 s | 0.66 to 0.69 s |
| 10 s | 0.31 s | 0.38 to 0.42 s | 0.69 to 0.74 s |
| 20 s | 0.31 s | 0.44 to 0.52 s | 0.76 to 0.85 s |

Whisper's encoder reads a fixed 30 s input, so its pass costs the same for 2 s of audio as for 20 s, and it is most of a decode. Detection given the encoder's output takes 5 to 8 ms; the speech gate and the spectrogram take about 1 ms each.

In Auto, mlx-whisper 0.4.3 ran the encoder twice: once to detect the language and again to decode. The two passes read different inputs. Detection reads the audio followed by silence; the decode reads the audio followed by zeros. The worker's pair retry ran both again. A rolling row is in Auto until its first text locks, which is most of its decodes, and the closing decode of a row that never locked is in Auto too.

## The change

In Auto the worker detects the language itself over the decode's own input, hands the decode that language, and keeps the encoder's result for the decode and a retry to reuse. `SharedEncoder` in `scripts/local/engine.py` wraps the model's encoder and returns the kept result for an equal input. For a given language the decoded text is unchanged, since the decode reads what it read before.

Detection over a different input can pick a different language. Comparing the two paths in Auto with a pair:

| Windows | Compared | Same result |
| --- | --- | --- |
| 1.5 to 20 s from one held-out talk in each of 8 languages | 486 | 479 |
| The Japanese, Italian and Chinese talks again, with 101 third-language clips and 286 windows of noise and music | 624 | 610 |
| 1 to 3 s from a second talk in each language | 574 | 561 |

Most differences are in windows of 1.5 s or less. On the 1 to 3 s windows the two paths give a row in the talk's language about equally often: 507 of 521 rows with text for the old path, 506 of 525 for the shared pass.

So the shared detection is used only when it is sure. Over 556 short windows with speech, the two detections name the same language in 544. Every one of the 12 others has a shared-pass probability under 0.95. With a threshold of 0.95, 16.5% of these short windows fall back to mlx-whisper's own detection and its second encoder pass; longer windows fall back less often. The threshold is `SHARED_DETECTION` in `scripts/local/quality.py`.

With the fallback, the two paths were compared again:

| Windows | Compared | Same result |
| --- | --- | --- |
| 1 to 3 s from a second talk in each of 8 languages | 574 | 574 |
| Third-language clips, noise and music | 387 | 387 |

The first set is the one the threshold was read from. The second is not.

## Real time

`pnpm replay:contention --translate local` on four held-out talks in `en-ja`, each pass replaying all four, in the order old, shared, shared, old with no pause, 99 minutes in all, from a frozen tree at `d197826`. The old path is `--separate-encoders`. Load average 1.4 to 2.4. Medians in seconds, the two old passes then the two shared passes:

| Talk | Last word to first translated text | Its p90 | Speech end to final text | Closing decode | Lock lag | First text shown early |
| --- | --- | --- | --- | --- | --- | --- |
| held-en-4320211 | 3.0, 2.5 · 1.5, 1.7 | 4.4, 4.3 · 2.6, 3.1 | 2.2, 1.8 · 1.1, 1.2 | 1.1, 1.1 · 0.4, 0.4 | 3.1, 2.5 · 1.5, 1.7 | 5.1, 4.1 · 3.2, 3.1 |
| held-en-4346818 | 2.5, 2.5 · 1.5, 1.5 | 3.6, 3.8 · 2.7, 2.7 | 2.0, 2.1 · 1.1, 1.1 | 1.1, 1.1 · 0.4, 0.4 | 2.6, 2.7 · 1.7, 1.7 | 3.9, 4.0 · 3.0, 3.0 |
| held-ja--6K2nN9aWsg | 2.1, 2.1 · 1.4, 1.4 | 3.5, 3.5 · 2.2, 2.2 | 1.7, 1.7 · 1.1, 1.0 | 1.0, 1.0 · 0.5, 0.4 | 2.5, 2.5 · 1.7, 1.7 | 4.7, 4.5 · 3.4, 3.4 |
| held-ja-0jJLyvNn_to | 2.2, 2.1 · 2.0, 2.0 | 3.4, 2.7 · 2.7, 2.6 | 1.8, 1.7 · 1.7, 1.7 | 0.9, 0.8 · 0.4, 0.4 | 2.0, 2.0 · 1.8, 1.8 | 3.8, 3.9 · 2.7, 2.8 |

- The translator's own first text also comes sooner, 0.3 to 0.4 s against 0.4 to 0.7 s at the median, with less recognition work beside it on the GPU.
- The fourth talk gains least at the last word. Its rows close at the length limit, where the wait is the lock, which still needs a second decode.
- From the middle of a row the median falls by 0.1 to 1.5 s, taking each arm's two passes together. It is still 3.7 to 6.6 s, most of it the wait for the row to end.

Recognition error against the references, from the replays' review files, old passes then shared passes:

| Talk | Error | Deletions |
| --- | --- | --- |
| held-en-4320211 | 11.21%, 11.11% · 11.21%, 11.30% | 6.59%, 6.87% · 6.87%, 7.16% |
| held-en-4346818 | 17.76%, 16.94% · 16.94%, 16.39% | 7.10%, 6.83% · 7.24%, 7.24% |
| held-ja--6K2nN9aWsg | 22.44%, 22.56% · 24.57%, 24.04% | 6.51%, 6.34% · 8.47%, 8.17% |
| held-ja-0jJLyvNn_to | 5.71%, 5.71% · 5.95%, 5.76% | 1.76%, 1.71% · 1.62%, 1.67% |

Three talks stay within a point either way. On the third, both shared passes lack one stretch of 34 characters that both old passes have, and nothing else of four characters or more. It is in one row: a decode there fell into a repetition loop and its text was filtered. The windows a replay decodes depend on when each decode returns, and faster decodes make for different windows; these four replays cannot say whether that costs text on balance. The row counts match in all four passes.

## Standing

The shared pass is live: the worker's default, in every profile. Not verified: a microphone session, and a gate run. The Japanese gate's recognition parts were last run with the old timing. [The seven-pair run](2026-11-26-translation-delay-seven-pairs.md) that followed has part 6 and recognition error for every pair.

## Commands

```text
pnpm replay:contention --pair en-ja --translate local --separate-encoders --review <ignored file> --out <file> <talks>
pnpm replay:contention --pair en-ja --translate local --review <ignored file> --out <file> <talks>
pnpm diag:latency <file>
```

The window comparisons ran from scratch scripts that load `scripts/local/engine.py` with `share_encoder` off and on and print counts.
