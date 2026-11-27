# Translation delay in all seven pairs with the shared encoder pass

2026-11-26 into 2026-11-27, after [the shared encoder pass](2026-11-26-shared-encoder-pass.md) went live. `pnpm gate:delay --gates ja,es,fr,it,pt,zh,ko --review <ignored folder>`, on the Air on mains power, from a frozen tree at `bc4c890` with no uncommitted changes. Run `delay-20261126T195604`, from 19:56 to 00:50 by the Mac's clock, the pairs back to back as part 6 is measured. No paid calls. Timings, counts and rates only.

It is the first run to hold all seven pairs. The five pairs of [the run of 2026-11-19](2026-11-19-translation-delay-host-probe-run.md) compare with it; Chinese with [its first run](2026-11-22-chinese-korean-local-translation.md) and Korean with [its repeat](2026-11-25-korean-script-guard.md).

## Load

The Mac was not idle. From about 21:00 it was in use, with the display server and an application busy and a load average of up to 5.6 against about 2 before. During the second half of the Portuguese pair a job of another project's CI runner took the load average to between 26 and 31. The host probe read thermal fair in every sample of the run, the caption workers at 46% to 62% of the GPU by pair, and everything else at 4% or less.

By the gate's rule a pair replayed beside other heavy work is void. That is the Portuguese pair, replayed again after the run. The first English talk of the Chinese pair began while the load was still falling. The use from 21:00 is the load a presenter's Mac carries and stands.

## Results

Last word of a row to its first translated text, per talk; target median ≤ 3.0 s and p90 ≤ 4.5 s.

| Pair | Talks passing | Medians | p90s | Before: passing, medians, p90s |
| --- | --- | --- | --- | --- |
| en-ja | 4 of 4 | 1.3 to 2.1 s | 2.2 to 3.1 s | 4 of 4, 1.8 to 2.3 s, 2.9 to 3.5 s |
| en-es | 8 of 8 | 1.3 to 2.2 s | 1.5 to 4.2 s | 8 of 8, 1.5 to 2.4 s, 2.2 to 3.9 s |
| en-fr | 8 of 8 | 1.2 to 1.7 s | 1.7 to 4.2 s | 8 of 8, 1.5 to 2.2 s, 2.2 to 3.4 s |
| en-it | 7 of 8 | 1.4 to 2.5 s | 2.4 to 6.6 s | 7 of 8, 1.8 to 2.8 s, 2.8 to 6.0 s |
| en-pt, void | 4 of 8 | 1.3 to 4.3 s | 1.9 to 7.0 s | 8 of 8, 1.4 to 2.7 s, 2.4 to 4.1 s |
| en-zh-Hant | 4 of 4 | 1.5 to 2.2 s | 2.7 to 4.0 s | 4 of 4, 2.0 to 2.3 s, 2.5 to 3.8 s |
| en-ko | 6 of 6 | 1.3 to 2.1 s | 1.9 to 3.1 s | 6 of 6, 1.6 to 2.7 s, 2.5 to 3.9 s |

The Portuguese pair again, `pnpm gate:delay --gates pt`, run `delay-20261127T005430`, from 00:54 to 01:39 on the same tree, with a load average of 1.3 to 2.6:

| Pair | Talks passing | Medians | p90s |
| --- | --- | --- | --- |
| en-pt | 8 of 8 | 1.3 to 2.3 s | 1.9 to 4.2 s |

With it, 45 of 46 talks pass, as 45 did before. A talk's median is shorter than in its earlier run on 43 of the 46, by 0.4 s at the median of the talks; its p90 is shorter by 0.3 s at the median and moves between 1.4 s shorter and 1.9 s longer, the last on a French talk.

- Over the 38 talks outside Portuguese, the median of the talks' medians is 1.6 s against 2.1 s before, and of their p90s 2.9 s against 3.4 s. 37 pass, as before.
- The Italian talk `held-it-7TqiEZn5uBE` fails as in every run, on its p90, 6.6 s with a median of 2.5 s. Its rows close at the length limit on segments that take long to end.
- The gain is largest where rows close at a pause and smallest on continuous speech: the two Chinese lectures, whose rows all close at the length limit, have medians of 2.2 s against 2.3 s.

## Recognition

The run wrote its rows, so recognition error could be scored against the references and set beside each talk's one-pass decode and its latest gate run. A part 6 replay is not a gate run: the translator shares the GPU, and each pair's English talks are replayed in that pair. Error and deletions over the one-pass decode, in points, this run and then the gate run, on the talks both hold:

| Language | Talks | This run | Gate run |
| --- | --- | --- | --- |
| English, in seven pairs | 2 | −0.28 to +0.56, −0.39 to +0.06 | +0.56, +0.17 |
| Japanese | 2 | +2.56, +1.50 | +1.37, +0.69 |
| Spanish | 6 | +1.23, +1.21 | +0.64, +0.52 |
| French | 6 | +2.80, +0.63 | +2.70, +0.54 |
| Italian | 6 | +0.35, +0.31 | +0.48, +0.39 |
| Portuguese, replayed again | 6 | +1.78, +1.33 | +1.47, +1.17 |
| Chinese | 2 | +1.99, +0.92 | +1.77, +0.67 |
| Korean | 4 | +0.44, +0.22 | +0.38, +0.15 |

Five languages and English are level with their gate runs, Portuguese and Chinese a few tenths above. Japanese and Spanish are not, each through one talk:

- `held-ja--6K2nN9aWsg` lacks the same 34 characters as in both shared passes of the controlled comparison: one decode in a repetition loop, filtered.
- `held-es-U0bRlf7xmYs` lacks three stretches, 165 characters of about 3,870, each at the start of a row beside decodes detected outside the pair. Two such decodes in a row on a window over 3 s drop that window's audio, a rule meant for speech in a third language.

Neither comes from the shared detection deciding differently. On the Spanish talk the old path and the live one gave the same result in 72 of 77 windows of 1 to 8 s, and the other 5 differ only in their counters. The talk's speaker is one mlx-whisper's own detection hears as Galician: over 76 windows it names Spanish in 44 and Galician in 27, where detection over the decode's input names Spanish in 69. That detection is under 0.95 sure in two thirds of the windows, so the live path falls back to the old one there. The same talk showed 10 and 7 dropped off-pair decodes in the runs of 2026-11-18 and 2026-11-19, and 15 here.

What changed is timing. Decodes now finish inside their one-second interval, so a row gets more of them before its language settles: more windows on which a decode can loop, and more chances of two decodes outside the pair in a row. Both losses are of that kind. The other Spanish talks, and every talk of the other five languages, show the same off-pair counts as before.

## What a display showed

Per row, from the replay's `shown` events, for a display that shows text early, by the language of the talk:

| Language | Talk replays | Rows with text before their final | Word changes per minute | Share of letters shown that then changed | Rows where shown text ended inside a word |
| --- | --- | --- | --- | --- | --- |
| English | 14 | 68% | 0.65 | 3.9% | 0 of 740 |
| Japanese | 2 | 86% | 0.16 | 0.2% | 0 of 98 |
| Spanish | 6 | 62% | 0.26 | 1.1% | 0 of 308 |
| French | 6 | 48% | 0.26 | 1.2% | 0 of 370 |
| Italian | 6 | 76% | 0.32 | 1.8% | 1 of 238 |
| Portuguese, the void pair | 6 | 67% | 0.35 | 1.2% | 0 of 267 |
| Chinese | 2 | 100% | 0.49 | 0.6% | 0 of 212 |
| Korean | 4 | 91% | 0.20 | 0.5% | 0 of 235 |

English changes on screen most, about twice every three minutes. The word rule of 2026-11-23 for accented letters and Hangul holds on talks: one row in 2,468 showed text that ended inside a word.

## Standing

Part 6 on this run: Japanese, Spanish, French, Chinese and Korean meet it on every talk. Italian misses on the one talk it has always missed on, which the maintainer accepted on 2026-11-18. Portuguese meets it on every talk in its second replay.

Open, for the maintainer:

1. The two talks that lose text. The rules that lose it are older than this change and fire more often with it. The Japanese gate's held-out part and the Spanish gate's deletion target were last run with the old timing, and a gate run of each would say where they stand.
2. Whether detection over the decode's input should decide more often. It was right more often than mlx-whisper's own on the Spanish talk, 69 windows against 44, and as often on the 556 short windows of eight languages in the shared-pass entry. That would be a change in what is recognized.
3. Whether an off-pair decode should drop a window's audio when detection gives the pair a real share.

## Commands

```text
pnpm gate:delay --gates ja,es,fr,it,pt,zh,ko --review <ignored folder>
pnpm gate:delay --gates pt --review <ignored folder>
pnpm gate:delay --score benchmarks/results/delay-20261126T195604
```

The comparisons with the gate runs and the window checks ran from scratch scripts that print counts and rates.
