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
});
