# Speed experiments beside the shared encoder pass: three not adopted, one lock rule measured

2026-11-26, the same session as [the shared encoder pass](2026-11-26-shared-encoder-pass.md), on the Air on mains power. No paid calls and no microphone. Local recognition `turbo-q4`, local translator `qwen3.5-4b-q4`. Timings, counts and rates only. Live is unchanged by anything in this entry.

## Reading the next translation request ahead

A translation prompt's context rows change with every row, so the prompt cache's shared start ends where they begin, and each request still reads about 250 of its 700 tokens. With `prepare`, whenever no translation runs or waits, the controller hands the translator the next row's request without its text, and the worker computes the model state for it ahead of the row's close. It is `prepare: true` on the adapter and `--prepare` on `pnpm replay:contention`.

A scratch bench sent stored rows of two held-out talks in `en-ja` to the adapter in order, 2.5 s apart, 30 requests an arm, each arm twice:

| | Without | With |
| --- | --- | --- |
| Prompt tokens still to read, median | 251 | 45 |
| First translated text alone on the GPU, median / p90 | 0.34 / 0.46 s | 0.22 / 0.27 s |
| The same beside one recognition decode a second | 0.39 to 0.48 / 0.56 to 0.84 s | 0.35 to 0.37 / 0.46 to 0.50 s |

Two costs came with it.

- A request that arrives while the worker is still reading ahead waits for it. With requests 0.3 s apart, first translated text took 0.55 to 0.83 s at the median against 0.24 to 0.46 s without. Rows that close in quick succession would pay this.
- The replies change. Over 300 stored rows in five pairs, each sent with the same stored context both ways, 46 came back worded differently: the same computation in two steps does not round the same way, and the model picks its next word greedily. An agent read the 46 pairs blind: 25 equal, 16 better without, 5 better with.

Not adopted. The gain is about 0.1 s of a delay now near 1.5 s, and the read leans against it. The option stays, off.

## The translator's fixed cost

A request that has only 45 tokens left to read still takes over 0.2 s to its first token. Two guesses at where that goes were profiled over 50 stored requests: the copy of the stored state made for every request, and mlx-lm setting its memory limit at the start of every generation and restoring it at the end.

| Variant | First token, median |
| --- | --- |
| As the worker does it, run first | 0.39 s |
| No copy: the stored state used and trimmed back | 0.50 s |
| Memory limit set once | 0.56 s |
| Both | 0.54 s |
| As the worker does it, run last | 0.53 s |

Neither helps. The copy takes about 1 ms. All five runs gave identical replies. The same requests ran about a third slower once the Mac had warmed up, which is what the run order shows. Nothing changed.

## A shorter encoder window

The encoder reads 30 s whatever the audio's length. An experiment cut its input to the audio plus a margin and gave the decoder the shorter encoding. On a warm Mac a decode with the language given fell from 0.60 s to 0.11 to 0.13 s for 2 s of audio and from 0.62 s to 0.18 to 0.20 s for 5 s, with a margin of 2 or 3 s. With 1 s or less, a decode of 2 s of audio took as long as the whole input: the decoder ran on.

Recognition does not survive it. Of 303 windows of 2 to 15 s from a talk in each of 8 languages, decoded both ways with a margin of 2 s, 7 gave the same result. In 62 one of the two was rejected outright, and in 160 the text was less than nine tenths alike. Of the 2 s windows, 74 of 79 returned text with the whole input and 37 with the margin.

The stop rule set before the run was a loss of half a point of error in any language. Stopped there; the code is removed. This model needs its whole input.

## Locking on one decode

A locked segment needs two decodes in a row to agree on it, so its end waits one decode, about a second, after it first appears whole. Two rules lock on the first:

- `freshLengthClose`, built on 2026-11-20: only when the decode's settled segments take the row to its length limit.
- `prefixLock`, new: for any lock. The decode before was sent about a second earlier and could not hold the segment's end. When it agrees with the newer decode on all of its own text but its last characters, the settled segments lock as far as that agreement reaches into them.

`scripts/local/held_out_sim.py` replays held-out talks in virtual time with each decode's real time. Two English and two Japanese talks, on a warm Mac:

| Rule | English: error, over one-pass | Japanese: error, over one-pass | Lock lag, median per talk | Locks on one decode, per talk |
| --- | --- | --- | --- | --- |
| Live | 13.43%, 0.39 | 14.49%, 2.48 | 2.00 to 2.26 s | none |
| Fresh length | 13.38%, 0.33 | 14.41%, 2.40 | 1.75 to 2.08 s | 6 to 14 |
| Prefix, last 12 characters free in English and 4 in Japanese | 14.21%, 1.17 | 14.12%, 2.11 | 1.42 to 1.71 s | 23 to 39 |
| Prefix, last 4 characters free, English talks only | 13.88%, 0.84 | not run | 1.62 to 1.91 s | 12 to 18 |

Fresh length is safe and small: it applies to few locks. The prefix rule cuts the lag on every talk and costs English 0.4 to 0.8 points in the simulator. One of the two English talks moves by that much between identical real-time replays, so the simulator does not settle the cost. The adapter's rule allows 4 characters in every language.

### In real time

`pnpm replay:contention --translate local`, live against `--prefix-lock`, in the order live, prefix, prefix, live with no pause, from a frozen tree at `bc4c890`: two talks in `en-ja` for 52 minutes, then two in `en-it` for 44. Load average 1.5 to 2.8. Each cell is the two live passes, then the two prefix passes:

| Talk | Last word to first translated text, median | Its p90 | Lock lag, median | Recognition error |
| --- | --- | --- | --- | --- |
| held-en-4320211 | 1.5, 1.5 · 1.4, 1.4 s | 2.9, 2.6 · 2.4, 2.3 s | 1.5, 1.6 · 1.4, 1.4 s | 11.49%, 11.39% · 11.49%, 11.30% |
| held-ja-0jJLyvNn_to | 2.1, 2.1 · 1.9, 1.9 s | 2.3, 2.3 · 2.2, 2.2 s | 1.7, 1.7 · 1.5, 1.5 s | 5.85%, 5.90% · 5.90%, 5.85% |
| held-it-7TqiEZn5uBE | 2.3, 2.3 · 2.3, 2.3 s | 4.0, 4.4 · 3.9, 4.1 s | 2.0, 1.9 · 1.8, 1.9 s | 13.20%, 13.08% · 13.32%, 13.08% |
| held-it-AILi62xo7j8 | 1.9, 1.6 · 1.5, 1.5 s | 3.5, 3.2 · 2.8, 2.4 s | 1.9, 1.8 · 1.8, 1.8 s | 3.76%, 3.63% · 3.63%, 3.76% |

- The gain is small: nothing to 0.2 s at the median, and 0.1 to 0.8 s at p90, taking each arm's two passes together.
- Recognition error does not move. Row ends were checked without reading them: of the rows closed at their length limit, the share whose last letters also stand in the reference is 84% to 93% with the rule and 88% to 90% without, and every such row end with the rule also stands in another pass's text.
- The Italian talk that failed part 6 in earlier runs is untouched. Its long waits are segments that do not end, which no agreement rule shortens.
- Allowing 4 characters keeps most single-decode locks out: a decode cut inside a longer word disagrees by more than that.

Whether `--prefix-lock` goes live is the maintainer's decision. It would be a change to recognition, which a gate run would have to follow.

## What the display showed

Replays now count, per row, what a display that shows text early had of it; `pnpm replay:contention` writes the counts as `shown` events. Over the live passes of the four talks above:

| Talk | Rows with text before their final | Word changes per minute | Share of letters shown that then changed | Text shown ending inside a word |
| --- | --- | --- | --- | --- |
| held-en-4320211 | 77% to 78% | 0.8 | 5.5% | never |
| held-ja-0jJLyvNn_to | 98% to 100% | 0.0 to 0.3 | 0.0% to 0.5% | never |
| held-it-7TqiEZn5uBE | 89% to 90% | 0.6 to 1.2 | 4.1% to 5.0% | never |
| held-it-AILi62xo7j8 | 89% to 92% | 0.2 to 0.6 | 0.5% to 2.9% | never |

Text shown early never ended inside a word in any pass, which is the first measurement on talks of the word rule extended to accented letters on 2026-11-23. The counts for every language, Korean among them, are in [the seven-pair run](2026-11-26-translation-delay-seven-pairs.md). The prefix lock leaves these figures where they are.

## Commands

```text
pnpm replay:contention --pair en-ja --translate local [--prefix-lock] [--prepare] --review <ignored file> --out <file> <talks>
.local/venv/bin/python scripts/local/held_out_sim.py --talks <ids> [--lock fresh-length|prefix] [--prefix-tail 12]
pnpm diag:latency <file>
```

The benches of the translator and of the encoder window were scratch scripts and are not in the tree.
