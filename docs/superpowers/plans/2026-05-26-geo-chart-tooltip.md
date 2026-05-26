# Geo Chart Tooltip Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add opt-in, caller-configured hover tooltips to both Vistral geo chart engines (L7 and canvas) so that hovering a point renders a styled DOM tooltip showing the columns the caller named.

**Architecture:** A shared, framework-free `geo-tooltip.ts` module owns a single floating `<div>` per chart instance (created, positioned, styled, destroyed). Each engine wires its own hover detection — L7 uses `PointLayer` events; the canvas engine extends its existing `onMouseMove` with a pixel-distance hit test — and calls `show()` / `hide()` on the shared handle. Config is gated through a new `GeoChartConfig.tooltip` field that is fully opt-in.

**Tech Stack:** TypeScript, React 18, AntV L7 / MapLibre GL, Vitest + jsdom.

**Spec:** `docs/superpowers/specs/2026-05-26-geo-chart-tooltip-design.md`

---

## File Map

| Action | Path | Responsibility |
|--------|------|---------------|
| Modify | `src/types/index.ts` | Add `GeoTooltipItem`, `GeoTooltipConfig`; extend `GeoChartConfig` with `tooltip` field |
| Create | `src/charts/geo-tooltip.ts` | Framework-free tooltip module: DOM lifecycle, theme styling, label/value rendering, cursor positioning, container-edge clamping |
| Modify | `src/charts/GeoChartL7.tsx` | Thread original row through `useGeoPoints`/`applyPoints`; subscribe to L7 layer mousemove/mouseout; manage tooltip handle lifetime |
| Modify | `src/charts/GeoChart.tsx` | Add hit-test in `GeoChartCanvas`'s `onMouseMove`; manage tooltip handle lifetime |
| Modify | `src/charts/index.ts` (if it re-exports) — verify only; no change needed | (sanity check that nothing in the existing barrel needs updating) |
| Modify | `src/index.ts` | Export `GeoTooltipConfig`, `GeoTooltipItem` |
| Create | `src/__tests__/charts/geo-tooltip.test.ts` | Vitest unit tests for the tooltip module |
| Modify | `examples/basic-examples.tsx` | Extend `StreamingGeoChart` config with `tooltip.items` showing `name` + `format` |

---

## Task 1: Add tooltip types to `GeoChartConfig`

**Files:**
- Modify: `src/types/index.ts` (after the existing `GeoChartConfig` block, around line 253–296)
- Modify: `src/index.ts` (the `export type { ... } from './types';` block around line 33–52)

- [ ] **Step 1: Add the new types to `src/types/index.ts`**

Open `src/types/index.ts`. Insert the following two interfaces *immediately above* `export interface GeoChartConfig extends ChartConfigBase {` (currently line 254):

```ts
// Geo Chart Tooltip Configuration
export interface GeoTooltipItem {
  /** Column name to read from the row. */
  field: string;
  /** Display label. Defaults to `field`. */
  name?: string;
  /** Optional value formatter. Receives the raw cell value, returns a display string. */
  format?: (value: unknown) => string;
}

export interface GeoTooltipConfig {
  /** Columns to show on hover, in order. When omitted or empty, the tooltip is disabled. */
  items?: GeoTooltipItem[];
}

```

- [ ] **Step 2: Add the `tooltip` field to `GeoChartConfig`**

In the same file, *inside* `GeoChartConfig` (after `mapboxToken?: string;` and before the closing `}`), add:

```ts
  /**
   * Hover tooltip configuration. Omit or set to `false` to disable.
   * When `items` is omitted or empty, the tooltip is disabled.
   */
  tooltip?: GeoTooltipConfig | false;
```

- [ ] **Step 3: Re-export the new types**

In `src/index.ts`, find the `export type { ... } from './types';` block (around line 33). Add `GeoTooltipConfig,` and `GeoTooltipItem,` to the list, e.g. directly after `GeoChartConfig,`:

```ts
  GeoChartConfig,
  GeoTooltipConfig,
  GeoTooltipItem,
```

- [ ] **Step 4: Verify the types compile**

Run: `npm run typecheck`
Expected: PASS (no new errors). If errors mention duplicate exports, re-check that the inserts did not overlap with existing lines.

- [ ] **Step 5: Commit**

```bash
git add src/types/index.ts src/index.ts
git commit -m "feat(geo): add GeoTooltipConfig types to GeoChartConfig

Adds opt-in tooltip schema (items: { field, name?, format? }[]) and
re-exports the new types. No behavior change yet."
```

---

## Task 2: Write failing tests for `geo-tooltip` module

**Files:**
- Create: `src/__tests__/charts/geo-tooltip.test.ts`

The module does not exist yet; tests must drive its API.

- [ ] **Step 1: Create the test file**

Create `src/__tests__/charts/geo-tooltip.test.ts` with the following content:

```ts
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
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -- src/__tests__/charts/geo-tooltip.test.ts`
Expected: FAIL with module-resolution error (`Cannot find module '../../charts/geo-tooltip'` or similar).

- [ ] **Step 3: Commit the failing test**

```bash
git add src/__tests__/charts/geo-tooltip.test.ts
git commit -m "test(geo-tooltip): add failing tests for shared tooltip module"
```

---

## Task 3: Implement the `geo-tooltip` module to make tests pass

**Files:**
- Create: `src/charts/geo-tooltip.ts`

- [ ] **Step 1: Create the module**

Create `src/charts/geo-tooltip.ts` with:

```ts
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
      .replace(/>/g, '&gt;');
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
      const value = escape(
        item.format ? item.format(raw) : raw == null ? '' : String(raw),
      );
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
```

- [ ] **Step 2: Run the tooltip tests**

Run: `npm test -- src/__tests__/charts/geo-tooltip.test.ts`
Expected: All 7 tests PASS.

- [ ] **Step 3: Run typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 4: Run lint on the new file**

Run: `npm run lint -- src/charts/geo-tooltip.ts src/__tests__/charts/geo-tooltip.test.ts`
Expected: PASS (no errors).

- [ ] **Step 5: Commit**

```bash
git add src/charts/geo-tooltip.ts
git commit -m "feat(geo): add shared geo-tooltip DOM module

Framework-free module owning the floating tooltip <div> for both
geo chart engines. Renders a table of label/value rows from
GeoTooltipItem[], styled via theme.tooltip tokens, and clamps to
the container's edges."
```

---

## Task 4: Wire tooltip into the L7 engine

**Files:**
- Modify: `src/charts/GeoChartL7.tsx`

This task threads the original row through the data pipeline (so we can read it back from L7 events) and attaches `mousemove` / `mouseout` to the point layer.

- [ ] **Step 1: Extend `useGeoPoints` return shape to include `row`**

In `src/charts/GeoChartL7.tsx`, find `useGeoPoints` (around lines 59–124). Replace the final `return rows.map(...)` chain so each emitted point carries the original `unknown[]` row:

Find this block:

```ts
    return rows
      .map((r) => {
        const lat = Number(r[latIndex]);
        const lng = Number(r[lngIndex]);
        if (isNaN(lat) || isNaN(lng)) return null;

        let color = config.pointColor ?? '#3B82F6';
        if (colorIndex >= 0) {
          const idx = colorValues.indexOf(String(r[colorIndex] ?? ''));
          color = palette[idx % palette.length];
        }

        let size = 6;
        if (sizeIndex >= 0) {
          const v = Number(r[sizeIndex]);
          if (!isNaN(v) && sizeMax > sizeMin) {
            const t = (v - sizeMin) / (sizeMax - sizeMin);
            size = (config.size?.min ?? 4) + t * ((config.size?.max ?? 20) - (config.size?.min ?? 4));
          }
        }

        return { lat, lng, color, size };
      })
      .filter(Boolean) as Array<{ lat: number; lng: number; color: string; size: number }>;
```

Replace with:

```ts
    return rows
      .map((r) => {
        const lat = Number(r[latIndex]);
        const lng = Number(r[lngIndex]);
        if (isNaN(lat) || isNaN(lng)) return null;

        let color = config.pointColor ?? '#3B82F6';
        if (colorIndex >= 0) {
          const idx = colorValues.indexOf(String(r[colorIndex] ?? ''));
          color = palette[idx % palette.length];
        }

        let size = 6;
        if (sizeIndex >= 0) {
          const v = Number(r[sizeIndex]);
          if (!isNaN(v) && sizeMax > sizeMin) {
            const t = (v - sizeMin) / (sizeMax - sizeMin);
            size = (config.size?.min ?? 4) + t * ((config.size?.max ?? 20) - (config.size?.min ?? 4));
          }
        }

        return { lat, lng, color, size, row: r };
      })
      .filter(Boolean) as Array<{ lat: number; lng: number; color: string; size: number; row: unknown[] }>;
```

- [ ] **Step 2: Update `applyPoints` to pass `row` through to L7**

In the same file, replace the `applyPoints` function (currently lines ~317–341):

```ts
function applyPoints(
  layer: PointLayer,
  points: Array<{ lat: number; lng: number; color: string; size: number }>,
  config: GeoChartConfig
) {
  layer.setData(
    points.map((p) => ({ lng: p.lng, lat: p.lat, color: p.color, size: p.size })),
    { parser: { type: 'json', x: 'lng', y: 'lat' } }
  );
  // ... rest unchanged
```

With:

```ts
function applyPoints(
  layer: PointLayer,
  points: Array<{ lat: number; lng: number; color: string; size: number; row: unknown[] }>,
  config: GeoChartConfig
) {
  layer.setData(
    // __row is echoed back on L7 feature events; consumers read it
    // off the feature to look up the original row.
    points.map((p) => ({ lng: p.lng, lat: p.lat, color: p.color, size: p.size, __row: p.row })),
    { parser: { type: 'json', x: 'lng', y: 'lat' } }
  );
```

(Keep the rest of `applyPoints` exactly as it is — the `layer.color`, `layer.size`, `layer.style` calls don't change.)

- [ ] **Step 3: Add imports for the tooltip module and column types**

At the top of `src/charts/GeoChartL7.tsx`, replace the existing imports for `../types` to include `ColumnDefinition`:

Find:

```ts
import type { GeoChartConfig, StreamDataSource } from '../types';
```

Replace with:

```ts
import type { GeoChartConfig, StreamDataSource, ColumnDefinition } from '../types';
import { createGeoTooltip, type GeoTooltipHandle } from './geo-tooltip';
```

- [ ] **Step 4: Add a tooltip ref + a columns ref**

In the `GeoChartL7` component body, locate the existing refs (around line 137–148). Add two new refs immediately after `pendingRef`:

```ts
  const tooltipRef    = useRef<GeoTooltipHandle | null>(null);
  const columnsRef    = useRef<ColumnDefinition[]>(dataSource.columns);
```

Then, near the existing `configRef`/`onConfigChangeRef` effects, add an effect to keep `columnsRef` fresh:

```ts
  useEffect(() => { columnsRef.current = dataSource.columns; }, [dataSource.columns]);
```

- [ ] **Step 5: Create and destroy the tooltip in the scene-init effect**

Inside the scene-init `useEffect` (the one with `deps: []` around lines 158–259), after the `scene.on('loaded', ...)` registration but **inside** the same `if (!cancelled)` branch — and after `scene.addLayer(layer); layerRef.current = layer; loadedRef.current = true;` — insert the tooltip creation:

Find:

```ts
      scene.addLayer(layer);
      layerRef.current = layer;
      loadedRef.current = true;
```

Replace with:

```ts
      scene.addLayer(layer);
      layerRef.current = layer;
      loadedRef.current = true;

      if (containerRef.current) {
        tooltipRef.current = createGeoTooltip(containerRef.current, theme);
      }

      // Hover wiring — disabled at attach time if tooltip config is absent.
      // We always subscribe so runtime toggles of `config.tooltip` work without
      // re-creating the scene; the handler itself checks the live config.
      layer.on('mousemove', (event: { x?: number; y?: number; feature?: { __row?: unknown[] } } | undefined) => {
        const handle = tooltipRef.current;
        const cfg = configRef.current;
        if (!handle || !event || !event.feature) return;
        const tip = cfg.tooltip;
        if (!tip || !tip.items || tip.items.length === 0) { handle.hide(); return; }
        const row = event.feature.__row;
        if (!row) { handle.hide(); return; }
        const x = typeof event.x === 'number' ? event.x : 0;
        const y = typeof event.y === 'number' ? event.y : 0;
        // L7 reports x/y relative to the canvas; translate to client coords
        // by adding the container's bounding rect origin so geo-tooltip can
        // do its own relative positioning.
        const rect = containerRef.current?.getBoundingClientRect();
        const clientX = (rect?.left ?? 0) + x;
        const clientY = (rect?.top ?? 0) + y;
        handle.show(row, columnsRef.current, tip.items, clientX, clientY);
      });

      layer.on('mouseout', () => {
        tooltipRef.current?.hide();
      });
```

Then update the existing cleanup at the bottom of the same effect:

Find:

```ts
    return () => {
      cancelled = true;
      loadedRef.current = false;
      sceneRef.current = null;
      layerRef.current = null;
      scene.destroy();
    };
```

Replace with:

```ts
    return () => {
      cancelled = true;
      loadedRef.current = false;
      sceneRef.current = null;
      layerRef.current = null;
      tooltipRef.current?.destroy();
      tooltipRef.current = null;
      scene.destroy();
    };
```

- [ ] **Step 6: Run typecheck**

Run: `npm run typecheck`
Expected: PASS. If you see an error about `__row` on the L7 PointLayer setData input, that's fine — L7 accepts arbitrary properties on its source objects. If TypeScript complains, widen the local type by casting the array literal to `any[]` only at that single `layer.setData(...)` call site, e.g.:

```ts
layer.setData(
  points.map((p) => ({ lng: p.lng, lat: p.lat, color: p.color, size: p.size, __row: p.row })) as unknown as Record<string, unknown>[],
  { parser: { type: 'json', x: 'lng', y: 'lat' } }
);
```

- [ ] **Step 7: Run the full test suite**

Run: `npm test`
Expected: PASS (geo-tooltip tests still pass; no other tests touch this code path).

- [ ] **Step 8: Run lint**

Run: `npm run lint`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add src/charts/GeoChartL7.tsx
git commit -m "feat(geo): wire tooltip into L7 engine

Threads the original row through useGeoPoints/applyPoints so L7
mousemove events can echo it back. Creates the shared geo-tooltip
handle once per scene and hides it on mouseout and on cleanup."
```

---

## Task 5: Wire tooltip into the canvas engine

**Files:**
- Modify: `src/charts/GeoChart.tsx`

- [ ] **Step 1: Add imports**

At the top of `src/charts/GeoChart.tsx`, add the tooltip import next to the existing `./GeoChartL7` import:

Find:

```ts
import { GeoChartL7 } from './GeoChartL7';
```

Replace with:

```ts
import { GeoChartL7 } from './GeoChartL7';
import { createGeoTooltip, type GeoTooltipHandle } from './geo-tooltip';
```

- [ ] **Step 2: Add a tooltip ref to `GeoChartCanvas`**

In `GeoChartCanvas` (starts around line 262), after the existing refs (`canvasRef`, `containerRef`, `dragStart`, `lastAutoFitRef`), add:

```ts
  const tooltipRef = useRef<GeoTooltipHandle | null>(null);
```

- [ ] **Step 3: Add a mount-time effect that creates and destroys the tooltip**

In the same component, after the resize effect (the one with `ResizeObserver`, around lines 281–297), add:

```ts
  // Tooltip lifetime: create once on mount, destroy on unmount.
  useEffect(() => {
    if (!containerRef.current) return;
    tooltipRef.current = createGeoTooltip(containerRef.current, theme);
    return () => {
      tooltipRef.current?.destroy();
      tooltipRef.current = null;
    };
  }, [theme]);
```

The `[theme]` dependency intentionally re-creates the tooltip on theme change so the cached CSS reflects the new tokens. This matches the behavior we want without a separate "update styles" API on the module.

- [ ] **Step 4: Extend `handleMouseMove` with hit-testing**

Find the existing `handleMouseMove` (around line 560–575) which currently only handles drag-panning. Replace it with:

```ts
  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (isDragging && dragStart.current) {
      const dx = e.clientX - dragStart.current.x;
      const dy = e.clientY - dragStart.current.y;
      const scale = Math.pow(2, zoom) * 256;
      const lngDelta = (-dx / scale) * 360;
      const latDelta = (dy / scale) * 180;
      setCenter([
        Math.max(-85, Math.min(85, dragStart.current.center[0] + latDelta)),
        dragStart.current.center[1] + lngDelta,
      ]);
      return;
    }

    // Hit-test for tooltip
    const handle = tooltipRef.current;
    if (!handle) return;
    const tip = config.tooltip;
    if (!tip || !tip.items || tip.items.length === 0) { handle.hide(); return; }
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;

    // First hit wins. Iterate in reverse so the most recently rendered
    // point (drawn on top) is preferred when stacks overlap.
    for (let i = points.length - 1; i >= 0; i--) {
      const p = points[i];
      const pos = latLngToPixel(p.lat, p.lng, center, zoom, dimensions.width, dimensions.height);
      const r = p.size ?? 6;
      const dx = pos.x - localX;
      const dy = pos.y - localY;
      if (dx * dx + dy * dy <= r * r) {
        handle.show(p.row, dataSource.columns, tip.items, e.clientX, e.clientY);
        return;
      }
    }
    handle.hide();
  }, [isDragging, zoom, center, dimensions, points, config, dataSource.columns]);
```

- [ ] **Step 5: Hide tooltip on mouse-leave**

Find `handleMouseUp` (around line 577):

```ts
  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
    dragStart.current = null;
  }, []);
```

Replace with:

```ts
  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
    dragStart.current = null;
  }, []);

  const handleMouseLeave = useCallback(() => {
    setIsDragging(false);
    dragStart.current = null;
    tooltipRef.current?.hide();
  }, []);
```

Then in the JSX (around line 645) change:

```tsx
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
```

to:

```tsx
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseLeave}
```

- [ ] **Step 6: Run typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 7: Run tests**

Run: `npm test`
Expected: PASS.

- [ ] **Step 8: Run lint**

Run: `npm run lint`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add src/charts/GeoChart.tsx
git commit -m "feat(geo): wire tooltip into canvas engine

Adds pixel-distance hit-test inside the existing canvas mousemove
handler and a dedicated mouseleave handler so the tooltip hides
when the cursor leaves the chart. Tooltip is re-created on theme
change so its CSS tokens stay in sync."
```

---

## Task 6: Demo + manual verification in the example app

**Files:**
- Modify: `examples/basic-examples.tsx` (the `StreamingGeoChart` function, around line 556–608)

- [ ] **Step 1: Add tooltip config to `StreamingGeoChart`**

In `examples/basic-examples.tsx`, find the `StreamingGeoChart` `config` literal (around line 574–584) and replace it with:

```ts
  const config: GeoChartConfig = {
    chartType: 'geo',
    mapEngine,
    latitude: 'latitude',
    longitude: 'longitude',
    color: 'category',
    size: { key: 'value', min: 4, max: 16 },
    showZoomControl: true,
    showCenterDisplay: true,
    pointOpacity: 0.7,
    tooltip: {
      items: [
        { field: 'category', name: 'Category' },
        { field: 'value', name: 'Value', format: (v) => Number(v).toLocaleString('en-US') },
        { field: 'latitude', name: 'Lat', format: (v) => Number(v).toFixed(2) },
        { field: 'longitude', name: 'Lng', format: (v) => Number(v).toFixed(2) },
      ],
    },
  };
```

- [ ] **Step 2: Start the dev server and verify both engines**

Run: `npm run dev:examples`
Open: http://localhost:3000
Navigate to the `StreamingGeoChart` example.

Verify in the L7 engine:
- Hovering a point shows a tooltip with the 4 rows.
- Tooltip follows the cursor and stays inside the container at edges.
- Tooltip disappears when the cursor leaves a point.
- Tooltip disappears when the cursor leaves the chart entirely.
- Pan/zoom doesn't leave a stale tooltip behind.

Switch the engine to Canvas and repeat the same checks.

Verify theme switching (light/dark) updates the tooltip background/text colors.

Stop the dev server when done.

- [ ] **Step 3: Manually toggle the tooltip off and confirm no leaks**

Temporarily edit the example to set `tooltip: false`, save, refresh the browser, and confirm no tooltip renders on hover. Then revert.

- [ ] **Step 4: Commit**

```bash
git add examples/basic-examples.tsx
git commit -m "docs(examples): demo geo chart tooltip with format helpers"
```

---

## Task 7: Final verification

- [ ] **Step 1: Full test suite**

Run: `npm test`
Expected: PASS (all suites green).

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 3: Lint**

Run: `npm run lint`
Expected: PASS.

- [ ] **Step 4: Build**

Run: `npm run build`
Expected: PASS (dist/index.d.ts contains `GeoTooltipConfig`).

Verify: `grep -c 'GeoTooltipConfig\|GeoTooltipItem' dist/index.d.ts`
Expected: ≥ 2.

- [ ] **Step 5: Push and open PR (only after the user confirms)**

Do not push automatically — pushing and PR creation are user-confirmed actions. When the user gives the go-ahead:

```bash
git push -u origin feature/63-geo-chart-no-tooltip-support-on-point-hover
gh pr create --title "Add tooltip support to geo charts (#63)" --body "$(cat <<'EOF'
## Summary
- Adds opt-in `tooltip` config to `GeoChartConfig` with `items: { field, name?, format? }[]`.
- New shared `geo-tooltip` DOM module owns the floating tooltip for both engines.
- Wired into both the L7 and canvas geo renderers; hover renders, mouseout/leave hides.

Closes #63

## Test plan
- [ ] `npm test` — geo-tooltip unit tests pass
- [ ] L7 engine: hover shows tooltip with formatted values; mouseout hides; pan/zoom leaves no stale node
- [ ] Canvas engine: hit-test picks correct point; tooltip clamps to container edges
- [ ] Theme switch (dark ↔ light) updates tooltip styling
- [ ] `tooltip: false` and `{ items: [] }` both disable rendering

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```

---

## Self-Review Notes

- **Spec coverage:** ✅ Types (Task 1), shared module (Tasks 2–3), L7 wiring (Task 4), canvas wiring (Task 5), exports (Task 1.3), playground demo (Task 6), unit tests (Task 2). Risks called out in the spec (L7 payload shape, hit-test cost) are handled defensively in the code blocks above.
- **Placeholder scan:** No TBDs, no "implement appropriate error handling," no "similar to Task N."
- **Type consistency:** `GeoTooltipItem` / `GeoTooltipConfig` shapes match across Task 1, Task 2 (tests), Task 3 (implementation), Task 4/5 (consumers). `__row` is set in `applyPoints` (Task 4) and read back in the L7 mousemove handler (Task 4). `points[i].row` in canvas (Task 5) matches `useGeoPoints` (Task 4 Step 1).
