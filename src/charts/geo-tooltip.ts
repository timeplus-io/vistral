/**
 * geo-tooltip — framework-free DOM tooltip used by both geo chart engines
 * (L7 and canvas). One handle per chart instance; owns a single floating
 * <div> appended to the chart container.
 */

import { buildTooltipCss, resolveTheme } from '../core/theme-registry';
import type { VistralTheme } from '../types/theme';
import type { ColumnDefinition, GeoTooltipItem } from '../types';
import { findColumnIndex } from '../utils';

const TOOLTIP_ATTR = 'data-vistral-geo-tooltip';
const CURSOR_OFFSET = 12;
const EDGE_PADDING = 4;

export interface GeoTooltipHandle {
  show(
    row: unknown[],
    columns: ColumnDefinition[],
    items: GeoTooltipItem[],
    clientX: number,
    clientY: number,
  ): void;
  hide(): void;
  destroy(): void;
}

export function createGeoTooltip(
  container: HTMLElement,
  theme: string | VistralTheme | undefined,
): GeoTooltipHandle {
  const node = document.createElement('div');
  node.setAttribute(TOOLTIP_ATTR, '');
  node.style.position = 'absolute';
  node.style.pointerEvents = 'none';
  node.style.zIndex = '10';
  node.style.display = 'none';
  node.style.whiteSpace = 'nowrap';

  // Theme is captured at create time. Callers that switch themes at runtime
  // must destroy() the handle and call createGeoTooltip() again.
  const resolved = resolveTheme(theme);
  const css = buildTooltipCss(resolved);
  for (const [k, v] of Object.entries(css)) {
    // setProperty preserves CSS kebab-case keys returned by buildTooltipCss.
    node.style.setProperty(k, v);
  }

  container.appendChild(node);

  let destroyed = false;

  function escape(s: string): string {
    return s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function show(
    row: unknown[],
    columns: ColumnDefinition[],
    items: GeoTooltipItem[],
    clientX: number,
    clientY: number,
  ): void {
    if (destroyed) return;
    if (!items || items.length === 0) {
      hide();
      return;
    }

    const rows: string[] = [];
    for (const item of items) {
      const idx = findColumnIndex(columns, item.field);
      if (idx < 0) continue;
      const raw = row[idx];
      const label = escape(item.name ?? item.field);
      const formatted = item.format
        ? String(item.format(raw))
        : raw == null
          ? ''
          : String(raw);
      const value = escape(formatted);
      rows.push(
        `<tr><td style="opacity:0.7;padding-right:8px">${label}</td><td>${value}</td></tr>`,
      );
    }

    if (rows.length === 0) {
      hide();
      return;
    }

    node.innerHTML = `<table style="border-collapse:collapse">${rows.join('')}</table>`;
    node.style.display = 'block';

    // Position relative to container's bounding rect, then clamp.
    const rect = container.getBoundingClientRect();
    const relX = clientX - rect.left + CURSOR_OFFSET;
    const relY = clientY - rect.top + CURSOR_OFFSET;

    // offsetWidth/Height are only populated after a layout pass; on the
    // first paint they may be 0, but the second paint will reposition.
    const w = node.offsetWidth;
    const h = node.offsetHeight;
    const containerW = container.clientWidth || rect.width;
    const containerH = container.clientHeight || rect.height;

    const left = Math.max(EDGE_PADDING, Math.min(relX, containerW - w - EDGE_PADDING));
    const top = Math.max(EDGE_PADDING, Math.min(relY, containerH - h - EDGE_PADDING));

    node.style.left = `${left}px`;
    node.style.top = `${top}px`;
  }

  function hide(): void {
    if (destroyed) return;
    node.style.display = 'none';
    node.innerHTML = '';
  }

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    if (node.parentNode) node.parentNode.removeChild(node);
  }

  return { show, hide, destroy };
}
