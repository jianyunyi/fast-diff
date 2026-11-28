# fast-diff — a faster makefun-diff 1.0.0 drop-in

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/jianyunyi/fast-diff/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/jianyunyi/fast-diff/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A dependency-free ES module (`solve.js`) whose `run({ old, new })` returns exactly the patch that make.fun's reference program **makefun-diff 1.0.0** returns — the same greedy Myers search, the same deletion-wins tie-break, the same hunk rules — at about **3× the speed** on the practice set (436 ms vs 1,328 ms of in-process diff work over the four practice cases; answers verified byte-identical, including a 2,000-case randomised fuzz against the reference and the full practice set at 4/4).

## How it is faster (same algorithm, lighter machinery)

- **Line interning.** Both texts are split once and every line is interned to an integer id through one shared map (a final line without its newline gets a distinct id, since line equality includes the newline). Every comparison in the search and the prefix/suffix trim is then an integer compare on `Int32Array`s — no string comparisons in the hot loop.
- **Typed-array Myers.** The search keeps its history as a triangular `Int32Array` of furthest-reaching positions instead of a linked list of path objects per step: no per-step allocation, no GC churn. Snakes walk the id arrays inline in the k-loop.
- **Backtracking** replays the stored triangle with the reference's own candidate-validity and tie rules, so the recovered script is the reference's script, run for run.
- **Patch assembly** aggregates change runs, groups hunks (gap ≤ 6 kept lines) and writes the body from the split parts with plain concatenation into a pre-sized array.

`main.ts` is the harness driver: it sets `--no-incremental-marking`, reads `cases.json` from the input directory, answers each case with `run()`, and writes the answers array to `answers.json`.

MIT licensed.
