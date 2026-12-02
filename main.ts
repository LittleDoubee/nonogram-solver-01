// Nonogram solver for make.fun nonogram-solver-01-run-20261202 (program/v1).
//
// Approach (hand-written): exact line solving by forward/backward reachability
// over the placement DAG (every placement consistent with the current partial
// line is considered, so all forced cells are found), a propagation worklist
// that only re-solves dirty lines, probing (each unknown cell tried both ways;
// a value that contradicts is ruled out, cells both trials agree on are kept)
// when propagation stalls, and depth-first branching on the most constrained
// unknown cell. Fully deterministic: the search budget is counted in
// line-solve calls, never in wall-clock time, and no clock, environment or
// randomness is read as a source of variation.
//
// Usage: node main.ts ; reads $MAKEFUN_INPUT_DIR (default /input), writes
// $MAKEFUN_OUTPUT_DIR (default /output), one solution.txt per instance id.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNK = 0;
const FIL = 1;
const EMP = 2;

interface Puzzle {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0]!.split(' ').map(Number);
  const clue = (l: string): number[] => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return {
    width: width!,
    height: height!,
    rows: lines.slice(1, 1 + height!).map(clue),
    cols: lines.slice(1 + height!, 1 + height! + width!).map(clue),
  };
}

// ---------------------------------------------------------------------------
// Exact line solver.
//
// A line of length L with clues c[0..k-1] and a partial state s (0 unknown,
// 1 filled, 2 empty). Placements form a DAG over states (i, p, g): i blocks
// placed, p cells consumed, g = 1 when the previous cell ends a block (so the
// next cell must be a gap). Transitions: skip cell p (needs s[p] != FIL),
// or place block i at p (needs g == 0 and cells [p, p+c[i]) all != EMP).
// Forward reachability F and backward reachability B (can reach an accept
// state (k, L, *)) mark exactly the edges that occur in some full placement.
// A cell is possibly filled iff some live place-edge covers it, possibly
// empty iff some live skip-edge covers it. Anything else forced is deduced;
// a cell with neither possibility (or no accept state at all) is a
// contradiction. All scratch buffers are preallocated per solver instance.
// ---------------------------------------------------------------------------
class LineSolver {
  private fwd: Uint8Array;
  private bwd: Uint8Array;
  private empPref: Int32Array;
  private diff: Int32Array;
  private possEmp: Uint8Array;
  private forced: Int8Array; // per-cell forced value: 0 none, 1 FIL, 2 EMP

  constructor(maxL: number, maxK: number) {
    const n = (maxK + 1) * (maxL + 1) * 2;
    this.fwd = new Uint8Array(n);
    this.bwd = new Uint8Array(n);
    this.empPref = new Int32Array(maxL + 1);
    this.diff = new Int32Array(maxL + 1);
    this.possEmp = new Uint8Array(maxL);
    this.forced = new Int8Array(maxL);
  }

  // Solves one line. Returns false on contradiction. On success, `forced`
  // (length L) holds 0/1/2 per cell for cells forced by this line that were
  // unknown in `s` (already-known cells report 0).
  solve(L: number, clues: number[], s: Uint8Array): boolean {
    const k = clues.length;
    const F = this.fwd;
    const B = this.bwd;
    const W1 = L + 1;
    const stride = W1 * 2;
    const n = (k + 1) * stride;
    F.fill(0, 0, n);
    B.fill(0, 0, n);
    this.forced.fill(0, 0, L);
    this.possEmp.fill(0, 0, L);

    // Prefix sums of forced-empty cells, for O(1) block-fit tests.
    const emp = this.empPref;
    emp[0] = 0;
    for (let x = 0; x < L; x++) emp[x + 1] = emp[x] + (s[x] === EMP ? 1 : 0);

    // Forward reachability, p ascending (all edges go to a larger p).
    F[0] = 1; // state (0, 0, 0)
    for (let p = 0; p < L; p++) {
      const sp = s[p]!;
      for (let i = 0; i <= k; i++) {
        const base = i * stride + p * 2;
        if (F[base] === 0 && F[base + 1] === 0) continue;
        if (sp !== FIL) F[base + 2] = 1; // skip cell p -> (i, p+1, 0)
        if (F[base] === 1 && i < k) {
          const c = clues[i]!;
          if (p + c <= L && emp[p + c]! - emp[p]! === 0) {
            F[(i + 1) * stride + (p + c) * 2 + 1] = 1; // place block i at p
          }
        }
      }
    }
    if (F[k * stride + L * 2] === 0 && F[k * stride + L * 2 + 1] === 0) return false;

    // Backward reachability, p descending.
    B[k * stride + L * 2] = 1;
    B[k * stride + L * 2 + 1] = 1;
    for (let p = L - 1; p >= 0; p--) {
      const sp = s[p]!;
      for (let i = k; i >= 0; i--) {
        const base = i * stride + p * 2;
        // Skip edge to (i, p+1, 0) is available from either g; the place
        // edge needs g == 0, so B(., ., 1) only follows the skip edge.
        const skip = sp !== FIL && B[base + 2] === 1 ? 1 : 0;
        let place = 0;
        if (i < k) {
          const c = clues[i]!;
          if (p + c <= L && emp[p + c]! - emp[p]! === 0 &&
              B[(i + 1) * stride + (p + c) * 2 + 1] === 1) place = 1;
        }
        B[base] = skip === 1 || place === 1 ? 1 : 0;
        B[base + 1] = skip;
      }
    }

    // Possibly-filled cells: union, per block, of live place-edges.
    const diff = this.diff;
    diff.fill(0, 0, L + 1);
    for (let i = 0; i < k; i++) {
      const c = clues[i]!;
      const iBase = i * stride;
      const i1Base = (i + 1) * stride;
      for (let p = 0; p + c <= L; p++) {
        if (F[iBase + p * 2] === 1 && emp[p + c]! - emp[p]! === 0 &&
            B[i1Base + (p + c) * 2 + 1] === 1) {
          diff[p]!++;
          diff[p + c]!--;
        }
      }
    }
    // Possibly-empty cells: live skip-edges.
    for (let x = 0; x < L; x++) {
      if (s[x] === FIL) continue;
      for (let i = 0; i <= k; i++) {
        const base = i * stride + x * 2;
        if ((F[base] === 1 || F[base + 1] === 1) && B[base + 2] === 1) {
          this.possEmp[x] = 1;
          break;
        }
      }
    }
    // Decide forced values.
    let run = 0;
    for (let x = 0; x < L; x++) {
      run += diff[x]!;
      const possFil = run > 0;
      const possEmp = this.possEmp[x] === 1;
      const cur = s[x]!;
      if (cur === UNK) {
        if (!possFil && !possEmp) return false;
        if (!possEmp) this.forced[x] = FIL;
        else if (!possFil) this.forced[x] = EMP;
      } else if (cur === FIL) {
        if (!possFil) return false;
      } else if (!possEmp) {
        return false;
      }
    }
    return true;
  }

  forcedAt(x: number): number {
    return this.forced[x]!;
  }
}

// ---------------------------------------------------------------------------
// Whole-puzzle solver: propagation worklist + probing + branching search.
// ---------------------------------------------------------------------------
interface Snapshot {
  grid: Uint8Array;
  rowUnk: Int32Array;
  colUnk: Int32Array;
  unknown: number;
  rowQ: number[];
  colQ: number[];
  rowHead: number;
  colHead: number;
  rowInQ: Uint8Array;
  colInQ: Uint8Array;
}

class PuzzleSolver {
  private W: number;
  private H: number;
  private rows: number[][];
  private cols: number[][];
  private grid: Uint8Array;
  private unknown: number;
  private rowUnk: Int32Array;
  private colUnk: Int32Array;
  private line: LineSolver;
  private colBuf: Uint8Array;
  private rowQ: number[];
  private colQ: number[];
  private rowInQ: Uint8Array;
  private colInQ: Uint8Array;
  private rowHead = 0;
  private colHead = 0;
  work = 0; // line-solve calls: the deterministic work budget unit
  private budget: number;

  constructor(p: Puzzle, budget: number) {
    this.W = p.width;
    this.H = p.height;
    this.rows = p.rows;
    this.cols = p.cols;
    this.grid = new Uint8Array(this.W * this.H);
    this.unknown = this.W * this.H;
    this.rowUnk = new Int32Array(this.H).fill(this.W);
    this.colUnk = new Int32Array(this.W).fill(this.H);
    let maxK = 0;
    for (const c of p.rows) maxK = Math.max(maxK, c.length);
    for (const c of p.cols) maxK = Math.max(maxK, c.length);
    this.line = new LineSolver(Math.max(this.W, this.H), maxK);
    this.colBuf = new Uint8Array(this.H);
    this.rowQ = [];
    this.colQ = [];
    this.rowInQ = new Uint8Array(this.H);
    this.colInQ = new Uint8Array(this.W);
    this.budget = budget;
  }

  private enqueueRow(r: number): void {
    if (this.rowInQ[r] === 0) {
      this.rowQ.push(r);
      this.rowInQ[r] = 1;
    }
  }

  private enqueueCol(c: number): void {
    if (this.colInQ[c] === 0) {
      this.colQ.push(c);
      this.colInQ[c] = 1;
    }
  }

  // Exact line solving is idempotent: fixing a line's forced cells rules out
  // no placement, so the same line needs no re-solve from its own changes.
  // Only the crossing line is dirtied (markRow/markCol choose which).
  private setCell(r: number, c: number, v: number, markRow: boolean, markCol: boolean): void {
    const pos = r * this.W + c;
    if (this.grid[pos] !== UNK) return;
    this.grid[pos] = v;
    this.unknown--;
    this.rowUnk[r]!--;
    this.colUnk[c]!--;
    if (markCol) this.enqueueCol(c);
    if (markRow) this.enqueueRow(r);
  }

  private snapshot(): Snapshot {
    return {
      grid: this.grid.slice(),
      rowUnk: this.rowUnk.slice(),
      colUnk: this.colUnk.slice(),
      unknown: this.unknown,
      rowQ: this.rowQ.slice(),
      colQ: this.colQ.slice(),
      rowHead: this.rowHead,
      colHead: this.colHead,
      rowInQ: this.rowInQ.slice(),
      colInQ: this.colInQ.slice(),
    };
  }

  private restore(s: Snapshot): void {
    this.grid.set(s.grid);
    this.rowUnk.set(s.rowUnk);
    this.colUnk.set(s.colUnk);
    this.unknown = s.unknown;
    this.rowQ = s.rowQ.slice();
    this.colQ = s.colQ.slice();
    this.rowHead = s.rowHead;
    this.colHead = s.colHead;
    this.rowInQ.set(s.rowInQ);
    this.colInQ.set(s.colInQ);
  }

  // Replace the whole grid with g (a fully propagated trial result) and
  // reseed every line as dirty, then propagate to settle.
  private applyGrid(g: Uint8Array): boolean {
    this.grid.set(g);
    this.unknown = 0;
    this.rowUnk.fill(0);
    this.colUnk.fill(0);
    for (let r = 0; r < this.H; r++) {
      for (let c = 0; c < this.W; c++) {
        if (this.grid[r * this.W + c] === UNK) {
          this.unknown++;
          this.rowUnk[r]!++;
          this.colUnk[c]!++;
        }
      }
    }
    this.rowQ.length = 0;
    this.colQ.length = 0;
    this.rowHead = 0;
    this.colHead = 0;
    this.rowInQ.fill(0);
    this.colInQ.fill(0);
    for (let r = 0; r < this.H; r++) this.enqueueRow(r);
    for (let c = 0; c < this.W; c++) this.enqueueCol(c);
    return this.propagate();
  }

  // Propagate until the worklist is empty. Returns false on contradiction.
  private propagate(): boolean {
    while (this.rowHead < this.rowQ.length || this.colHead < this.colQ.length) {
      while (this.rowHead < this.rowQ.length) {
        const r = this.rowQ[this.rowHead++]!;
        this.rowInQ[r] = 0;
        this.work++;
        const base = r * this.W;
        const view = this.grid.subarray(base, base + this.W);
        if (!this.line.solve(this.W, this.rows[r]!, view)) return false;
        for (let x = 0; x < this.W; x++) {
          const f = this.line.forcedAt(x);
          if (f !== 0) this.setCell(r, x, f, false, true);
        }
      }
      while (this.colHead < this.colQ.length) {
        const c = this.colQ[this.colHead++]!;
        this.colInQ[c] = 0;
        for (let y = 0; y < this.H; y++) this.colBuf[y] = this.grid[y * this.W + c]!;
        this.work++;
        if (!this.line.solve(this.H, this.cols[c]!, this.colBuf)) return false;
        for (let y = 0; y < this.H; y++) {
          const f = this.line.forcedAt(y);
          if (f !== 0) this.setCell(y, c, f, true, false);
        }
      }
    }
    return true;
  }

  // One probing pass: every unknown cell tried both ways (most constrained
  // first). Returns 'solved' | 'contradiction' | 'stuck' | 'budget', plus
  // whether the pass moved anything.
  private probePass(): { status: string; moved: boolean } {
    // Deterministic order: most constrained cells first, ties by cell index.
    const cells: number[] = [];
    for (let i = 0; i < this.grid.length; i++) {
      if (this.grid[i] === UNK) cells.push(i);
    }
    cells.sort((a, b) => {
      const sa = this.rowUnk[(a / this.W) | 0]! + this.colUnk[a % this.W]!;
      const sb = this.rowUnk[(b / this.W) | 0]! + this.colUnk[b % this.W]!;
      return sa - sb || a - b;
    });
    let moved = false;
    for (const cell of cells) {
      if (this.grid[cell] !== UNK) continue; // set by an earlier trial
      if (this.work > this.budget) return { status: 'budget', moved };
      const r = (cell / this.W) | 0;
      const c = cell % this.W;
      const snap = this.snapshot();
      // Trial FIL.
      this.setCell(r, c, FIL, true, true);
      const okA = this.propagate();
      const gridA = okA ? this.grid.slice() : null;
      this.restore(snap);
      // Trial EMP.
      this.setCell(r, c, EMP, true, true);
      const okB = this.propagate();
      const gridB = okB ? this.grid.slice() : null;
      this.restore(snap);
      if (!okA && !okB) return { status: 'contradiction', moved };
      if (!okA) {
        if (!this.applyGrid(gridB!)) return { status: 'contradiction', moved };
        moved = true;
      } else if (!okB) {
        if (!this.applyGrid(gridA!)) return { status: 'contradiction', moved };
        moved = true;
      } else {
        // Both trials consistent: keep the cells they agree on.
        const merged = this.grid.slice();
        let changed = false;
        for (let i = 0; i < merged.length; i++) {
          if (merged[i] === UNK && gridA![i] !== UNK && gridA![i] === gridB![i]) {
            merged[i] = gridA![i]!;
            changed = true;
          }
        }
        if (changed) {
          if (!this.applyGrid(merged)) return { status: 'contradiction', moved };
          moved = true;
        }
      }
      if (this.unknown === 0) return { status: 'solved', moved: true };
    }
    return { status: 'stuck', moved };
  }

  // Probing to a fixed point. Returns false only on contradiction/budget.
  private probe(): boolean {
    for (;;) {
      const { status, moved } = this.probePass();
      if (status === 'solved') return true;
      if (status === 'contradiction' || status === 'budget') return false;
      if (!moved) return true; // stuck, but consistent
      if (this.unknown === 0) return true;
    }
  }

  // Most constrained unknown cell: minimise row unknowns + column unknowns.
  private pickCell(): number {
    let best = -1;
    let bestScore = Infinity;
    for (let r = 0; r < this.H; r++) {
      if (this.rowUnk[r] === 0) continue;
      for (let c = 0; c < this.W; c++) {
        if (this.grid[r * this.W + c] !== UNK) continue;
        const score = this.rowUnk[r]! + this.colUnk[c]!;
        if (score < bestScore) {
          bestScore = score;
          best = r * this.W + c;
          if (score === 2) return best; // cannot do better
        }
      }
    }
    return best;
  }

  private search(depth: number): boolean {
    if (!this.propagate()) return false;
    if (this.unknown === 0) return true;
    if (this.work > this.budget) return false;
    // Probing is the workhorse on these random puzzles: at the root, and
    // deeper whenever few cells are left (cheap there).
    if (depth === 0 || this.unknown <= 600) {
      if (!this.probe()) return false;
      if (this.unknown === 0) return true;
      if (this.work > this.budget) return false;
    }
    const cell = this.pickCell();
    if (cell < 0) return false;
    const r = (cell / this.W) | 0;
    const c = cell % this.W;
    const snap = this.snapshot();
    // Try filled first: planted density is ~0.5, filled-first is as good as
    // any fixed order and keeps the run deterministic.
    for (const v of [FIL, EMP]) {
      this.restore(snap);
      this.setCell(r, c, v, true, true);
      if (this.search(depth + 1)) return true;
    }
    this.restore(snap);
    return false;
  }

  solve(): { solved: boolean; work: number } {
    for (let r = 0; r < this.H; r++) this.enqueueRow(r);
    for (let c = 0; c < this.W; c++) this.enqueueCol(c);
    const solved = this.search(0);
    return { solved, work: this.work };
  }

  gridText(): string {
    const lines: string[] = [];
    for (let r = 0; r < this.H; r++) {
      let s = '';
      for (let c = 0; c < this.W; c++) {
        s += this.grid[r * this.W + c] === FIL ? '#' : '.';
      }
      lines.push(s);
    }
    return lines.join('\n') + '\n';
  }
}

// ---------------------------------------------------------------------------
// Driver: one run over the whole set, deterministic work budget per puzzle
// scaled by area (larger puzzles get more search work). Unsolved or
// budget-exhausted puzzles still emit a well-formed grid (unknowns as '.'),
// so every instance is answered in format.
// ---------------------------------------------------------------------------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const ids = readdirSync(I).sort();
for (const id of ids) {
  const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const area = puzzle.width * puzzle.height;
  // Work budget in line-solve calls, scaled by area. Calibrated on the
  // practice set: the 44x43 puzzle solves at ~70k work, the 60-70 puzzles
  // do not solve even at 500k, so the cap keeps the whole set's worst-case
  // wall time far inside the 60 s budget on a slower machine.
  const budget = 30000 + area * 25;
  const solver = new PuzzleSolver(puzzle, budget);
  solver.solve();
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), solver.gridText());
}
