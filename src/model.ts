import type { SeamInput, FrameRect, SolverInput } from './solver';

export interface AppState {
  rows: number;
  cols: number;
  baseLayers: number[]; // 各布片原层数
  seamAllowances: Record<number, number>; // seamId -> 缝份层数
  seamFixed: Record<number, 'a' | 'b' | null>; // seamId -> 已压线朝向
  normalLimit: number; // 普通压脚层数上限
  frame: FrameRect | null;
}

export const MAX_DIM = 16;
export const MIN_DIM = 1;
export const DEFAULT_BASE = 2;
export const DEFAULT_ALLOWANCE = 1;
export const DEFAULT_LIMIT = 3;

export function cellIndex(rows: number, cols: number, r: number, c: number): number {
  void rows;
  return r * cols + c;
}

/**
 * 生成网格的全部内部缝份。
 * 水平缝（上下相邻）：a = 上方布片，b = 下方布片，id = H(r,c)
 * 竖直缝（左右相邻）：a = 左方布片，b = 右方布片，id = V(r,c)
 * id 规则：水平缝 base 0..；竖直缝接在后面，保证随行列变化仍稳定可辨识。
 */
export function buildSeams(rows: number, cols: number): SeamInput[] {
  const hCount = (rows - 1) * cols;
  const seams: SeamInput[] = [];
  // 水平缝：位于第 r 与 r+1 行之间，r = 0..rows-2
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols; c++) {
      const id = r * cols + c;
      seams.push({
        id,
        a: cellIndex(rows, cols, r, c),
        b: cellIndex(rows, cols, r + 1, c),
        allowance: DEFAULT_ALLOWANCE,
        fixedDir: null,
      });
    }
  }
  // 竖直缝：位于第 c 与 c+1 列之间
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const id = hCount + r * (cols - 1) + c;
      seams.push({
        id,
        a: cellIndex(rows, cols, r, c),
        b: cellIndex(rows, cols, r, c + 1),
        allowance: DEFAULT_ALLOWANCE,
        fixedDir: null,
      });
    }
  }
  return seams;
}

export function isHorizontalSeam(id: number, rows: number, cols: number): boolean {
  return id < (rows - 1) * cols;
}

/** 缝份在棋盘坐标中的几何位置（百分比，相对棋盘）。 */
export function seamGeometry(
  id: number,
  rows: number,
  cols: number,
): { horizontal: boolean; row: number; col: number } {
  const hCount = (rows - 1) * cols;
  if (id < hCount) {
    const r = Math.floor(id / cols);
    const c = id % cols;
    return { horizontal: true, row: r + 1, col: c }; // 边界线位于第 r+1 行网格线
  }
  const local = id - hCount;
  const vCols = cols - 1;
  const r = Math.floor(local / vCols);
  const c = local % vCols;
  return { horizontal: false, row: r, col: c + 1 };
}

export function createInitialState(rows = 2, cols = 2): AppState {
  const seams = buildSeams(rows, cols);
  const allowances: Record<number, number> = {};
  const fixed: Record<number, 'a' | 'b' | null> = {};
  for (const s of seams) {
    allowances[s.id] = s.allowance;
    fixed[s.id] = null;
  }
  return {
    rows,
    cols,
    baseLayers: new Array(rows * cols).fill(DEFAULT_BASE),
    seamAllowances: allowances,
    seamFixed: fixed,
    normalLimit: DEFAULT_LIMIT,
    frame: null,
  };
}

/** 调整行列数：保留仍存在的布片/缝份数据，新增项给默认值。框选裁剪到新范围。 */
export function resizeState(state: AppState, rows: number, cols: number): AppState {
  const newSeams = buildSeams(rows, cols);
  const allowances: Record<number, number> = {};
  const fixed: Record<number, 'a' | 'b' | null> = {};
  for (const s of newSeams) {
    allowances[s.id] = state.seamAllowances[s.id] ?? DEFAULT_ALLOWANCE;
    fixed[s.id] = state.seamFixed[s.id] ?? null;
  }
  const baseLayers: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const oldIdx = r < state.rows && c < state.cols ? r * state.cols + c : -1;
      baseLayers.push(oldIdx >= 0 ? state.baseLayers[oldIdx] : DEFAULT_BASE);
    }
  }
  let frame = state.frame;
  if (frame) {
    const r0 = Math.min(frame.r0, rows - 1);
    const c0 = Math.min(frame.c0, cols - 1);
    const r1 = Math.min(frame.r1, rows - 1);
    const c1 = Math.min(frame.c1, cols - 1);
    frame = r0 <= r1 && c0 <= c1 ? { r0, c0, r1, c1 } : null;
  }
  return {
    rows,
    cols,
    baseLayers,
    seamAllowances: allowances,
    seamFixed: fixed,
    normalLimit: state.normalLimit,
    frame,
  };
}

export function toSolverInput(state: AppState): SolverInput {
  const seams: SeamInput[] = buildSeams(state.rows, state.cols).map((s) => ({
    ...s,
    allowance: state.seamAllowances[s.id] ?? DEFAULT_ALLOWANCE,
    fixedDir: state.seamFixed[s.id] ?? null,
  }));
  return {
    rows: state.rows,
    cols: state.cols,
    baseLayers: state.baseLayers.slice(),
    seams,
    normalLimit: state.normalLimit,
    frame: state.frame,
  };
}

export function normalizeInt(raw: string, fallback: number): number {
  const n = Number.parseInt(raw, 10);
  if (Number.isNaN(n) || n < 0) return fallback;
  return n;
}
