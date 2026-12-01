import './style.css';
import {
  solveFull,
  solveWithChange,
  type SolverResult,
  type SolveOutcome,
  type RecomputePath,
} from './solver';
import {
  MAX_DIM,
  MIN_DIM,
  DEFAULT_LIMIT,
  createInitialState,
  resizeState,
  toSolverInput,
  buildSeams,
  normalizeInt,
  type AppState,
} from './model';
import { renderBoard } from './board';

const root = document.querySelector<HTMLDivElement>('#app')!;

root.innerHTML = `
  <header class="page-header">
    <h1>厚料压脚换用试算</h1>
    <p class="subtitle">在拼布图上框选一块矩形区域，计算只放宽框内布角时所需的最小层数上限，并给出一份全图缝份熨向。框外仍按普通压脚上限执行。</p>
  </header>

  <section class="toolbar" aria-label="全局参数">
    <label>行数
      <input id="rows-input" type="number" min="${MIN_DIM}" max="${MAX_DIM}" />
    </label>
    <label>列数
      <input id="cols-input" type="number" min="${MIN_DIM}" max="${MAX_DIM}" />
    </label>
    <label>普通压脚层数上限
      <input id="limit-input" type="number" min="0" />
    </label>
    <button id="clear-frame-btn" type="button">清除框选</button>
    <button id="reset-btn" type="button" class="ghost">全部重置</button>
  </section>

  <main class="layout">
    <section class="board-card">
      <div class="board-hint">
        按住布片拖动可框选矩形（再拖一次即重选，最多 16×16 格）；点击缝份线可在右侧登记压线朝向与层数。
        角标为该布角最终层数，<b>绿</b>＝达标，<b>红</b>＝超上限。<br />
        逐条补记压线时尽量沿用已算出的压脚上限：框选且当前有解时，顺向（与箭头同向）补记直接沿用、不做全图判定；
        反向补记最多判定一次；原上限不可行或更正、撤销登记时才按实况完整重算。
      </div>
      <div id="board-wrap" class="board-wrap"></div>
      <div id="seam-panel" class="seam-panel" hidden>
        <div class="seam-panel-head">
          <span id="seam-panel-title"></span>
          <button id="seam-panel-close" type="button" class="ghost small">关闭</button>
        </div>
        <label>缝份层数
          <input id="seam-allowance" type="number" min="0" />
        </label>
        <fieldset class="dir-group">
          <legend>压线登记（登记后不能翻熨）</legend>
          <label><input type="radio" name="seam-fixed" value="a" /> <span id="seam-dir-a"></span></label>
          <label><input type="radio" name="seam-fixed" value="b" /> <span id="seam-dir-b"></span></label>
          <label><input type="radio" name="seam-fixed" value="" /> 未登记（可翻熨）</label>
        </fieldset>
      </div>
    </section>

    <aside class="side-card">
      <h2>试算结果</h2>
      <div id="result-panel"></div>
      <h2>布片原层数</h2>
      <div id="base-panel" class="base-panel"></div>
    </aside>
  </main>

  <footer class="page-footer">
    规则：缝份倒向哪片，就在接缝两端给那片的两个布角各加该缝份的层数；已压线缝份朝向锁定。
  </footer>
`;

let state: AppState = createInitialState(2, 2);
let result: SolverResult = solveFull(toSolverInput(state)).result;
let selectedSeamId: number | null = null;
// 上一次可行解的变量取值与框内最小上限，供逐条补记压线时增量沿用
let lastAssignment: boolean[] | null = null;
let lastMinInnerLimit: number | null = null;
// 本次更新实际执行的全图可行性判定次数与所走路径
let lastChecks = 0;
let lastPath: RecomputePath = 'full-solve';

const rowsInput = document.querySelector<HTMLInputElement>('#rows-input')!;
const colsInput = document.querySelector<HTMLInputElement>('#cols-input')!;
const limitInput = document.querySelector<HTMLInputElement>('#limit-input')!;
const boardWrap = document.querySelector<HTMLDivElement>('#board-wrap')!;
const resultPanel = document.querySelector<HTMLDivElement>('#result-panel')!;
const basePanel = document.querySelector<HTMLDivElement>('#base-panel')!;
const seamPanel = document.querySelector<HTMLDivElement>('#seam-panel')!;

function applyOutcome(outcome: SolveOutcome): void {
  result = outcome.result;
  lastChecks = outcome.checks;
  lastPath = outcome.path;
  if (result.feasible && outcome.assignment) {
    lastAssignment = outcome.assignment;
    lastMinInnerLimit = result.minInnerLimit;
  } else {
    // 无解：撤下熨向与角标，旧解缓存作废；框选与登记仍保留在 state 中
    lastAssignment = null;
    lastMinInnerLimit = null;
  }
}

/** 按实况完整重算（行列、上限、原层数、缝份层数变化，以及更正/撤销登记时使用）。 */
function recompute(): void {
  applyOutcome(runFullRecompute());
}

function runFullRecompute(): SolveOutcome {
  return solveFull(toSolverInput(state));
}

/** 逐条补记压线的增量重算：尽量沿用已算出的压脚上限，减少全图可行性判定。 */
function recomputeSeamFixed(
  seamId: number,
  prevFixed: 'a' | 'b' | null,
  nextFixed: 'a' | 'b' | null,
): void {
  const prev =
    lastAssignment !== null
      ? { assignment: lastAssignment, minInnerLimit: lastMinInnerLimit }
      : null;
  const outcome = solveWithChange(
    toSolverInput(state),
    { kind: 'seam-fixed', seamId, prevFixed, nextFixed },
    prev,
  );
  applyOutcome(outcome);
}

const PATH_LABEL: Record<RecomputePath, string> = {
  'full-solve': '完整重算（按实况求最小上限与合法熨向）',
  'fast-same-dir': '顺向补记，零判定沿用原排法',
  'one-check-feasible': '反向补记，原上限一次判定可行',
  'one-check-infeasible': '反向补记原上限不可行，回退完整重算',
};

const boardCallbacks = {
  onFrameDrag: (r0: number, c0: number, r1: number, c1: number) => {
    state.frame = { r0, c0, r1, c1 };
    recompute();
    renderBoard(boardWrap, state, result, boardCallbacks);
    renderResult();
  },
  onSeamClick: (id: number) => {
    selectedSeamId = id;
    renderSeamPanel();
  },
};

function fullRender(): void {
  rowsInput.value = String(state.rows);
  colsInput.value = String(state.cols);
  limitInput.value = String(state.normalLimit);
  renderBoard(boardWrap, state, result, boardCallbacks);
  renderBasePanel();
  renderResult();
  renderSeamPanel();
}

function renderResult(): void {
  const checkLine = `<div class="kv check-line" id="check-count-line">
      <span>本次全图可行性判定</span>
      <b>${lastChecks} 次</b>
    </div>
    <div class="kv check-path"><span></span><span class="muted">${PATH_LABEL[lastPath]}</span></div>`;

  if (!result.feasible) {
    resultPanel.innerHTML = `
      <div class="result-bad">
        <b>无解</b>
        <p>${result.reason ?? '当前参数下不存在可行熨向。'}</p>
        <p class="muted">旧排法已撤下；布片数据、压线登记与框选均保留，调整后自动重算。</p>
        ${checkLine}
      </div>`;
    return;
  }

  const frameBlock =
    result.minInnerLimit === null
      ? `<div class="kv"><span>放宽框</span><b>未选择</b></div>
         <div class="kv"><span>全图最大布角层数</span><b>${result.maxOutsideCorner ?? 0}</b> ≤ 普通上限 ${result.normalLimit}</div>`
      : `<div class="kv"><span>框内最小层数上限</span><b class="big">${result.minInnerLimit}</b></div>
         <div class="kv"><span>框内实际最大布角</span><b>${result.maxFrameCorner ?? 0}</b></div>
         <div class="kv"><span>框外最大布角 / 普通上限</span><b>${result.maxOutsideCorner ?? 0}</b> / ${result.normalLimit}</div>`;

  const seamRows = result.seams
    .map((s) => {
      const dirText = s.dir === 'a' ? `片 ${s.a + 1}` : `片 ${s.b + 1}`;
      return `<tr class="${s.fixed ? 'fixed-row' : ''}">
        <td>缝 ${s.id + 1}</td>
        <td>片 ${s.a + 1} ↔ 片 ${s.b + 1}</td>
        <td>倒向 ${dirText}</td>
        <td>${s.fixed ? '🔒 已压线' : '可翻熨'}</td>
      </tr>`;
    })
    .join('');

  resultPanel.innerHTML = `
    <div class="result-ok">
      <b>可行</b>
      ${frameBlock}
      ${checkLine}
    </div>
    <div class="table-scroll">
      <table class="seam-table">
        <thead><tr><th>缝份</th><th>相邻布片</th><th>熨向</th><th>状态</th></tr></thead>
        <tbody>${seamRows}</tbody>
      </table>
    </div>`;
}

function renderBasePanel(): void {
  basePanel.innerHTML = '';
  for (let r = 0; r < state.rows; r++) {
    for (let c = 0; c < state.cols; c++) {
      const idx = r * state.cols + c;
      const wrap = document.createElement('label');
      wrap.className = 'base-input';
      wrap.innerHTML = `<span>片 ${idx + 1}</span>`;
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.value = String(state.baseLayers[idx]);
      input.addEventListener('change', () => {
        state.baseLayers[idx] = normalizeInt(input.value, state.baseLayers[idx]);
        input.value = String(state.baseLayers[idx]);
        recompute();
        renderBoard(boardWrap, state, result, boardCallbacks);
        renderResult();
      });
      wrap.appendChild(input);
      basePanel.appendChild(wrap);
    }
  }
}

function renderSeamPanel(): void {
  if (selectedSeamId === null) {
    seamPanel.hidden = true;
    return;
  }
  const seam = buildSeams(state.rows, state.cols).find((s) => s.id === selectedSeamId);
  if (!seam) {
    selectedSeamId = null;
    seamPanel.hidden = true;
    return;
  }
  seamPanel.hidden = false;
  document.querySelector<HTMLSpanElement>('#seam-panel-title')!.textContent =
    `缝 ${seam.id + 1}：片 ${seam.a + 1} ↔ 片 ${seam.b + 1}`;
  document.querySelector<HTMLSpanElement>('#seam-dir-a')!.textContent = `倒向片 ${seam.a + 1}`;
  document.querySelector<HTMLSpanElement>('#seam-dir-b')!.textContent = `倒向片 ${seam.b + 1}`;

  const allowanceInput = document.querySelector<HTMLInputElement>('#seam-allowance')!;
  allowanceInput.value = String(state.seamAllowances[seam.id] ?? 1);

  const fixed = state.seamFixed[seam.id] ?? null;
  const radios = document.querySelectorAll<HTMLInputElement>('input[name="seam-fixed"]');
  radios.forEach((radio) => {
    radio.checked = radio.value === (fixed ?? '');
  });
}

// ---- 事件绑定 ----

rowsInput.addEventListener('change', () => {
  const n = Math.max(MIN_DIM, Math.min(MAX_DIM, normalizeInt(rowsInput.value, state.rows)));
  state = resizeState(state, n, state.cols);
  selectedSeamId = null;
  recompute();
  fullRender();
});

colsInput.addEventListener('change', () => {
  const n = Math.max(MIN_DIM, Math.min(MAX_DIM, normalizeInt(colsInput.value, state.cols)));
  state = resizeState(state, state.rows, n);
  selectedSeamId = null;
  recompute();
  fullRender();
});

limitInput.addEventListener('change', () => {
  state.normalLimit = Math.max(0, normalizeInt(limitInput.value, DEFAULT_LIMIT));
  limitInput.value = String(state.normalLimit);
  recompute();
  renderBoard(boardWrap, state, result, boardCallbacks);
  renderResult();
});

document.querySelector<HTMLButtonElement>('#clear-frame-btn')!.addEventListener('click', () => {
  state.frame = null;
  recompute();
  renderBoard(boardWrap, state, result, boardCallbacks);
  renderResult();
});

document.querySelector<HTMLButtonElement>('#reset-btn')!.addEventListener('click', () => {
  state = createInitialState(state.rows, state.cols);
  selectedSeamId = null;
  recompute();
  fullRender();
});

document.querySelector<HTMLButtonElement>('#seam-panel-close')!.addEventListener('click', () => {
  selectedSeamId = null;
  renderSeamPanel();
});

document.querySelector<HTMLInputElement>('#seam-allowance')!.addEventListener('change', (e) => {
  if (selectedSeamId === null) return;
  const input = e.target as HTMLInputElement;
  const v = Math.max(0, normalizeInt(input.value, state.seamAllowances[selectedSeamId] ?? 1));
  state.seamAllowances[selectedSeamId] = v;
  input.value = String(v);
  recompute();
  renderBoard(boardWrap, state, result, boardCallbacks);
  renderResult();
});

document.querySelectorAll<HTMLInputElement>('input[name="seam-fixed"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    if (selectedSeamId === null) return;
    const value = radio.value;
    const seamId = selectedSeamId;
    const prevFixed = state.seamFixed[seamId] ?? null;
    const nextFixed = value === 'a' || value === 'b' ? value : null;
    state.seamFixed[seamId] = nextFixed;
    // 逐条补记走增量通道（顺向零判定、反向最多一次）；更正/撤销自动回退完整重算
    recomputeSeamFixed(seamId, prevFixed, nextFixed);
    // 登记变化后保留框选，按实况更新结果
    renderBoard(boardWrap, state, result, boardCallbacks);
    renderResult();
  });
});

fullRender();
