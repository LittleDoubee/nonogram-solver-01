# Nonogram solver

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/LittleDoubee/nonogram-solver-01/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/LittleDoubee/nonogram-solver-01/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)


Entry for make.fun `nonogram-solver-01-run-20261202` (program/v1).

`main.ts` solves all 10 puzzles of a set in one run (Node 22, no
dependencies): exact line solving by forward/backward reachability over the
placement DAG, a propagation worklist, probing, and depth-first branching on
the most constrained unknown cell. Deterministic: the search budget is
counted in line-solve calls, never in wall-clock time.

Run: `node main.ts` with `$MAKEFUN_INPUT_DIR` (default `/input`) holding
`<id>/puzzle.txt` per instance; writes `<id>/solution.txt` under
`$MAKEFUN_OUTPUT_DIR` (default `/output`).

Practice set: 6/10 solved (i001–i006), 10/10 answered in format, total
16.5 s for the set on the build machine.
