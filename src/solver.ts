// 缝份熨向试算核心
// 建模：每条内部缝份是一个布尔变量（true = 倒向 a 片，false = 倒向 b 片）。
// 已压线登记的缝份用单位子句锁死。每个布角的层数约束至多含两个变量，
// 枚举违禁取值后归约为 2-SAT，用 Kosaraju 强连通分量判定并给出一套可行熨向。

export interface SeamInput {
  id: number;
  a: number; // 缝份两侧的布片编号
  b: number;
  allowance: number; // 该缝份的层数（非负整数）
  fixedDir: 'a' | 'b' | null; // 已压线登记的朝向，登记后不可翻熨
}

export interface FrameRect {
  r0: number;
  c0: number;
  r1: number; // 含端点
  c1: number; // 含端点
}

export interface SolverInput {
  rows: number;
  cols: number;
  baseLayers: number[]; // 长度 rows*cols，各布片原层数
  seams: SeamInput[];
  normalLimit: number; // 普通压脚层数上限（框外布角适用）
  frame: FrameRect | null; // 放宽框（按布片矩形选）
}

export interface CornerResult {
  cell: number;
  corner: 0 | 1 | 2 | 3; // 0 左上 1 右上 2 左下 3 右下
  value: number; // 该布角最终层数
  inFrame: boolean;
  capacity: number; // 本次采用的上限
  ok: boolean;
}

export interface SeamResult {
  id: number;
  a: number;
  b: number;
  dir: 'a' | 'b'; // 全图熨向
  fixed: boolean;
}

/** 增量更新走的路径，决定本次实际做了几次全图可行性判定。 */
export type RecomputePath =
  | 'full-solve' // 完整重算（含二分），无快速通道
  | 'fast-same-dir' // 顺向补记：零判定，直接沿用
  | 'one-check-feasible' // 反向补记：一次判定，原上限仍可行
  | 'one-check-infeasible'; // 反向补记：一次判定后原上限不可行，回退完整重算

export interface SolveOutcome {
  result: SolverResult;
  assignment: boolean[] | null; // 可行时的变量取值（与 input.seams 同序），供下次增量沿用
  checks: number; // 本次更新实际执行的全图可行性判定次数
  path: RecomputePath;
}

export interface SolverResult {
  feasible: boolean;
  minInnerLimit: number | null; // 框内最小层数上限；无框或空框时为 null
  normalLimit: number;
  maxFrameCorner: number | null; // 该套熨向下框内布角的最大层数
  maxOutsideCorner: number | null; // 框外布角最大层数
  seams: SeamResult[];
  corners: CornerResult[];
  reason: string | null; // 无解原因
}

// ---------- 几何与布角构造 ----------

const CORNER_DELTAS: ReadonlyArray<readonly [number, number]> = [
  [-1, -1], // 0 左上
  [-1, 1], // 1 右上
  [1, -1], // 2 左下
  [1, 1], // 3 右下
];

interface CornerTerm {
  seamId: number;
  litIfTowards: boolean; // true 表示变量取 true（倒向 a）时该缝份压在本布角
  weight: number;
}

function cellId(cols: number, r: number, c: number): number {
  return r * cols + c;
}

/** 构造每个布片四个角的常值层数与缝份项。 */
function buildCorners(input: SolverInput): {
  constant: number;
  terms: CornerTerm[];
  inFrame: boolean;
  cell: number;
  corner: 0 | 1 | 2 | 3;
}[] {
  const { rows, cols, baseLayers, seams, frame } = input;

  const cellInFrame = (r: number, c: number): boolean => {
    if (!frame) return false;
    return r >= frame.r0 && r <= frame.r1 && c >= frame.c0 && c <= frame.c1;
  };

  const out: ReturnType<typeof buildCorners> = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cell = cellId(cols, r, c);
      for (let k = 0; k < 4; k++) {
        const corner = k as 0 | 1 | 2 | 3;
        const [dr, dc] = CORNER_DELTAS[k];
        const nr = r + dr;
        const nc = c + dc;
        const terms: CornerTerm[] = [];
        // 水平缝（上/下）与竖直缝（左/右）各自独立判定，
        // 不能因对角格越界而漏掉贴边但仍然存在的那条缝。
        if (nr >= 0 && nr < rows) {
          const other = cellId(cols, nr, c);
          const seam = seams.find(
            (s) =>
              (s.a === cell && s.b === other) || (s.a === other && s.b === cell),
          );
          if (seam) {
            const towards = seam.a === cell; // 变量 true=倒向 a
            terms.push({ seamId: seam.id, litIfTowards: towards, weight: seam.allowance });
          }
        }
        if (nc >= 0 && nc < cols) {
          const other = cellId(cols, r, nc);
          const seam = seams.find(
            (s) =>
              (s.a === cell && s.b === other) || (s.a === other && s.b === cell),
          );
          if (seam) {
            const towards = seam.a === cell;
            terms.push({ seamId: seam.id, litIfTowards: towards, weight: seam.allowance });
          }
        }
        out.push({
          constant: baseLayers[cell],
          terms,
          inFrame: cellInFrame(r, c),
          cell,
          corner,
        });
      }
    }
  }
  return out;
}

// ---------- 2-SAT（Kosaraju，迭代实现） ----------

class TwoSat {
  readonly n: number;
  private adj: number[][] = [];
  private radj: number[][] = [];

  constructor(n: number) {
    this.n = n;
    for (let i = 0; i < 2 * n; i++) {
      this.adj.push([]);
      this.radj.push([]);
    }
  }

  // 变量 varIndex 取 val 时的文字节点
  private node(varIndex: number, val: boolean): number {
    return 2 * varIndex + (val ? 1 : 0);
  }

  private neg(nodeIdx: number): number {
    return nodeIdx ^ 1;
  }

  /** 加入子句：x==xv 或 y==yv。 */
  addClause(x: number, xv: boolean, y: number, yv: boolean): void {
    const u = this.node(x, xv);
    const v = this.node(y, yv);
    this.adj[this.neg(u)].push(v); // 非u => v
    this.adj[this.neg(v)].push(u); // 非v => u
    this.radj[v].push(this.neg(u));
    this.radj[u].push(this.neg(v));
  }

  /** 单位子句：x 必须取 xv。 */
  addUnit(x: number, xv: boolean): void {
    const u = this.node(x, xv);
    this.adj[this.neg(u)].push(u);
    this.radj[u].push(this.neg(u));
  }

  /** 返回 null 表示不可满足，否则返回每个变量的取值。 */
  solve(): boolean[] | null {
    const total = 2 * this.n;

    // 第一次 DFS：原图，求完成序
    const visited = new Array<boolean>(total).fill(false);
    const order: number[] = [];
    for (let start = 0; start < total; start++) {
      if (visited[start]) continue;
      const stack: Array<[number, number]> = [[start, 0]];
      visited[start] = true;
      while (stack.length > 0) {
        const top = stack[stack.length - 1];
        const u = top[0];
        if (top[1] < this.adj[u].length) {
          const v = this.adj[u][top[1]++];
          if (!visited[v]) {
            visited[v] = true;
            stack.push([v, 0]);
          }
        } else {
          order.push(u);
          stack.pop();
        }
      }
    }

    // 第二次 DFS：反图，按完成序逆序，标 SCC
    const comp = new Array<number>(total).fill(-1);
    let compCount = 0;
    for (let i = total - 1; i >= 0; i--) {
      const start = order[i];
      if (comp[start] !== -1) continue;
      const stack = [start];
      comp[start] = compCount;
      while (stack.length > 0) {
        const u = stack.pop() as number;
        for (const v of this.radj[u]) {
          if (comp[v] === -1) {
            comp[v] = compCount;
            stack.push(v);
          }
        }
      }
      compCount++;
    }

    const assignment = new Array<boolean>(this.n).fill(false);
    for (let i = 0; i < this.n; i++) {
      if (comp[this.node(i, false)] === comp[this.node(i, true)]) {
        return null;
      }
      // Kosaraju：反图 DFS 按原图完成序逆序出 SCC，comp 编号沿蕴含 DAG 从源到汇递增。
      // 取 comp 编号较大（更靠近汇）的文字为真。
      assignment[i] = comp[this.node(i, true)] > comp[this.node(i, false)];
    }
    return assignment;
  }
}

// ---------- 约束生成与可行性判定 ----------

interface BuiltConstraint {
  constant: number;
  terms: CornerTerm[];
  inFrame: boolean;
  cell: number;
  corner: 0 | 1 | 2 | 3;
}

/**
 * 对给定的框内上限 innerLimit 建立 2-SAT 并求解。
 * 框外布角一律使用 normalLimit。
 * 注意：每次调用即代表一次"全图可行性判定"。
 */
function solveWithLimit(
  input: SolverInput,
  corners: BuiltConstraint[],
  innerLimit: number,
): boolean[] | null {
  const varIndex = new Map<number, number>();
  input.seams.forEach((s, i) => varIndex.set(s.id, i));
  const sat = new TwoSat(input.seams.length);

  // 已压线缝份：锁死朝向
  input.seams.forEach((s) => {
    if (s.fixedDir) {
      sat.addUnit(varIndex.get(s.id)!, s.fixedDir === 'a');
    }
  });

  for (const corner of corners) {
    const capacity = corner.inFrame ? innerLimit : input.normalLimit;
    const headroom = capacity - corner.constant;
    if (headroom < 0) return null; // 原层数本身已超上限
    addCornerClauses(sat, corner.terms, headroom, varIndex);
  }
  return sat.solve();
}

/** 把 Σ(weight_i · [lit_i]) ≤ headroom 枚举违禁组合，归约为 2-SAT 子句。 */
function addCornerClauses(
  sat: TwoSat,
  terms: CornerTerm[],
  headroom: number,
  varIndex: Map<number, number>,
): void {
  if (terms.length === 0) return;
  if (terms.length === 1) {
    const t = terms[0];
    if (t.weight > headroom) {
      // 该文字不得为真 => 单位子句要求其为假
      sat.addUnit(varIndex.get(t.seamId)!, !t.litIfTowards);
    }
    return;
  }
  if (terms.length === 2) {
    const [t1, t2] = terms;
    const x = varIndex.get(t1.seamId)!;
    const y = varIndex.get(t2.seamId)!;
    // a1/a2 表示"该项是否生效"（缝份是否压在本布角）。
    // 项生效当且仅当变量取值等于该缝份的 litIfTowards 极性。
    for (const a1 of [false, true]) {
      for (const a2 of [false, true]) {
        const w1 = a1 ? t1.weight : 0;
        const w2 = a2 ? t2.weight : 0;
        if (w1 + w2 > headroom) {
          // 违禁生效组合 (a1,a2)：禁止 x 取使 t1 生效的值，且 y 取使 t2 生效的值
          const xv = a1 === t1.litIfTowards;
          const yv = a2 === t2.litIfTowards;
          // 等价子句：(x != xv) 或 (y != yv)
          sat.addClause(x, !xv, y, !yv);
        }
      }
    }
    return;
  }
  // 布角至多关联两条缝，理论上不会到达这里
  throw new Error('单个布角关联缝份超过两条，模型异常');
}

// ---------- 完整重算（含二分最小上限） ----------

/**
 * 按实况完整求解：先在理论最大上限处判整体可行性，可行后二分框内最小上限。
 * checks 记录内部全部全图可行性判定次数。
 */
function runFullSolve(input: SolverInput): SolveOutcome {
  const corners = buildCorners(input);
  const hasFrame =
    input.frame !== null &&
    input.frame.r0 <= input.frame.r1 &&
    input.frame.c0 <= input.frame.c1;

  // 理论最大层数：原层数 + 全部相邻缝份（用于确定二分上界）
  let upper = input.normalLimit;
  for (const c of corners) {
    const sum = c.constant + c.terms.reduce((acc, t) => acc + t.weight, 0);
    upper = Math.max(upper, sum);
  }

  let checks = 0;

  // 先在最大上限处判整体可行性（同时验证框外普通上限是否守得住）
  checks++;
  const witness = solveWithLimit(input, corners, upper);
  if (witness === null) {
    return {
      result: {
        feasible: false,
        minInnerLimit: null,
        normalLimit: input.normalLimit,
        maxFrameCorner: null,
        maxOutsideCorner: null,
        seams: [],
        corners: [],
        reason: buildInfeasibleReason(input, corners),
      },
      assignment: null,
      checks,
      path: 'full-solve',
    };
  }

  if (!hasFrame) {
    return {
      result: finalize(input, corners, witness, null),
      assignment: witness,
      checks,
      path: 'full-solve',
    };
  }

  // 框内下限：框内布角原层数最大值（不含任何缝份时仍须满足）
  let lower = 0;
  for (const c of corners) {
    if (c.inFrame) lower = Math.max(lower, c.constant);
  }

  // 二分最小框内上限
  let lo = lower;
  let hi = upper;
  let bestAssignment = witness;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    checks++;
    const r = solveWithLimit(input, corners, mid);
    if (r === null) {
      lo = mid + 1;
    } else {
      hi = mid;
      bestAssignment = r;
    }
  }
  return {
    result: finalize(input, corners, bestAssignment, lo),
    assignment: bestAssignment,
    checks,
    path: 'full-solve',
  };
}

function buildInfeasibleReason(
  input: SolverInput,
  corners: BuiltConstraint[],
): string {
  // 找一个在任何情况下都超框外上限的布角（原层数即超），给出可操作提示
  for (const c of corners) {
    if (!c.inFrame && c.constant > input.normalLimit) {
      return `布片 ${c.cell + 1} 的原层数 ${c.constant} 已超过普通压脚上限 ${input.normalLimit}，且该布角在放宽框外，无法通过熨向调整解决。`;
    }
  }
  const fixedCount = input.seams.filter((s) => s.fixedDir !== null).length;
  return fixedCount > 0
    ? `已登记压线的 ${fixedCount} 条缝份朝向互相冲突（或与普通压脚上限冲突），这些缝不能翻熨，故无解。可调整框选范围或上限后再算。`
    : '在普通压脚上限下不存在可行熨向；请扩大放宽框或提高普通压脚上限。';
}

function finalize(
  input: SolverInput,
  corners: BuiltConstraint[],
  assignment: boolean[],
  minInnerLimit: number | null,
): SolverResult {
  const varIndex = new Map<number, number>();
  input.seams.forEach((s, i) => varIndex.set(s.id, i));

  const cornerResults: CornerResult[] = corners.map((c) => {
    let value = c.constant;
    for (const t of c.terms) {
      const v = assignment[varIndex.get(t.seamId)!];
      if (v === t.litIfTowards) value += t.weight;
    }
    const capacity = c.inFrame ? (minInnerLimit ?? input.normalLimit) : input.normalLimit;
    return {
      cell: c.cell,
      corner: c.corner,
      value,
      inFrame: c.inFrame,
      capacity,
      ok: value <= capacity,
    };
  });

  const seamResults: SeamResult[] = input.seams.map((s) => {
    const v = assignment[varIndex.get(s.id)!];
    return {
      id: s.id,
      a: s.a,
      b: s.b,
      dir: v ? 'a' : 'b',
      fixed: s.fixedDir !== null,
    };
  });

  const frameVals = cornerResults.filter((c) => c.inFrame).map((c) => c.value);
  const outsideVals = cornerResults.filter((c) => !c.inFrame).map((c) => c.value);

  return {
    feasible: true,
    minInnerLimit,
    normalLimit: input.normalLimit,
    maxFrameCorner: frameVals.length ? Math.max(...frameVals) : null,
    maxOutsideCorner: outsideVals.length ? Math.max(...outsideVals) : null,
    seams: seamResults,
    corners: cornerResults,
    reason: null,
  };
}

// ---------- 增量重算：师傅逐条补记压线时尽量沿用已算出的压脚上限 ----------

export interface SeamFixedChange {
  kind: 'seam-fixed';
  seamId: number;
  prevFixed: 'a' | 'b' | null; // 变化前该缝的登记
  nextFixed: 'a' | 'b' | null; // 变化后该缝的登记
}

export type RecomputeChange = SeamFixedChange;

/**
 * 按变化类型增量求解。
 *
 * 仅在「已框选、当前有解、且本次是给一条未登记缝补记压线」时启用快速通道：
 * - 补记方向与当前箭头一致：该排法本就满足新单位子句，直接沿用最小框内上限、
 *   熨向与角标，零次全图可行性判定；
 * - 补记方向相反：最多做一次全图可行性判定（沿用原框内/框外上限），
 *   可行则给出符合新登记的排法，不可行则回退完整重算按实况求最小上限；
 * - 更正登记、撤销登记，或其他实况变化：完整重算。
 *
 * @param input       变化后的完整实况
 * @param change      本次变化描述
 * @param prev        上一次可行解的取值（null 表示此前无可行解）
 */
export function solveWithChange(
  input: SolverInput,
  change: RecomputeChange,
  prev: { assignment: boolean[]; minInnerLimit: number | null } | null,
): SolveOutcome {
  const isNewRegistration =
    change.kind === 'seam-fixed' &&
    change.prevFixed === null &&
    change.nextFixed !== null;

  const hasFrame =
    input.frame !== null &&
    input.frame.r0 <= input.frame.r1 &&
    input.frame.c0 <= input.frame.c1;

  if (!isNewRegistration || !hasFrame || !prev || prev.assignment.length !== input.seams.length) {
    return runFullSolve(input);
  }

  const seamIndex = input.seams.findIndex((s) => s.id === change.seamId);
  if (seamIndex < 0) return runFullSolve(input);
  const wanted = change.nextFixed === 'a'; // 新登记要求的变量取值
  const current = prev.assignment[seamIndex];

  // 顺向补记：当前箭头本就指向登记方向，原排法自动满足新增的单位子句。
  // 约束集合只增不减，原排法可行 => 沿用最小上限、熨向与角标，无需任何判定。
  if (current === wanted) {
    const corners = buildCorners(input);
    return {
      result: finalize(input, corners, prev.assignment, prev.minInnerLimit),
      assignment: prev.assignment.slice(),
      checks: 0,
      path: 'fast-same-dir',
    };
  }

  // 反向补记：沿用原上限，最多做一次全图可行性判定。
  const corners = buildCorners(input);
  const innerLimit = prev.minInnerLimit ?? input.normalLimit;
  const witness = solveWithLimit(input, corners, innerLimit);
  if (witness !== null) {
    // 单位子句保证该缝一定取新登记方向；原上限仍可行，沿用上限与角标口径。
    return {
      result: finalize(input, corners, witness, prev.minInnerLimit),
      assignment: witness,
      checks: 1,
      path: 'one-check-feasible',
    };
  }

  // 原上限已不可行：按实况完整重算，求新的最小上限与合法熨向（无解则撤下排法）。
  const fallback = runFullSolve(input);
  return {
    ...fallback,
    checks: 1 + fallback.checks,
    path: 'one-check-infeasible',
  };
}

// ---------- 对外入口 ----------

/** 仅供测试：在指定框内上限下判定可行性（框外仍用普通上限）。 */
export function solveAtInnerLimit(input: SolverInput, innerLimit: number): boolean {
  const corners = buildCorners(input);
  return solveWithLimit(input, corners, innerLimit) !== null;
}

/** 无增量信息时的完整求解入口（行为与逐次全图重算一致）。 */
export function solve(input: SolverInput): SolverResult {
  return runFullSolve(input).result;
}

/** 完整重算入口：返回取值、判定次数与路径，供页面在无增量信息时使用。 */
export function solveFull(input: SolverInput): SolveOutcome {
  return runFullSolve(input);
}
