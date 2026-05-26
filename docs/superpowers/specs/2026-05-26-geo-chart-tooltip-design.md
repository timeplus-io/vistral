# Geo Chart Tooltip Support

**Issue:** [timeplus-io/vistral#63](https://github.com/timeplus-io/vistral/issues/63)
**Date:** 2026-05-26
**Status:** Approved

## Problem

`GeoChart` and `GeoChartL7` have no tooltip implementation. Hovering points on the map shows nothing, even though the rest of Vistral has rich tooltip support via `TooltipSpec` / `MarkTooltipSpec`. Geo charts are the only Vistral chart family without tooltips, which blocks Axion's "visible columns" control on geo dashboards.

## Goal

Add a tooltip on point hover for both geo rendering engines (`l7` and `canvas`). Tooltip content is caller-controlled via a new `tooltip` config field; when unspecified, no tooltip renders (opt-in).

## Non-goals

- Auto-discovery of "interesting" columns.
- Markdown / JSX content in tooltip cells. `format` returns a string.
- Tooltips for non-point geometries (no polygons or lines exist in geo charts today).
- Pinning / click-to-stick tooltips.

## Design

### 1. Type extension — `src/types/index.ts`

Extend `GeoChartConfig`:

```ts
export interface GeoTooltipItem {
  /** Column name to read from the row. */
  field: string;
  /** Display label. Defaults to `field`. */
  name?: string;
  /** Optional value formatter. Receives the raw cell value, returns a display string. */
  format?: (value: unknown) => string;
}

export interface GeoTooltipConfig {
  /** Columns to show. Order is preserved. */
  items?: GeoTooltipItem[];
}

export interface GeoChartConfig extends ChartConfigBase {
  // ...existing fields
  /**
   * Hover tooltip. Omit or set `false` to disable.
   * When `items` is unspecified, the tooltip is disabled.
   */
  tooltip?: GeoTooltipConfig | false;
}
```

Behavior:
- `tooltip` omitted, `false`, or `{ items: [] }` / `{ items: undefined }` → no tooltip (opt-in).
- `{ items: [{ field, name?, format? }, ...] }` → render exactly those rows in order; label is `name ?? field`; value is `format?.(raw) ?? String(raw ?? '')`.

### 2. Shared tooltip module — `src/charts/geo-tooltip.ts` (new)

A single module owns the floating DOM node, its CSS, positioning, and HTML rendering. Both engines call into it so the visual is identical.

```ts
import type { ColumnDefinition } from '../types';
import type { VistralTheme } from '../types/theme';
import type { GeoTooltipItem } from '../types';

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
): GeoTooltipHandle;
```

Implementation notes:
- Creates a single `<div>` appended to `container` with `position: absolute; pointer-events: none; z-index: 10; display: none;`. Styles from `buildTooltipCss(resolveTheme(theme))`.
- `show()` builds inner HTML as a `<table>` of label/value rows (one `<tr>` per item) and positions the node at `(clientX + 12, clientY + 12)` relative to `container`'s bounding rect, clamped so the tooltip stays inside the container.
- `hide()` sets `display: none` and clears inner HTML so stale content is never visible if `show()` is interrupted.
- `destroy()` removes the node and detaches references. Idempotent.
- Pure module-level helpers; no React. Engines manage lifetime in their own effects.

Row indexing: we already use `findColumnIndex(columns, field)`. Reuse it inside `show()` so unknown fields are silently skipped (consistent with how other charts treat missing columns).

### 3. L7 engine wiring — `src/charts/GeoChartL7.tsx`

- In the scene-init effect, after the layer is added, create the tooltip handle once and store in a ref: `tooltipRef.current = createGeoTooltip(containerRef.current, theme)`.
- Attach `layer.on('mousemove', handler)` and `layer.on('mouseout', handler)`. L7's mousemove event includes the feature object plus pixel coordinates; we read the original row off the feature and call `tooltipRef.current.show(row, columns, items, x, y)`. On mouseout: `hide()`.
- To get the original `unknown[]` row back from the L7 feature, extend `useGeoPoints` to include `row: unknown[]` on each point object, and `applyPoints` to pass it through into the data fed to `layer.setData`. L7 echoes arbitrary fields back in events.
- Cleanup in the scene-effect cleanup: `tooltipRef.current?.destroy()`. Idempotent so Strict Mode double-mount is safe.
- Theme change: if `theme` changes after mount, destroy + recreate the tooltip (cheap; tooltips are stateless between hovers). A separate effect keyed on `theme` handles this.
- If `config.tooltip` is `false` / no items: skip the layer event subscriptions entirely. A `useEffect` keyed on the items array attaches/detaches handlers so toggling at runtime works.

### 4. Canvas engine wiring — `src/charts/GeoChart.tsx` (`GeoChartCanvas`)

- Create the tooltip handle on first canvas mount; store in ref; destroy in the canvas-mount effect cleanup.
- Extend the existing `onMouseMove` handler with hit-testing: when not dragging, iterate `points` (already includes `row: unknown[]`), project each via `latLngToPixel`, and pick the first point whose pixel distance from the cursor is ≤ its rendered radius. If found, `tooltip.show(...)`. If not, `tooltip.hide()`.
- `onMouseLeave` already exists for drag end; also call `tooltip.hide()` there.
- If `config.tooltip` is `false` / no items: skip hit-testing (early return inside the handler).

Hit-test is O(N) per mousemove, same N as the render loop. At `DEFAULT_MAX_ITEMS` (~5k) it's a no-op on modern hardware. If profiling later shows this hurts, we can add a quadtree — out of scope for this PR.

### 5. Public exports — `src/index.ts`

Export `GeoTooltipConfig` and `GeoTooltipItem` so callers (Axion) can type their config builders.

### 6. Playground — `examples/basic-examples.tsx` (or wherever the existing geo example lives)

Update the existing geo example to set `tooltip.items` with a non-trivial column set (e.g. city, country, formatted population) so the manual verification path also serves as a usage demo.

## Testing

**Automated (Vitest)** — `tests/geo-tooltip.test.ts`:
- `createGeoTooltip` appends a node to the container.
- `show()` with empty `items` is a no-op (or hides — pick one and pin it; **hides**).
- `show()` renders one row per item; label respects `name`; value respects `format`.
- `show()` skips unknown fields silently.
- `show()` positions inside container bounds when cursor is near the right/bottom edge.
- `hide()` removes content.
- `destroy()` is idempotent and removes the node.

**Manual** — playground:
- L7: hover points, verify tooltip appears at cursor with correct content, disappears on mouseout, survives pan/zoom, respects theme switch.
- Canvas: same coverage with `mapEngine: 'canvas'`.
- Toggle `tooltip: false` at runtime, confirm no tooltip and no event handler leaks.

## File touchpoints

| File | Change |
|------|--------|
| `src/types/index.ts` | Add `GeoTooltipItem`, `GeoTooltipConfig`; extend `GeoChartConfig.tooltip` |
| `src/charts/geo-tooltip.ts` | **NEW** — shared DOM tooltip module |
| `src/charts/GeoChartL7.tsx` | Wire layer hover events, thread `row` through `useGeoPoints` / `applyPoints` |
| `src/charts/GeoChart.tsx` | Add canvas hit-test in `onMouseMove`; integrate tooltip lifecycle |
| `src/index.ts` | Export new types |
| `examples/basic-examples.tsx` (existing geo example) | Add `tooltip.items` including `name` + `format` |
| `tests/geo-tooltip.test.ts` | **NEW** — unit tests for the tooltip module |

## Risks

- **L7 event payload shape**: We assume L7's mousemove event echoes back arbitrary fields on the source feature. Verified pattern in L7 docs, but if the runtime payload differs (e.g. only echoes flat scalar fields), we'll fall back to indexing into `points[]` by feature index. Add a defensive `if (!event.feature?.row) hide(); return;` so a payload mismatch is a silent miss, not a crash.
- **Canvas hit-test precision**: Rendered point size already accounts for the `size` channel; we hit-test against the same value, so visuals and hit area match.
- **Strict Mode double mount**: Tooltip module's `destroy()` is idempotent. Engine effects already handle Strict Mode (see existing `loadedRef`, container `removeChild` guard).
