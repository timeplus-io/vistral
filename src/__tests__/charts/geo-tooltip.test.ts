/** @vitest-environment jsdom */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createGeoTooltip } from '../../charts/geo-tooltip';
import type { ColumnDefinition } from '../../types';
import type { GeoTooltipItem } from '../../types';

const COLUMNS: ColumnDefinition[] = [
  { name: 'city', type: 'string' },
  { name: 'country', type: 'string' },
  { name: 'population', type: 'int64' },
];

const ROW: unknown[] = ['Paris', 'France', 2_140_000];

let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  // jsdom returns 0 for layout measurements by default; stub a size so
  // edge-clamping logic has something meaningful to clamp against.
  Object.defineProperty(container, 'getBoundingClientRect', {
    value: () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON: () => ({}) }),
    configurable: true,
  });
  Object.defineProperty(container, 'clientWidth', { value: 800, configurable: true });
  Object.defineProperty(container, 'clientHeight', { value: 600, configurable: true });
  document.body.appendChild(container);
});

afterEach(() => {
  container.remove();
});

describe('createGeoTooltip', () => {
  it('appends a hidden tooltip node to the container', () => {
    const handle = createGeoTooltip(container, 'dark');
    const node = container.querySelector<HTMLDivElement>('[data-vistral-geo-tooltip]');
    expect(node).not.toBeNull();
    expect(node!.style.display).toBe('none');
    expect(node!.style.position).toBe('absolute');
    expect(node!.style.pointerEvents).toBe('none');
    handle.destroy();
  });

  it('show() renders one row per item with name + format applied', () => {
    const handle = createGeoTooltip(container, 'dark');
    const items: GeoTooltipItem[] = [
      { field: 'city' },
      { field: 'country', name: 'Nation' },
      { field: 'population', name: 'Pop.', format: (v) => Number(v).toLocaleString('en-US') },
    ];
    handle.show(ROW, COLUMNS, items, 100, 100);

    const node = container.querySelector<HTMLDivElement>('[data-vistral-geo-tooltip]')!;
    expect(node.style.display).toBe('block');
    const rows = node.querySelectorAll('tr');
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain('city');
    expect(rows[0].textContent).toContain('Paris');
    expect(rows[1].textContent).toContain('Nation');
    expect(rows[1].textContent).toContain('France');
    expect(rows[2].textContent).toContain('Pop.');
    expect(rows[2].textContent).toContain('2,140,000');

    handle.destroy();
  });

  it('show() hides when items array is empty', () => {
    const handle = createGeoTooltip(container, 'dark');
    handle.show(ROW, COLUMNS, [], 100, 100);
    const node = container.querySelector<HTMLDivElement>('[data-vistral-geo-tooltip]')!;
    expect(node.style.display).toBe('none');
    handle.destroy();
  });

  it('show() silently skips unknown fields', () => {
    const handle = createGeoTooltip(container, 'dark');
    const items: GeoTooltipItem[] = [
      { field: 'city' },
      { field: 'does_not_exist' },
    ];
    handle.show(ROW, COLUMNS, items, 100, 100);
    const node = container.querySelector<HTMLDivElement>('[data-vistral-geo-tooltip]')!;
    const rows = node.querySelectorAll('tr');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('Paris');
    handle.destroy();
  });

  it('positions tooltip inside container when cursor is near the right edge', () => {
    const handle = createGeoTooltip(container, 'dark');
    const items: GeoTooltipItem[] = [{ field: 'city' }];
    // Pretend the tooltip is 200px wide once rendered.
    handle.show(ROW, COLUMNS, items, 790, 100);
    const node = container.querySelector<HTMLDivElement>('[data-vistral-geo-tooltip]')!;
    Object.defineProperty(node, 'offsetWidth', { value: 200, configurable: true });
    Object.defineProperty(node, 'offsetHeight', { value: 80, configurable: true });
    // Re-position by calling show again now that offsetWidth is populated.
    handle.show(ROW, COLUMNS, items, 790, 100);
    const left = parseFloat(node.style.left);
    expect(left + 200).toBeLessThanOrEqual(800);
    handle.destroy();
  });

  it('positions tooltip inside container when cursor is near the bottom edge', () => {
    const handle = createGeoTooltip(container, 'dark');
    const items: GeoTooltipItem[] = [{ field: 'city' }];
    // Pretend the tooltip is 200px tall once rendered.
    handle.show(ROW, COLUMNS, items, 100, 590);
    const node = container.querySelector<HTMLDivElement>('[data-vistral-geo-tooltip]')!;
    Object.defineProperty(node, 'offsetWidth', { value: 80, configurable: true });
    Object.defineProperty(node, 'offsetHeight', { value: 200, configurable: true });
    // Re-position by calling show again now that offsetHeight is populated.
    handle.show(ROW, COLUMNS, items, 100, 590);
    const top = parseFloat(node.style.top);
    expect(top + 200).toBeLessThanOrEqual(600);
    handle.destroy();
  });

  it('hide() clears display and inner content', () => {
    const handle = createGeoTooltip(container, 'dark');
    const items: GeoTooltipItem[] = [{ field: 'city' }];
    handle.show(ROW, COLUMNS, items, 100, 100);
    handle.hide();
    const node = container.querySelector<HTMLDivElement>('[data-vistral-geo-tooltip]')!;
    expect(node.style.display).toBe('none');
    expect(node.innerHTML).toBe('');
    handle.destroy();
  });

  it('destroy() is idempotent and removes the node', () => {
    const handle = createGeoTooltip(container, 'dark');
    handle.destroy();
    expect(container.querySelector('[data-vistral-geo-tooltip]')).toBeNull();
    // Second destroy must not throw.
    expect(() => handle.destroy()).not.toThrow();
  });
});
