import { describe, it, expect } from 'vitest';
import { solve, solveAtInnerLimit, type SolverInput, type SeamInput } from './solver';
import { buildSeams, createInitialState, resizeState, toSolverInput } from './model';

/** 与 solver 的布角定义同序：逐布片、四角 0左上 1右上 2左下 3右下。 */
function enumerateCorners(input: SolverInput): {
  cell: number;
  seamIdx: number[];
  towards: boolean[];
  inFrame: boolean;
}[] {
  const { rows, cols, seams, frame } = input;
  const deltas = [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ];
  const defs: ReturnType<typeof enumerateCorners> = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cell = r * cols + c;
      for (const [dr, dc] of deltas) {
        const nr = r + dr;
        const nc = c + dc;
        const seamIdx: number[] = [];
        const towards: boolean[] = [];
        if (nr >= 0 && nr < rows) {
          const other = nr * cols + c;
          const idx = seams.findIndex(
            (s) => (s.a === cell && s.b === other) || (s.a === other && s.b === cell),
          );
          if (idx >= 0) {
            seamIdx.push(idx);
            towards.push(seams[idx].a === cell);
          }
        }
        if (nc >= 0 && nc < cols) {
          const other = r * cols + nc;
          const idx = seams.findIndex(
            (s) => (s.a === cell && s.b === other) || (s.a === other && s.b === cell),
          );
          if (idx >= 0) {
            seamIdx.push(idx);
            towards.push(seams[idx].a === cell);
          }
        }
        const inFrame =
          frame !== null &&
          r >= frame.r0 &&
          r <= frame.r1 &&
          c >= frame.c0 &&
          c <= frame.c1;
        defs.push({ cell, seamIdx, towards, inFrame });
      }
    }
  }
  return defs;
}

/** 暴力枚举全部缝份朝向，返回所有满足框外普通上限的方案。 */
function bruteForce(input: SolverInput): Array<{ dirs: Array<'a' | 'b'>; corners: number[] }> {
  const n = input.seams.length;
  const solutions: Array<{ dirs: Array<'a' | 'b'>; corners: number[] }> = [];
  const { baseLayers, seams, normalLimit } = input;
  const cornerDefs = enumerateCorners(input);

  const total = 1 << n;
  for (let mask = 0; mask < total; mask++) {
    const dirs: Array<'a' | 'b'> = [];
    let fixedOk = true;
    for (let i = 0; i < n; i++) {
      const bit = ((mask >> i) & 1) === 1;
      dirs.push(bit ? 'a' : 'b');
      const fixed = seams[i].fixedDir;
      if (fixed && fixed !== dirs[i]) fixedOk = false;
    }
    if (!fixedOk) continue;

    const cornerValues: number[] = [];
    let feasible = true;
    for (const def of cornerDefs) {
      let v = baseLayers[def.cell];
      def.seamIdx.forEach((idx, k) => {
        const bit = ((mask >> idx) & 1) === 1;
        if (bit === def.towards[k]) v += seams[idx].allowance;
      });
      cornerValues.push(v);
      // 暴力枚举只校验框外普通上限；框内上限在调用处单独扫描
      if (!def.inFrame && v > normalLimit) feasible = false;
    }
    if (feasible) solutions.push({ dirs, corners: cornerValues });
  }
  return solutions;
}

function makeInput(
  rows: number,
  cols: number,
  opts: {
    bases?: number[];
    allowances?: Record<number, number>;
    fixed?: Record<number, 'a' | 'b'>;
    limit?: number;
    frame?: SolverInput['frame'];
  } = {},
): SolverInput {
  const seams: SeamInput[] = buildSeams(rows, cols).map((s) => ({
    ...s,
    allowance: opts.allowances?.[s.id] ?? 1,
    fixedDir: opts.fixed?.[s.id] ?? null,
  }));
  return {
    rows,
    cols,
    baseLayers: opts.bases ?? new Array(rows * cols).fill(2),
    seams,
    normalLimit: opts.limit ?? 3,
    frame: opts.frame ?? null,
  };
}

/** 校验求解结果与给定框内上限自洽。 */
function expectSelfConsistent(input: SolverInput, m: number | null) {
  const res = solve(input);
  expect(res.feasible).toBe(true);
  for (const corner of res.corners) {
    const cap = corner.inFrame ? (m as number) : input.normalLimit;
    expect(corner.value).toBeLessThanOrEqual(cap);
    expect(corner.ok).toBe(true);
  }
  // 固定缝朝向必须保留
  for (const s of res.seams) {
    const src = input.seams.find((x) => x.id === s.id)!;
    if (src.fixedDir) expect(s.dir).toBe(src.fixedDir);
  }
  return res;
}

describe('2-SAT 求解器与暴力枚举对照', () => {
  it('2×2 无框：可行判定与所有角标自洽', () => {
    const input = makeInput(2, 2, { limit: 3 });
    const res = solve(input);
    expect(res.feasible).toBe(true);
    expect(res.minInnerLimit).toBeNull();
    const bf = bruteForce(input);
    expect(bf.length).toBeGreaterThan(0);
    // 求解器给出的熨向必须是暴力解之一
    const dirs = res.seams.map((s) => s.dir);
    const matched = bf.some((sol) => sol.dirs.every((d, i) => d === dirs[i]));
    expect(matched).toBe(true);
  });

  it('2×2 框选单格：最小框内上限等于暴力扫描的最小可行 M', () => {
    const input = makeInput(2, 2, {
      bases: [2, 2, 2, 2],
      limit: 3,
      frame: { r0: 0, c0: 0, r1: 0, c1: 0 },
    });
    const res = solve(input);
    expect(res.feasible).toBe(true);
    expectSelfConsistent(input, res.minInnerLimit);

    // 暴力：枚举朝向，在框外上限守得住的方案中求框内角最大值的最小者
    const bf = bruteForce(input);
    let best = Infinity;
    for (const sol of bf) {
      const values = solveWithFixedDirs(input, sol.dirs);
      const frameMax = Math.max(
        ...values.filter((_, i) => res.corners[i].inFrame),
      );
      const outsideOk = values.every((v, i) => res.corners[i].inFrame || v <= input.normalLimit);
      if (outsideOk) best = Math.min(best, frameMax);
    }
    expect(res.minInnerLimit).toBe(best);

    // 最小性：M-1 应当无解
    if ((res.minInnerLimit as number) > 0) {
      expect(solveAtInnerLimit(input, (res.minInnerLimit as number) - 1)).toBe(false);
    }
  });

  it('框选无法挽救框外冲突时无解：撤下排法且与暴力结论一致', () => {
    // L=2 且只放宽左上角：框外布角无可行朝向
    const input = makeInput(2, 2, {
      bases: [2, 2, 2, 2],
      limit: 2,
      frame: { r0: 0, c0: 0, r1: 0, c1: 0 },
    });
    const res = solve(input);
    expect(res.feasible).toBe(false);
    expect(res.seams).toHaveLength(0);
    expect(res.corners).toHaveLength(0);
    expect(res.reason).toBeTruthy();
    expect(bruteForce(input)).toHaveLength(0);
  });

  it('压线登记锁死朝向，结果中不可翻转', () => {
    const input = makeInput(2, 2, {
      fixed: { 0: 'a', 1: 'b', 2: 'a' },
      limit: 4,
    });
    const res = expectSelfConsistent(input, null);
    expect(res.seams[0].dir).toBe('a');
    expect(res.seams[1].dir).toBe('b');
    expect(res.seams[2].dir).toBe('a');
    expect(res.seams.every((s) => s.fixed === (input.seams.find((x) => x.id === s.id)!.fixedDir !== null))).toBe(true);
  });

  it('补登一条压线后自动重算，且框选保留', () => {
    let state = createInitialState(2, 2);
    state.frame = { r0: 0, c0: 0, r1: 1, c1: 0 };
    const before = solve(toSolverInput(state));
    expect(before.feasible).toBe(true);

    // 登记缝 0 倒向 a，状态对象里框选不动
    state.seamFixed[0] = 'a';
    const after = solve(toSolverInput(state));
    expect(after.feasible).toBe(true);
    expect(state.frame).toEqual({ r0: 0, c0: 0, r1: 1, c1: 0 });
    expect(after.seams.find((s) => s.id === 0)!.dir).toBe('a');
    expect(after.seams.find((s) => s.id === 0)!.fixed).toBe(true);
  });

  it('压线冲突导致无解：撤下旧排法并给出原因', () => {
    // 框外布角，原层数 3、普通上限 2，且所有相邻缝都被压向该片 => 必无解
    const input = makeInput(2, 2, {
      bases: [3, 1, 1, 1],
      fixed: { 0: 'a', 2: 'a' }, // 两条缝都倒向片 0
      limit: 2,
    });
    const res = solve(input);
    expect(res.feasible).toBe(false);
    expect(res.seams).toHaveLength(0);
    expect(res.corners).toHaveLength(0);
    expect(res.reason).toBeTruthy();
    expect(bruteForce(input)).toHaveLength(0);
  });

  it('原层数即超框外上限时无解', () => {
    const input = makeInput(1, 2, { bases: [5, 1], limit: 3 });
    const res = solve(input);
    expect(res.feasible).toBe(false);
    expect(res.reason).toContain('原层数');
  });

  it('1×1 无缝份：无需放宽即可行', () => {
    const input = makeInput(1, 1, { bases: [2], limit: 2 });
    const res = solve(input);
    expect(res.feasible).toBe(true);
    expect(res.maxOutsideCorner).toBe(2);
  });

  it('4×4 最大规模：结果与框内外上限全部自洽', () => {
    const input = makeInput(4, 4, {
      bases: new Array(16).fill(2).map((_, i) => 2 + (i % 2)),
      limit: 4,
      frame: { r0: 1, c0: 1, r1: 2, c1: 2 },
    });
    const res = solve(input);
    expect(res.feasible).toBe(true);
    expectSelfConsistent(input, res.minInnerLimit);
    expect(res.seams).toHaveLength(24);
    // 最小性：M-1 不可行，M 可行
    if ((res.minInnerLimit as number) > 0) {
      expect(solveAtInnerLimit(input, (res.minInnerLimit as number) - 1)).toBe(false);
    }
    expect(solveAtInnerLimit(input, res.minInnerLimit as number)).toBe(true);
  });

  it('调整行列后旧数据保留、框选被裁剪', () => {
    let state = createInitialState(3, 3);
    state.baseLayers[0] = 4;
    state.frame = { r0: 0, c0: 0, r1: 2, c1: 2 };
    state = resizeState(state, 2, 4);
    expect(state.rows).toBe(2);
    expect(state.cols).toBe(4);
    expect(state.baseLayers[0]).toBe(4);
    expect(state.frame).toEqual({ r0: 0, c0: 0, r1: 1, c1: 2 });
    const res = solve(toSolverInput(state));
    expect(res.feasible).toBe(true);
  });
});

/** 按给定朝向计算全部布角层数（顺序与 solver 的 corners 一致）。 */
function solveWithFixedDirs(input: SolverInput, dirs: Array<'a' | 'b'>): number[] {
  const { baseLayers, seams } = input;
  const out: number[] = [];
  for (const def of enumerateCorners(input)) {
    let v = baseLayers[def.cell];
    def.seamIdx.forEach((idx, k) => {
      const bit = dirs[idx] === 'a';
      if (bit === def.towards[k]) v += seams[idx].allowance;
    });
    out.push(v);
  }
  return out;
}
