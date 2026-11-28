# Japanese and Spanish gate runs with the shared encoder pass

2026-11-27, on the Air on mains power, kept awake, branch `speed-session` at `03b527a`, a clean tree that did not change during either run. The first gate runs since [the shared encoder pass](2026-11-26-shared-encoder-pass.md) went live, asked for by the maintainer after two talks lost text in [the seven-pair run](2026-11-26-translation-delay-seven-pairs.md). One run of each gate in rolling with its held-out set, back to back. No paid calls and no microphone. Counts, rates and timings only.

A three-clip smoke run of the Japanese gate came first and passed.

## Load

| Run | From, to | Load average at stream starts, median and maximum | One-minute samples |
| --- | --- | --- | --- |
| `gate-ja-rolling-20261127T134749` | 13:47 to 16:03 | 1.6, 2.1 | 3.2 at most |
| `gate-es-rolling-20261127T160348` | 16:03 to 18:23 | 2.1, 4.6 | 3.5 or less but for 10 of 140 samples |

The Spanish run was not alone on the Mac for about ten minutes. A job of another project's CI runner ran from 17:33 to 17:38, with the load average at 5.1 to 5.6. Outside it, one sample at 17:25 read 3.9, one at 17:44 read 9.7 and the next 5.4, and four from 18:00 to 18:03 read 3.8 to 4.8. Those minutes fall in three held-out English talks and one Spanish talk. The English talk replayed beside the CI job scored the same as in the Japanese run two hours before, to the hundredth of a point in error and deletions. The run stands here with its load stated; whether ten such minutes void it is the maintainer's reading of the gate's rule.

## Japanese gate

| Measure | Japanese | English | The four full runs of 2026-11-13 and 2026-11-15, Japanese |
| --- | --- | --- | --- |
| Held-out error over one-pass, points | 2.41, fail | 0.38, pass | 1.59 to 2.29 |
| Held-out deletions over one-pass, points | 2.94, fail | 0.30, pass | 1.64 to 3.43 |
| Held-out error | 14.80% | 11.76% | 13.99% to 14.69% |
| Public error | 5.58%, pass | 4.47%, pass | |
| Public error over full clip, points | 0.47, pass | 0.16, pass | |
| Wrong-language rows | 0.55%, pass | 0, pass | |
| Stock or repetitive rows | 0 | 0 | |
| Lock lag p90, reported | 2.12 s | 2.95 s | 2.85 s and 3.83 s on 2026-11-15 |
| First text p90, locked, reported | 6.06 s | 8.67 s | 7.07 s and 9.68 s |
| First shown p90, reported | 4.07 s | 4.53 s | 5.16 s and 5.53 s |

Non-speech rows and third-language rows: 0. The silence check passes. The share of held-out rows rated major is not measured. Recognition parts: fail, on the Japanese held-out differences, as in every run.

Per Japanese talk, error and deletions over one-pass in points, with the range over those four runs:

| Talk | This run | Range before |
| --- | --- | --- |
| held-ja--6K2nN9aWsg | 6.99, 3.91 | 3.91 to 5.03, 1.72 to 3.20 |
| held-ja-0KTVqevvEjo | 3.89, 12.41 | 2.59 to 5.73, 7.30 to 15.96 |
| held-ja-0L8zz6v-3lw | 0.26, −0.07 | 0.26 to 0.85, −0.07 to 0.13 |
| held-ja-0SI8rms050Q | 2.31, 0.61 | 1.88 to 2.37, 0.67 to 0.91 |
| held-ja-0jJLyvNn_to | −0.67, −0.43 | −0.81 to −0.67, −0.52 to −0.33 |

- Four talks are inside their earlier ranges or a little under them, the accepted one, 0KTVqevvEjo, among them. So are the six English talks.
- The first talk is outside its range: 437 errors on 1,689 scored characters, against 385 to 404. It lacks the 34 characters the shared-pass replays of 2026-11-26 lacked, at four fifths of the talk. It also lacks 12 to 14 characters at two fifths that every earlier run has.
- The 34 characters are not new to the shared pass. Of the five gate runs of 2026-11-13 and 2026-11-15 that replayed this talk, two lack them too. Counting the real-time replays of 2026-11-26 with them, the stretch is lost in 4 of 4 replays with the shared pass and in 2 of 7 without.
- Without the accepted talk the other four stand at 2.09 and 0.95 over one-pass, against 1.38 to 1.58 and 0.44 to 0.79 in the four earlier runs. Two of those four runs were already over the 1.5 points by less than a tenth. Without the first talk as well, the remaining three are at 0.53 and 0.00, level with 0.40 to 0.66 and 0.02 to 0.13 before.

So the Japanese failure is no longer carried by the accepted talk alone. The limit accepted on 2026-11-11 holds "while that talk accounts for it"; in this run a second talk takes the other four over the error target, and to 0.05 under the deletion target.

## Spanish gate

| Measure | Spanish | English | The run of 2026-11-11, Spanish and English |
| --- | --- | --- | --- |
| Held-out error over one-pass, points | 0.69, pass | 0.30, pass | 0.64, 0.61 |
| Held-out deletions over one-pass, points | 0.36, pass | 0.28, pass | 0.52, 0.28 |
| Held-out error | 5.83% | 11.68% | 5.78%, 11.99% |
| Public error | 2.78%, pass | 4.47%, pass | 2.63%, 4.55% |
| Public error over full clip, points | 0.07, pass | 0.16, pass | −0.07, 0.24 |
| Wrong-language rows | 0.26%, pass | 0, pass | 0, 0 |
| Stock or repetitive rows | 0 | 0 | 0, 0 |
| Lock lag p90, reported | 2.92 s | 3.07 s | 3.23 s, 3.52 s |
| First text p90, locked, reported | 7.56 s | 8.69 s | 8.41 s, 9.01 s |
| First shown p90, reported | 4.09 s | 4.50 s | not recorded then |

Non-speech rows and third-language rows: 0, the second over the shared set and the gate's own French, Italian and Portuguese clips. The silence check passes. The share of held-out rows rated major is not measured, so the verdict reads incomplete; every measured target passes.

- The talk that lost 165 characters in the seven-pair run, `held-es-U0bRlf7xmYs`, lost nothing here: 0.29 and −0.15 points over one-pass, 26 errors on 678 words against 24 for the one-pass decode. In its gate run of 2026-11-11 it stood at 2.06 and 1.92, with 38 errors. The loss comes and goes between replays of the same code and was there before the shared pass.
- The other five Spanish talks moved by two thirds of a point or less either way. `held-es-HLIJkmy3vy8`, replayed during the minutes at a load of 3.8 to 4.8, has 10 deleted words of 875 against 5 before.

## Reading

- Spanish stands where it stood: every measured accuracy target passes with the shared pass, by the same margins.
- Japanese fails as before on the two held-out differences. The deletion figure is inside its earlier range and the error figure is 0.12 points above it, through one talk.
- That talk's lost stretch is an old loss that now comes more often: 4 of 4 replays against 2 of 7. In the replays of 2026-11-26 it was a decode in a repetition loop whose text was filtered. A gate run's result files carry no decode counters, so this run does not show the cause again.
- Recognition timing, reported and not gated, is shorter in both gates: lock lag p90 by 0.3 to 0.9 s, first locked text by 0.3 to 1.0 s, and first shown text by about 1 s in Japanese and English.

Open, for the maintainer:

1. Whether the Japanese limit of 2026-11-11 still covers the gate's failure, now that a second talk carries part of it, or whether the loss on that talk is taken up first. That would be recognition work beyond the cost of a decode, which the tuning pause still covers.
2. Whether the Spanish run stands with ten minutes of outside load.

## Commands

```text
pnpm gate:run --gate ja --segmentation rolling --smoke
pnpm gate:run --gate ja --segmentation rolling --held-out .local/fixtures/held-out/held-out.json
pnpm gate:run --gate es --segmentation rolling --held-out .local/fixtures/held-out/held-out-es.json
pnpm gate:score benchmarks/results/gate-<gate>-rolling-<stamp> --held-out <manifest> --held-out-results .local/fixtures/held-out/results-rolling-<stamp>
```

The per-talk figures and the positions of lost stretches came from scratch scripts that print counts and rates. Both runs went from the main tree in a detached terminal session: pnpm refuses to run from a worktree whose `node_modules` is a link.
