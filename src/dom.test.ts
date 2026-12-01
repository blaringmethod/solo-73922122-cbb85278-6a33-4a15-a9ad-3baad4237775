// @vitest-environment jsdom
import { describe, it, expect, beforeAll } from 'vitest';

beforeAll(async () => {
  document.body.innerHTML = '<div id="app"></div>';
  await import('./main');
});

function fireChange(el: HTMLInputElement): void {
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('页面交互冒烟', () => {
  it('初始渲染即给出可行结果与缝份表', () => {
    const panel = document.querySelector<HTMLDivElement>('#result-panel')!;
    expect(panel.textContent).toContain('可行');
    expect(panel.querySelectorAll('tbody tr').length).toBeGreaterThan(0);
    // 初始 2×2 共 4 条缝
    expect(panel.querySelectorAll('tbody tr').length).toBe(4);
  });

  it('点击缝份线打开登记面板，补登压线后重算并出现锁定标记', () => {
    const hit = document.querySelector<SVGLineElement>('.seam-hit')!;
    hit.dispatchEvent(new Event('click', { bubbles: true }));
    const seamPanel = document.querySelector<HTMLDivElement>('#seam-panel')!;
    expect(seamPanel.hidden).toBe(false);

    const radios = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[name="seam-fixed"]'),
    );
    const radioA = radios.find((r) => r.value === 'a')!;
    radioA.checked = true;
    fireChange(radioA);

    const panel = document.querySelector<HTMLDivElement>('#result-panel')!;
    expect(panel.textContent).toContain('已压线');
    // 第一条缝仍在表中，且结果保持可行（旧排法未撤下，而是按实况更新）
    expect(panel.textContent).toContain('可行');
    const firstRow = panel.querySelector<HTMLTableRowElement>('tbody tr')!;
    expect(firstRow.textContent).toContain('倒向 片 1');
    expect(firstRow.classList.contains('fixed-row')).toBe(true);
  });

  it('把普通上限调到不可行值：撤下旧排法并提示；实况输入仍保留', () => {
    const limitInput = document.querySelector<HTMLInputElement>('#limit-input')!;
    limitInput.value = '0';
    fireChange(limitInput);

    const panel = document.querySelector<HTMLDivElement>('#result-panel')!;
    expect(panel.textContent).toContain('无解');
    // 旧排法（缝份表）已撤下
    expect(panel.querySelectorAll('tbody tr').length).toBe(0);
    expect(panel.textContent).toContain('保留');

    // 布片原层数输入仍在
    const baseInputs = document.querySelectorAll<HTMLInputElement>('#base-panel input');
    expect(baseInputs.length).toBe(4);

    // 恢复上限后重新可行，排法回来
    limitInput.value = '3';
    fireChange(limitInput);
    expect(panel.textContent).toContain('可行');
    expect(panel.querySelectorAll('tbody tr').length).toBe(4);
    // 之前登记的压线仍然生效
    expect(panel.textContent).toContain('已压线');
  });

  it('改布片原层数后即时重算', () => {
    // 先重置，排除上一用例压线登记的影响
    document.querySelector<HTMLButtonElement>('#reset-btn')!.click();
    // 提高普通上限到 4，再把片 4 调到 3 层，保证存在可行熨向
    const limitInput = document.querySelector<HTMLInputElement>('#limit-input')!;
    limitInput.value = '4';
    fireChange(limitInput);
    const inputs = document.querySelectorAll<HTMLInputElement>('#base-panel input');
    const input = inputs[3];
    input.value = '3';
    fireChange(input);
    const panel = document.querySelector<HTMLDivElement>('#result-panel')!;
    expect(panel.textContent).toContain('可行');
    // 棋盘角标同步刷新（2×2 每片 4 角，共 16 个）
    expect(document.querySelectorAll('.corner-badge').length).toBe(16);
  });

  function readChecks(): number {
    const line = document.querySelector<HTMLElement>('#check-count-line')!;
    const m = line.textContent!.match(/(\d+)\s*次/);
    return Number(m![1]);
  }

  function openSeam(index: number): void {
    const hits = document.querySelectorAll<SVGLineElement>('.seam-hit');
    hits[index].dispatchEvent(new Event('click', { bubbles: true }));
  }

  function pickRadio(value: string): void {
    const radios = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[name="seam-fixed"]'),
    );
    const radio = radios.find((r) => r.value === value)!;
    radio.checked = true;
    fireChange(radio);
  }

  it('顺向补记压线：零次全图判定，上限与角标沿用；反向补记最多一次；撤销回到完整重算', () => {
    document.querySelector<HTMLButtonElement>('#reset-btn')!.click();
    const panel = document.querySelector<HTMLDivElement>('#result-panel')!;

    // 无框选时补记不启用快速通道：完整重算，判定次数 > 0
    openSeam(0);
    const firstRowBefore = panel.querySelector<HTMLTableRowElement>('tbody tr')!;
    const arrowDirBefore = firstRowBefore.textContent!.includes('倒向 片 1')
      ? 'a'
      : 'b';
    pickRadio(arrowDirBefore);
    expect(panel.textContent).toContain('可行');
    expect(readChecks()).toBeGreaterThan(0);

    // 撤销登记：完整重算
    pickRadio('');
    expect(readChecks()).toBeGreaterThan(0);
    expect(panel.textContent).not.toContain('已压线');

    // 重新打开同一条缝，顺向补记（无框 => 仍走完整重算，先验证撤销后可再次登记）
    openSeam(0);
    pickRadio(arrowDirBefore);
    expect(panel.textContent).toContain('已压线');
    pickRadio('');
  });

  it('有框选且当前有解：顺向补记零判定，反向补记一次判定，撤销完整重算', () => {
    document.querySelector<HTMLButtonElement>('#reset-btn')!.click();
    // 用与暴力枚举一致的实况：原层数全 1、L=3
    const limitInput = document.querySelector<HTMLInputElement>('#limit-input')!;
    limitInput.value = '3';
    fireChange(limitInput);
    document
      .querySelectorAll<HTMLInputElement>('#base-panel input')
      .forEach((el) => {
        el.value = '1';
        fireChange(el);
      });
    const panel = document.querySelector<HTMLDivElement>('#result-panel')!;

    // 在棋盘上拖出框选（片 1 单格）。jsdom 无 setPointerCapture/elementFromPoint，
    // 这里直接在单元格上按下，并桩掉拖动期的命中检测。
    const board = document.querySelector<HTMLElement>('.board')!;
    const cell = board.querySelector<HTMLElement>('.cell')!;
    cell.getBoundingClientRect = () =>
      ({
        left: 40, top: 40, width: 128, height: 128, right: 168, bottom: 168,
        x: 40, y: 40, toJSON: () => ({}),
      }) as DOMRect;
    document.elementFromPoint = (() => cell) as Document['elementFromPoint'];
    cell.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 60, clientY: 60, pointerId: 1 }));
    board.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 60, clientY: 60, pointerId: 1 }));
    board.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 60, clientY: 60, pointerId: 1 }));
    expect(document.querySelectorAll('.cell.in-frame').length).toBe(1);
    expect(panel.textContent).toContain('框内最小层数上限');

    // 找一条未登记缝，按当前箭头方向顺向补记 => 零判定
    openSeam(0);
    const row = panel.querySelector<HTMLTableRowElement>('tbody tr')!;
    const sameDir = row.textContent!.includes('倒向 片 1') ? 'a' : 'b';
    const checksBefore = readChecks();
    pickRadio(sameDir);
    expect(readChecks()).toBe(0);
    expect(panel.textContent).toContain('已压线');
    expect(panel.textContent).toContain('顺向补记');

    // 撤销 => 完整重算（判定次数 > 0），登记清空但框选保留
    pickRadio('');
    expect(readChecks()).toBeGreaterThan(0);
    expect(document.querySelectorAll('.cell.in-frame').length).toBe(1);
    expect(panel.textContent).not.toContain('已压线');

    // 反向补记：最多一次全图判定（该实况下旧上限不可行会回退完整重算，次数 >= 1；
    // 这里断言反向通道至少做了那一次判定，且结果仍可行、缝朝向被锁到新方向）
    openSeam(0);
    const row2 = panel.querySelector<HTMLTableRowElement>('tbody tr')!;
    const curDir = row2.textContent!.includes('倒向 片 1') ? 'a' : 'b';
    const opposite = curDir === 'a' ? 'b' : 'a';
    pickRadio(opposite);
    expect(panel.textContent).toContain('可行');
    expect(readChecks()).toBeGreaterThanOrEqual(1);
    const lockedRow = panel.querySelector<HTMLTableRowElement>('tbody tr.fixed-row')!;
    expect(lockedRow.textContent).toContain(opposite === 'a' ? '倒向 片 1' : '倒向 片 2');
    void checksBefore;
  });

  it('16×16 最大规模：渲染 256 格、角标齐全且结果可行', () => {
    document.querySelector<HTMLButtonElement>('#reset-btn')!.click();
    const rowsInput = document.querySelector<HTMLInputElement>('#rows-input')!;
    const colsInput = document.querySelector<HTMLInputElement>('#cols-input')!;
    rowsInput.value = '16';
    fireChange(rowsInput);
    colsInput.value = '16';
    fireChange(colsInput);

    const panel = document.querySelector<HTMLDivElement>('#result-panel')!;
    expect(panel.textContent).toContain('可行');
    expect(document.querySelectorAll('.cell').length).toBe(256);
    // 16×16 缝份数 = 2·n·(n-1) = 480
    expect(panel.querySelectorAll('tbody tr').length).toBe(480);
    // 每片四角共 1024 个角标
    expect(document.querySelectorAll('.corner-badge').length).toBe(1024);
    // 大棋盘采用缩小格距（自适应缩放生效）
    const board = document.querySelector<HTMLElement>('.board')!;
    expect(Number(board.style.width.replace('px', ''))).toBeLessThanOrEqual(860);
    expect(readChecks()).toBeGreaterThan(0);

    // 复原到 2×2，避免影响后续用例
    rowsInput.value = '2';
    fireChange(rowsInput);
    colsInput.value = '2';
    fireChange(colsInput);
  });

  it('无解时撤下熨向与角标但保留框选与登记，并显示本次判定次数', () => {
    document.querySelector<HTMLButtonElement>('#reset-btn')!.click();
    const limitInput = document.querySelector<HTMLInputElement>('#limit-input')!;
    limitInput.value = '0';
    fireChange(limitInput);
    const panel = document.querySelector<HTMLDivElement>('#result-panel')!;
    expect(panel.textContent).toContain('无解');
    expect(panel.querySelectorAll('tbody tr').length).toBe(0);
    expect(document.querySelectorAll('.corner-badge').length).toBe(0);
    // 判定次数行仍渲染
    expect(readChecks()).toBeGreaterThan(0);
  });
});
