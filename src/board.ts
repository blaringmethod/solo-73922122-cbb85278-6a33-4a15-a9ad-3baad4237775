import type { SolverResult, CornerResult } from './solver';
import { buildSeams, seamGeometry, type AppState } from './model';

export interface BoardCallbacks {
  onFrameDrag: (r0: number, c0: number, r1: number, c1: number) => void;
  onSeamClick: (seamId: number) => void;
}

const CELL_LG = 128; // 每格像素（小棋盘）
const CELL_SM = 48; // 每格像素（16×16 极限规模）
const PAD_LG = 26; // 角标留白（小棋盘）
const PAD_SM = 14; // 角标留白（大棋盘）
const MAX_BOARD_PX = 820; // 棋盘内容区目标最大边长，超出即整体缩小并由滚动条承接

/** 按行列数自适应格距与留白，保证 16×16 仍可操作。 */
function boardMetrics(rows: number, cols: number): { cell: number; pad: number } {
  const dim = Math.max(rows, cols);
  if (dim <= 4) return { cell: CELL_LG, pad: PAD_LG };
  const cell = Math.max(
    CELL_SM,
    Math.min(CELL_LG, Math.floor(MAX_BOARD_PX / dim)),
  );
  const pad = Math.max(PAD_SM, Math.round(PAD_LG * (cell / CELL_LG)));
  return { cell, pad };
}

export function renderBoard(
  mount: HTMLElement,
  state: AppState,
  result: SolverResult,
  callbacks: BoardCallbacks,
): void {
  const { rows, cols } = state;
  const { cell: CELL, pad: PAD } = boardMetrics(rows, cols);
  const width = cols * CELL + PAD * 2;
  const height = rows * CELL + PAD * 2;

  mount.innerHTML = '';
  const board = document.createElement('div');
  board.className = 'board';
  board.style.width = `${width}px`;
  board.style.height = `${height}px`;
  // 角标与文字随格距等比缩小（4×4 及以下保持原始尺寸）
  const scale = CELL / CELL_LG;
  board.style.setProperty('--badge-size', `${Math.round(24 * scale)}px`);
  board.style.setProperty('--badge-half', `${Math.round(12 * scale)}px`);
  board.style.setProperty('--cell-font', `${Math.max(9, Math.round(15 * scale))}px`);

  // ---- 布片单元格 ----
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const inFrame =
        state.frame !== null &&
        r >= state.frame.r0 &&
        r <= state.frame.r1 &&
        c >= state.frame.c0 &&
        c <= state.frame.c1;
      const cell = document.createElement('div');
      cell.className = `cell ${inFrame ? 'in-frame' : ''}`;
      cell.style.left = `${PAD + c * CELL}px`;
      cell.style.top = `${PAD + r * CELL}px`;
      cell.style.width = `${CELL}px`;
      cell.style.height = `${CELL}px`;
      cell.dataset.row = String(r);
      cell.dataset.col = String(c);
      cell.innerHTML = `<span class="cell-label">片 ${idx + 1}</span>
        <span class="cell-base">原 ${state.baseLayers[idx]} 层</span>`;
      board.appendChild(cell);
    }
  }

  // ---- 框选高亮层 ----
  if (state.frame) {
    const f = state.frame;
    const overlay = document.createElement('div');
    overlay.className = 'frame-overlay';
    overlay.style.left = `${PAD + f.c0 * CELL}px`;
    overlay.style.top = `${PAD + f.r0 * CELL}px`;
    overlay.style.width = `${(f.c1 - f.c0 + 1) * CELL}px`;
    overlay.style.height = `${(f.r1 - f.r0 + 1) * CELL}px`;
    board.appendChild(overlay);
  }

  // ---- 布角层数角标 ----
  if (result.feasible) {
    const byCell = new Map<number, CornerResult[]>();
    for (const corner of result.corners) {
      const list = byCell.get(corner.cell) ?? [];
      list.push(corner);
      byCell.set(corner.cell, list);
    }
    for (const [cellIdx, list] of byCell) {
      const r = Math.floor(cellIdx / cols);
      const c = cellIdx % cols;
      for (const corner of list) {
        const badge = document.createElement('span');
        badge.className = `corner-badge corner-${corner.corner} ${
          corner.ok ? 'ok' : 'bad'
        } ${corner.inFrame ? 'in-frame' : ''}`;
        const bx = PAD + c * CELL;
        const by = PAD + r * CELL;
        // 锚点为布角顶点，再减去当前角标半宽，保证任意缩放下都居中于布角
        const pos: Record<number, { left: number; top: number }> = {
          0: { left: bx, top: by },
          1: { left: bx + CELL, top: by },
          2: { left: bx, top: by + CELL },
          3: { left: bx + CELL, top: by + CELL },
        };
        badge.style.left = `calc(${pos[corner.corner].left}px - var(--badge-half))`;
        badge.style.top = `calc(${pos[corner.corner].top}px - var(--badge-half))`;
        badge.textContent = String(corner.value);
        badge.title = `${corner.inFrame ? '框内' : '框外'}布角：${corner.value} 层 / 上限 ${corner.capacity}`;
        board.appendChild(badge);
      }
    }
  }

  // ---- 缝份线（SVG）与箭头 ----
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.classList.add('seam-svg');

  const defs = document.createElementNS(svgNS, 'defs');
  defs.innerHTML = `<marker id="arrow" markerWidth="8" markerHeight="8" refX="6" refY="3"
      orient="auto" markerUnits="strokeWidth">
      <path d="M0,0 L6,3 L0,6 Z" fill="currentColor"></path>
    </marker>`;
  svg.appendChild(defs);

  const seamList = buildSeams(state.rows, state.cols);
  const dirById = new Map<number, 'a' | 'b'>();
  if (result.feasible) {
    for (const s of result.seams) dirById.set(s.id, s.dir);
  }

  for (const seam of seamList) {
    const geo = seamGeometry(seam.id, rows, cols);
    const x = PAD + geo.col * CELL;
    const y = PAD + geo.row * CELL;
    const x1 = geo.horizontal ? x : x;
    const y1 = geo.horizontal ? y : y;
    const x2 = geo.horizontal ? x + CELL : x;
    const y2 = geo.horizontal ? y : y + CELL;

    const line = document.createElementNS(svgNS, 'line');
    line.setAttribute('x1', String(x1));
    line.setAttribute('y1', String(y1));
    line.setAttribute('x2', String(x2));
    line.setAttribute('y2', String(y2));
    const fixed = (state.seamFixed[seam.id] ?? null) !== null;
    line.classList.add('seam-line');
    if (fixed) line.classList.add('fixed');
    svg.appendChild(line);

    // 熨向箭头：缝份倒向哪片，箭头就指向那片一侧
    const dir = dirById.get(seam.id);
    if (dir) {
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2;
      const offset = CELL * 0.22;      let ax = cx;
      let ay = cy;
      if (geo.horizontal) {
        const towardsA = dir === 'a'; // a 在上
        ay = cy + (towardsA ? -offset : offset);
      } else {
        const towardsA = dir === 'a'; // a 在左
        ax = cx + (towardsA ? -offset : offset);
      }
      const arrow = document.createElementNS(svgNS, 'line');
      arrow.setAttribute('x1', String(cx));
      arrow.setAttribute('y1', String(cy));
      arrow.setAttribute('x2', String(ax));
      arrow.setAttribute('y2', String(ay));
      arrow.classList.add('seam-arrow');
      arrow.setAttribute('marker-end', 'url(#arrow)');
      svg.appendChild(arrow);
    }

    // 点击热区
    const hit = document.createElementNS(svgNS, 'line');
    hit.setAttribute('x1', String(x1));
    hit.setAttribute('y1', String(y1));
    hit.setAttribute('x2', String(x2));
    hit.setAttribute('y2', String(y2));
    hit.classList.add('seam-hit');
    hit.addEventListener('click', () => callbacks.onSeamClick(seam.id));
    svg.appendChild(hit);
  }
  board.appendChild(svg);

  // ---- 拖动框选 ----
  let dragStart: { r: number; c: number } | null = null;

  board.addEventListener('pointerdown', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('.seam-hit')) return; // 缝份点击优先
    const cellEl = target.closest('.cell') as HTMLElement | null;
    if (!cellEl) return;
    dragStart = {
      r: Number(cellEl.dataset.row),
      c: Number(cellEl.dataset.col),
    };
    if (typeof board.setPointerCapture === 'function') {
      board.setPointerCapture(e.pointerId);
    }
    e.preventDefault();
  });

  board.addEventListener('pointermove', (e) => {
    if (!dragStart) return;
    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const cellEl = el?.closest('.cell') as HTMLElement | null;
    if (!cellEl) return;
    const r = Number(cellEl.dataset.row);
    const c = Number(cellEl.dataset.col);
    const r0 = Math.min(dragStart.r, r);
    const r1 = Math.max(dragStart.r, r);
    const c0 = Math.min(dragStart.c, c);
    const c1 = Math.max(dragStart.c, c);
    if (
      !state.frame ||
      state.frame.r0 !== r0 ||
      state.frame.r1 !== r1 ||
      state.frame.c0 !== c0 ||
      state.frame.c1 !== c1
    ) {
      callbacks.onFrameDrag(r0, c0, r1, c1);
    }
  });

  board.addEventListener('pointerup', () => {
    dragStart = null;
  });

  mount.appendChild(board);
}
