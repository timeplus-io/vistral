/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Spec Engine — converts VistralSpec + data into renderable configuration.
 *
 * This module is the heart of the declarative pipeline. It takes a
 * VistralSpec and the current data snapshot and produces transforms,
 * scales, and other derived configuration that downstream renderers
 * (e.g. AntV G2) can consume.
 */

import type {
  VistralSpec,
  TransformSpec,
  MarkSpec,
  LabelSpec,
  AnnotationSpec,
  CoordinateSpec,
  AxesSpec,
  AxisChannelSpec,
  AxisLabelSpec,
  TooltipSpec,
} from '../types/spec';
import { parseDateTime } from '../utils';
import {
  fillBuckets,
  formatTimeFull,
  formatTimeTick,
  inferStep,
  isDateTimeLike,
  isOnGrid,
  labelFormatInterval,
  labelledBuckets,
  middleEllipsis,
  pickLabelInterval,
  timeMaskForSpan,
  toTimestamp,
} from './axis-format';
import { resolveTheme, buildG2ThemeObject, buildTooltipCss } from './theme-registry';
import { deepMerge } from './utils';
import type { VistralTheme } from '../types/theme';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Returns the maximum parsed timestamp across all rows for the given field.
 * If data is empty, returns `Date.now()` as a sensible fallback.
 */
function getMaxTimestamp(
  data: Record<string, unknown>[],
  field: string
): number {
  if (data.length === 0) return Date.now();

  let max = -Infinity;
  for (const row of data) {
    const ts = parseDateTime(row[field]);
    if (ts > max) {
      max = ts;
    }
  }
  return max === -Infinity ? Date.now() : max;
}

// ---------------------------------------------------------------------------
// Temporal transform injection
// ---------------------------------------------------------------------------

/**
 * Analyse the `temporal` section of a VistralSpec and inject the appropriate
 * data transforms (filter / sortBy) at the **front** of the spec's transform
 * pipeline. The original spec is not mutated; a shallow copy is returned.
 *
 * ### Modes
 *
 * - **axis** — sliding time-window.  When `range` is a finite number (minutes),
 *   a `filter` keeping data within `[max - range*60000, max]` is prepended,
 *   followed by a `sortBy` on the temporal field.  When `range` is `'Infinity'`
 *   or `undefined`, only the `sortBy` is injected.
 *
 * - **frame** — snapshot at latest timestamp.  A `filter` keeping only rows
 *   whose temporal field equals the max timestamp is prepended.
 *
 * - **key** — latest-per-key de-duplication using arrival order (last-write-wins).
 *   A `filter` is prepended that keeps only the last-received row object for each
 *   unique key value.  This correctly handles raw streams where multiple rows per
 *   key can share the same timestamp.
 */
export function applyTemporalTransforms(
  spec: VistralSpec,
  data: Record<string, unknown>[]
): VistralSpec {
  const { temporal } = spec;
  if (!temporal) return spec;

  const { mode, field } = temporal;
  const newTransforms: TransformSpec[] = [];

  switch (mode) {
    case 'axis': {
      const { range } = temporal;

      // Inject a time-window filter when range is a finite number.
      if (typeof range === 'number' && range !== Infinity) {
        // Axis mode expects a single time field
        const timeField = Array.isArray(field) ? field[0] : field;
        const maxTs = getMaxTimestamp(data, timeField);
        const windowMs = range * 60_000;
        const minTs = maxTs - windowMs;

        newTransforms.push({
          type: 'filter',
          callback: (d: Record<string, unknown>) => {
            const ts = parseDateTime(d[timeField]);
            return ts >= minTs && ts <= maxTs;
          },
        });
      }

      // Always inject sortBy for axis mode.
      newTransforms.push({
        type: 'sortBy',
        fields: Array.isArray(field) ? field : [field],
      });
      break;
    }

    case 'frame': {
      const timeField = Array.isArray(field) ? field[0] : field;
      const maxTs = getMaxTimestamp(data, timeField);

      newTransforms.push({
        type: 'filter',
        callback: (d: Record<string, unknown>) =>
          parseDateTime(d[timeField]) === maxTs,
      });
      break;
    }

    case 'key': {
      // In 'key' mode, the `field` property represents the categorical Key (e.g. 'server').
      // Use last-write-wins per key (arrival order) and inject a G2 filter that keeps
      // only the winning row objects via reference identity.
      const keyFields = Array.isArray(temporal.field) ? temporal.field : [temporal.field];
      const latestPerKey = new Map<string, Record<string, unknown>>();
      for (const row of data) {
        const key = keyFields.map(f => String(row[f] ?? '')).join('::');
        latestPerKey.set(key, row); // last write wins = most recently received
      }
      const winningRows = new Set(latestPerKey.values());

      newTransforms.push({
        type: 'filter',
        callback: (d: Record<string, unknown>) => winningRows.has(d),
      });
      break;
    }
  }

  if (newTransforms.length === 0) return spec;

  // Prepend temporal transforms before any existing transforms.
  const existingTransforms = spec.transforms ?? [];
  return {
    ...spec,
    transforms: [...newTransforms, ...existingTransforms],
  };
}

// ---------------------------------------------------------------------------
// G2 Spec Translation
// ---------------------------------------------------------------------------

/**
 * Translate a CoordinateSpec to G2 format.
 * Renames `transforms` to `transform`.
 */
function translateCoordinate(
  coord: CoordinateSpec
): Record<string, any> {
  const { transforms, ...rest } = coord;
  const result: Record<string, any> = { ...rest };
  if (transforms) {
    result.transform = transforms;
  }
  return result;
}

/**
 * Compose an axis label formatter from optional `format` and `maxLength`.
 * Truncation runs after formatting and appends an ellipsis when applied.
 */
function composeLabelFormatter(
  format: AxisLabelSpec['format'],
  maxLength: number | undefined
): (value: unknown) => string {
  return (value: unknown) => {
    let s: string;
    if (typeof format === 'function') {
      s = format(value);
    } else if (typeof format === 'string') {
      s = format;
    } else {
      s = value == null ? '' : String(value);
    }
    if (maxLength !== undefined && s.length > maxLength) {
      return middleEllipsis(s, maxLength);
    }
    return s;
  };
}

/**
 * Translate an AxisChannelSpec to G2 axis channel format.
 */
function translateAxisChannel(
  axis: AxisChannelSpec,
  colors: Record<string, string>
): Record<string, any> {
  const result: Record<string, any> = {};

  if (axis.title !== undefined) {
    result.title = axis.title;
    result.titleFill = colors.text;
    result.titleFillOpacity = 1;
  }
  if (axis.grid !== undefined) {
    result.grid = axis.grid;
    result.gridStroke = colors.gridline;
    result.gridStrokeOpacity = 1;
  }
  if (axis.line !== undefined) {
    result.line = axis.line;
    result.lineStroke = colors.line;
    result.lineStrokeOpacity = 1;
  }

  // Force tick visibility and color
  result.tick = true;
  result.tickStroke = colors.line;
  result.tickStrokeOpacity = 1;

  // Force label color
  result.labelFill = colors.text;
  result.labelFillOpacity = 1;

  if (axis.labels) {
    const { format, maxLength, rotate } = axis.labels;
    if (maxLength === undefined) {
      // Pass format through unchanged so G2 still treats string formats as time masks.
      if (format !== undefined) {
        result.labelFormatter = format;
      }
    } else {
      result.labelFormatter = composeLabelFormatter(format, maxLength);
    }
    if (rotate !== undefined) {
      result.labelTransform = [{ type: 'rotate', angle: rotate }];
    }
  }

  return result;
}

/**
 * Translate a TooltipSpec to G2 tooltip format.
 * Renames `items[].format` to `items[].valueFormatter` to match G2's API.
 */
function translateTooltip(
  tooltip: TooltipSpec
): Record<string, any> {
  const result: Record<string, any> = {};

  if (tooltip.title !== undefined) {
    result.title = tooltip.title;
  }

  if (tooltip.items) {
    result.items = tooltip.items.map(({ format, ...rest }) => {
      const item: Record<string, any> = { ...rest };
      if (format !== undefined) {
        item.valueFormatter = format;
      }
      return item;
    });
  }

  return result;
}

/**
 * Recursively merge `overrides` on top of `target`.
 * - Plain objects: keys are merged recursively (overrides win at leaf).
 * - Arrays: the overrides array replaces the target array entirely.
 * - Primitives / functions: the overrides value replaces the target value.
 * The target is never mutated; a new object is returned.
 */
export { deepMerge } from './utils';

/**
 * Translate AxesSpec to G2 axis format.
 */
function translateAxes(
  axes: AxesSpec,
  theme: VistralTheme
): Record<string, any> {
  const result: Record<string, any> = {};
  const colors = {
    text:     theme.axis?.label?.color ?? '#E5E5E5',
    gridline: theme.axis?.grid?.color  ?? '#374151',
    line:     theme.axis?.line?.color  ?? '#6B7280',
  };

  for (const channel of ['x', 'y'] as const) {
    const value = axes[channel];
    if (value === undefined) continue;
    if (value === false) {
      result[channel] = false;
    } else {
      result[channel] = translateAxisChannel(value, colors);
    }
  }

  return result;
}

/**
 * Translate a LabelSpec to G2 label format.
 * Converts `overlapHide` to `transform: [{ type: 'overlapHide' }]`.
 */
function translateLabel(
  label: LabelSpec
): Record<string, any> {
  const { overlapHide, ...rest } = label;
  const result: Record<string, any> = { ...rest };

  if (overlapHide) {
    result.transform = [{ type: 'overlapHide' }];
  }

  return result;
}

/**
 * Translate an AnnotationSpec to a G2 child entry.
 */
function translateAnnotation(
  annotation: AnnotationSpec
): Record<string, any> {
  const child: Record<string, any> = {
    type: annotation.type,
  };

  if (annotation.encode) {
    child.encode = annotation.encode;
  }
  if (annotation.style) {
    child.style = annotation.style;
  }
  if (annotation.value !== undefined) {
    child.data = [annotation.value];
  }
  if (annotation.label !== undefined) {
    child.labels = [{ text: annotation.label }];
  }

  return child;
}

/**
 * Translate a single MarkSpec to a G2 child entry.
 */
function translateMark(
  mark: MarkSpec,
  spec: VistralSpec
): Record<string, any> {
  const child: Record<string, any> = {
    type: mark.type,
  };

  // Encode
  if (mark.encode) {
    child.encode = { ...mark.encode };
  }

  // Scale: merge top-level scales with per-mark scales (per-mark wins)
  const topScales = spec.scales ?? {};
  const markScales = mark.scales ?? {};
  const mergedScales = { ...topScales, ...markScales };

  // --- Interval Mark Safety ---
  // If the mark is 'interval' (bar/column), G2 strictly requires a 'band' scale
  // for the categorical axis to calculate bandwidth. 'ordinal' (point) scales cause crashes.
  if (mark.type === 'interval') {
    // Detect which axis is likely categorical (band).
    // Usually X for column chart, Y for bar chart.
    // Heuristic: check if the scale type is explicitly 'ordinal'.
    for (const channel in mergedScales) {
      // eslint-disable-next-line no-prototype-builtins
      if (mergedScales.hasOwnProperty(channel)) {
        const sc = mergedScales[channel];
        if (sc?.type === 'ordinal') {
          // Coerce to 'band'
          mergedScales[channel] = { ...sc, type: 'band' };
        }
      }
    }
  }

  if (Object.keys(mergedScales).length > 0) {
    child.scale = mergedScales;
  }

  // Transforms: prepend top-level transforms before mark transforms
  const topTransforms = spec.transforms ?? [];
  const markTransforms = mark.transforms ?? [];
  const allTransforms = [...topTransforms, ...markTransforms];
  if (allTransforms.length > 0) {
    child.transform = allTransforms;
  }

  // Style
  if (mark.style) {
    child.style = mark.style;
  }

  // Labels
  if (mark.labels) {
    child.labels = mark.labels.map(translateLabel);
  }

  // Tooltip
  if (mark.tooltip !== undefined) {
    child.tooltip = mark.tooltip === false ? false : mark.tooltip;
  }

  // Animate: per-mark overrides top-level
  const animate = mark.animate ?? spec.animate;
  if (animate !== undefined) {
    child.animate = animate;
  }

  return child;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Translate a VistralSpec into a G2-compatible options object.
 *
 * This is a **pure function** — no G2 imports, no DOM access, no side effects.
 * It produces a plain object that can be handed to `chart.options(result)`.
 */
export function translateToG2Spec(
  spec: VistralSpec,
  resolvedTheme?: VistralTheme
): Record<string, any> {
  // resolvedTheme should always be provided by buildG2Options (which resolves once).
  // The fallback resolveTheme(spec.theme) below is a safety net for direct callers only.
  const g2: Record<string, any> = {
    type: 'view',
  };

  // Pre-analysis for Horizontal Bar Chart (Interval with X=Continuous, Y=Discrete)
  let shouldSwapAxes = false;
  if (!spec.coordinate) {
    const topScales = spec.scales ?? {};
    for (const mark of spec.marks) {
      if (mark.type === 'interval') {
        const markScales = mark.scales ?? {};
        const mergedScales = { ...topScales, ...markScales };

        const xScaleType = mergedScales.x?.type || 'linear';
        const yScaleType = mergedScales.y?.type || 'linear';

        const isXContinuous = ['linear', 'time', 'log', 'pow', 'sqrt'].includes(xScaleType);
        // check 'ordinal' too because we coerce it later, but here we detect intent
        const isYDiscrete = ['band', 'ordinal', 'point'].includes(yScaleType);

        if (isXContinuous && isYDiscrete) {
          shouldSwapAxes = true;
          break;
        }
      }
    }
  }

  // Coordinate
  if (spec.coordinate) {
    g2.coordinate = translateCoordinate(spec.coordinate);
  } else if (shouldSwapAxes) {
    g2.coordinate = { transform: [{ type: 'transpose' }] };
  }

  // Axes
  if (spec.axes) {
    // If swapping axes, we must swap the axis configuration too
    const effectiveAxes = shouldSwapAxes
      ? { ...spec.axes, x: spec.axes.y, y: spec.axes.x }
      : spec.axes;
    g2.axis = translateAxes(effectiveAxes, resolvedTheme ?? resolveTheme(spec.theme));
  }

  // Legend
  if (spec.legend !== undefined) {
    if (spec.legend === false) {
      g2.legend = false;
    } else {
      const thm = resolvedTheme ?? resolveTheme(spec.theme);
      const colors = {
        text: thm.legend?.label?.color ?? thm.axis?.label?.color ?? '#E5E5E5',
      };
      g2.legend = {
        color: {
          position: spec.legend.position,
          interactive: spec.legend.interactive === true ? true : undefined,
          // Explicitly inject colors to override G2 defaults/dimming
          itemLabelFill: colors.text,
          itemLabelFillOpacity: 1,
          itemNameFill: colors.text,
          itemNameFillOpacity: 1,
          titleFill: colors.text,
          titleFillOpacity: 1,
          // G2 5.0+ specific style overrides
          itemLabel: {
            fill: colors.text,
            fillOpacity: 1,
            fontSize: 12,
          },
          itemName: {
            fill: colors.text,
            fillOpacity: 1,
            fontSize: 12,
          },
        },
      };
    }
  }

  // Interactions: array → object map
  if (spec.interactions) {
    const interaction: Record<string, any> = {};
    for (const { type, ...options } of spec.interactions) {
      interaction[type] = options;
    }
    g2.interaction = interaction;
  }

  // Tooltip
  if (spec.tooltip !== undefined) {
    g2.tooltip = spec.tooltip === false ? false : translateTooltip(spec.tooltip);
  }

  // Children: marks + annotations
  const children: Record<string, any>[] = spec.marks.map((mark) => {
    // If we are swapping axes, we need to swap the mark's encoding and scales 
    // BEFORE passing to translateMark (or inside it).
    // Let's create a "swapped" mark definition to pass down.
    if (shouldSwapAxes && mark.type === 'interval') {
      const swappedMark = { ...mark };

      // Swap Encodes
      if (mark.encode) {
        swappedMark.encode = { ...mark.encode };
        const oldX = swappedMark.encode.x;
        const oldY = swappedMark.encode.y;
        if (oldX) swappedMark.encode.y = oldX; else delete swappedMark.encode.y;
        if (oldY) swappedMark.encode.x = oldY; else delete swappedMark.encode.x;
      }

      // Swap Scales
      if (mark.scales) {
        swappedMark.scales = { ...mark.scales };
        const oldX = swappedMark.scales.x;
        const oldY = swappedMark.scales.y;
        if (oldX) swappedMark.scales.y = oldX; else delete swappedMark.scales.y;
        if (oldY) swappedMark.scales.x = oldY; else delete swappedMark.scales.x;
      }

      // Note: top-level scales also need swapping but `translateMark` retrieves them from `spec.scales`.
      // We need `translateMark` to use SWAPPED top-level scales.
      // So we pass a "virtual spec" to translateMark.
      const swappedSpec = { ...spec };
      if (spec.scales) {
        swappedSpec.scales = { ...spec.scales };
        const oldX = swappedSpec.scales.x;
        const oldY = swappedSpec.scales.y;
        if (oldX) swappedSpec.scales.y = oldX; else delete swappedSpec.scales.y;
        if (oldY) swappedSpec.scales.x = oldY; else delete swappedSpec.scales.x;
      }

      return translateMark(swappedMark, swappedSpec);
    }

    return translateMark(mark, spec);
  });

  if (spec.annotations) {
    for (const annotation of spec.annotations) {
      children.push(translateAnnotation(annotation));
    }
  }

  g2.children = children;

  return g2;
}

// ---------------------------------------------------------------------------
// Temporal data filtering (in JavaScript)
// ---------------------------------------------------------------------------

/**
 * Apply temporal filtering and sorting to data **in JavaScript** rather than
 * relying on G2 data transforms.  This is the preferred approach for the
 * declarative `chart.options()` API because G2 mark-level `transform` is
 * intended for visual transforms (stackY, dodgeX, …) — not data filtering.
 *
 * Returns a new array; the input is never mutated.
 */
export function filterDataByTemporal(
  spec: VistralSpec,
  data: Record<string, unknown>[]
): Record<string, unknown>[] {
  const { temporal } = spec;
  if (!temporal) return data;
  // Note: We no longer return early for empty data, as we want to support fixed ranges

  const { mode, field } = temporal;
  let result = data;

  switch (mode) {
    case 'axis': {
      const { range } = temporal;

      // Time-window filter
      if (typeof range === 'number' && range !== Infinity && data.length > 0) {
        const timeField = Array.isArray(field) ? field[0] : field;
        const maxTs = getMaxTimestamp(data, timeField);
        const windowMs = range * 60_000;
        const minTs = maxTs - windowMs;

        result = result.filter((d) => {
          const ts = parseDateTime(d[timeField]);
          return ts >= minTs && ts <= maxTs;
        });
      }

      // Sort by temporal field (only if we have data)
      if (result.length > 0) {
        const sortField = Array.isArray(field) ? field[0] : field;
        result = [...result].sort(
          (a, b) => parseDateTime(a[sortField]) - parseDateTime(b[sortField])
        );
      }
      break;
    }

    case 'frame': {
      const timeField = Array.isArray(field) ? field[0] : field;
      const maxTs = getMaxTimestamp(data, timeField);
      result = result.filter((d) => parseDateTime(d[timeField]) === maxTs);
      break;
    }

    case 'key': {
      // In 'key' mode, the `field` property represents the categorical Key (e.g. 'server').
      // Use last-write-wins: iterate rows in arrival order; the last row for each key
      // is the "latest" regardless of timestamp.  This correctly handles raw streams
      // where multiple rows per key can share the same timestamp.
      const keyFields = Array.isArray(temporal.field) ? temporal.field : [temporal.field];
      const latestPerKey = new Map<string, Record<string, unknown>>();
      for (const row of data) {
        const key = keyFields.map(f => String(row[f] ?? '')).join('::');
        latestPerKey.set(key, row); // last write wins = most recently received
      }
      result = [...latestPerKey.values()];
      break;
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Pipeline helpers
// ---------------------------------------------------------------------------

/**
 * Collect the set of data-field names that are encoded to a channel whose
 * scale `type` is `'time'`.  G2 needs Date objects (or epoch numbers) for
 * time scales — raw ISO strings are not parsed automatically.
 */
function collectTimeFields(spec: VistralSpec): Set<string> {
  const timeFields = new Set<string>();
  const topScales: Record<string, any> = spec.scales ?? {};

  for (const mark of spec.marks) {
    const markScales: Record<string, any> = mark.scales ?? {};
    const merged = { ...topScales, ...markScales };

    for (const [channel, scaleConfig] of Object.entries(merged)) {
      if (scaleConfig?.type === 'time') {
        const fieldName = mark.encode?.[channel];
        if (typeof fieldName === 'string') {
          timeFields.add(fieldName);
        }
      }
    }
  }

  // The temporal field is usually a date...
  // BUT if it is encoded to a 'band' scale (e.g. in a Bar Chart), 
  // we must NOT convert it to a Date object, otherwise G2 will override the band scale with a time scale.
  if (spec.temporal?.field) {
    // In 'key' mode, the fields is the KEY, not the time.
    if (spec.temporal.mode === 'key') {
      return timeFields;
    }

    const fields = Array.isArray(spec.temporal.field) ? spec.temporal.field : [spec.temporal.field];
    let isBand = false;

    for (const mark of spec.marks) {
      const markScales: Record<string, any> = mark.scales ?? {};
      const merged = { ...topScales, ...markScales };

      for (const [channel, encodedField] of Object.entries(mark.encode ?? {})) {
        if (fields.includes(encodedField as string)) {
          const type = merged[channel]?.type;
          if (type === 'band') {
            isBand = true;
          }
        }
      }
    }

    if (!isBand) {
      fields.forEach(f => timeFields.add(f));
    }
  }

  return timeFields;
}

/**
 * If any area or line mark uses a `color` encoding (multi-series), return the
 * field name so the pipeline can apply a stable secondary sort.  This prevents
 * the visual stacking order from flipping when series values cross each other.
 */
function getSeriesFieldForStableSort(spec: VistralSpec): string | null {
  for (const mark of spec.marks) {
    if ((mark.type === 'area' || mark.type === 'line') && mark.encode?.color) {
      const colorField = mark.encode.color;
      if (typeof colorField === 'string') return colorField;
    }
  }
  return null;
}

/**
 * Find the time/x field from the spec — either from temporal config or from
 * the first mark's x encoding that uses a time scale.
 */
function getTimeFieldFromSpec(spec: VistralSpec): string | null {
  // 1. From temporal config
  if (spec.temporal?.field) {
    const f = spec.temporal.field;
    return Array.isArray(f) ? f[0] : f;
  }
  // 2. From marks' x encoding with time scale
  const topScales: Record<string, any> = spec.scales ?? {};
  for (const mark of spec.marks) {
    const markScales: Record<string, any> = mark.scales ?? {};
    const merged = { ...topScales, ...markScales };
    if (merged.x?.type === 'time' && typeof mark.encode?.x === 'string') {
      return mark.encode.x;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------

/**
 * Main pipeline — combines temporal data filtering, G2 spec translation, and
 * theme application into a single G2-ready options object.
 *
 * 1. `filterDataByTemporal(spec, data)` — filter/sort data in JavaScript
 * 2. `resolveTheme(spec.theme)` — resolve theme name/object to full VistralTheme
 * 3. `translateToG2Spec(spec, resolvedTheme)` — produce G2 options with theme colors
 * 4. `buildG2ThemeObject(resolvedTheme)` — attach G2 theme + inject tooltip CSS
 * 5. Attach filtered data + sliding time domain to each child mark
 * 6. `deepMerge(g2Overrides)` — user overrides win at every leaf
 *
 * The returned object is ready for `chart.options(result)`.
 */
export function buildG2Options(
  spec: VistralSpec,
  data: Record<string, unknown>[]
): Record<string, any> {
  // Filter/sort data in JS — do NOT inject temporal transforms into G2
  let filteredData = filterDataByTemporal(spec, data);

  // --- Stable sort by color/series field for area/line marks -----------------
  // For stacked or overlapping area/line charts with a color encoding, the
  // data rows within each time group must be in a consistent order.  Without
  // this, the visual stacking order flips when series values cross each other.
  const seriesField = getSeriesFieldForStableSort(spec);
  if (seriesField && filteredData.length > 0) {
    // Find the time/x field for the primary sort key
    const timeField = getTimeFieldFromSpec(spec);
    if (timeField) {
      // Combined sort: primary by time, secondary by series (stable)
      filteredData = [...filteredData].sort((a, b) => {
        const ta = parseDateTime(a[timeField]);
        const tb = parseDateTime(b[timeField]);
        if (ta !== tb) return ta - tb;
        // Same time — sort by series name for consistent stack order
        const sa = String(a[seriesField] ?? '');
        const sb = String(b[seriesField] ?? '');
        return sa < sb ? -1 : sa > sb ? 1 : 0;
      });
    } else {
      // No time field — just sort by series for consistent order
      filteredData = [...filteredData].sort((a, b) => {
        const sa = String(a[seriesField] ?? '');
        const sb = String(b[seriesField] ?? '');
        return sa < sb ? -1 : sa > sb ? 1 : 0;
      });
    }
  }

  // --- Convert time-scale fields to Date objects ----------------------------
  // G2's time scale cannot parse ISO 8601 strings directly; it needs Date
  // objects (or epoch numbers).  Collect every data field that is encoded to a
  // channel whose scale `type` is `'time'` and convert those field values.
  const timeFields = collectTimeFields(spec);
  if (timeFields.size > 0 && filteredData.length > 0) {
    filteredData = filteredData.map((row) => {
      const newRow = { ...row };
      for (const f of timeFields) {
        if (newRow[f] !== undefined) {
          newRow[f] = new Date(parseDateTime(newRow[f]));
        }
      }
      return newRow;
    });
  }

  // Translate spec to G2 (only visual transforms like stackY/dodgeX reach G2)
  const resolvedTheme = resolveTheme(spec.theme);
  const g2Spec = translateToG2Spec(spec, resolvedTheme);
  g2Spec.theme = buildG2ThemeObject(resolvedTheme);

  // Inject tooltip CSS into interaction config
  const tooltipCss = buildTooltipCss(resolvedTheme);
  const existingInteraction = (g2Spec.interaction as Record<string, unknown>) ?? {};
  const existingTooltip = (existingInteraction.tooltip as Record<string, unknown>) ?? {};
  g2Spec.interaction = {
    ...existingInteraction,
    tooltip: {
      ...existingTooltip,
      mount: typeof document !== 'undefined' ? document.body : undefined,
      css: { ...(existingTooltip.css as Record<string, unknown> | undefined), '.g2-tooltip': tooltipCss },
    },
  };

  // Attach filtered data at the view level.  Child marks inherit from the
  // view; annotations that already carry their own `data` (set by
  // translateAnnotation) keep it — G2 lets child-level data override.
  g2Spec.data = filteredData;

  // --- Axis-mode temporal: set sliding time domain on appropriate scale ---
  // This makes the axis scroll forward as new data arrives.
  if (spec.temporal?.mode === 'axis') {
    const field = spec.temporal.field;
    const timeField = Array.isArray(field) ? field[0] : field;
    const range = spec.temporal.range;

    // Always anchor the right edge to "now" so the chart shows a live
    // sliding window.  When data is sparse or absent the axis still spans
    // the full configured range and new points appear on the right.
    const dataMaxTs = filteredData.length > 0
      ? getMaxTimestamp(filteredData, timeField)
      : Date.now();
    const maxTs = Math.max(dataMaxTs, Date.now());

    let minTs: number;
    if (typeof range === 'number' && range !== Infinity) {
      // Fixed-width sliding window — always show the full range
      minTs = maxTs - range * 60_000;
    } else {
      // No finite range — span from the earliest data point (or 2 min default)
      if (filteredData.length > 0) {
        minTs = maxTs;
        for (const row of filteredData) {
          const ts = parseDateTime(row[timeField]);
          if (ts < minTs) minTs = ts;
        }
      } else {
        minTs = maxTs - 2 * 60_000; // 2-minute default
      }
    }

    // Auto-detect a suitable time format mask
    // Check both axes for mask config, though usually it's on the temporal axis
    const xMask = (spec.scales?.x as Record<string, unknown> | undefined)?.mask;
    const yMask = (spec.scales?.y as Record<string, unknown> | undefined)?.mask;
    const mask = (xMask || yMask) as string | undefined ?? timeMaskForSpan(minTs, maxTs);

    if (g2Spec.children) {
      for (const child of g2Spec.children) {
        if (!child.scale) child.scale = {};

        // Interval marks (bars) usually require a 'band' scale for width calculation.
        // Forcing 'time' scale can cause internal G2 crashes (getBandWidth error).
        // Since data is already filtered by time, we can skip enforcing time scale here.
        if (child.type === 'interval') {
          continue;
        }

        // Find which channel is using the temporal field
        let targetChannel: 'x' | 'y' | null = null;

        // Check local encode first
        if (child.encode) {
          if (child.encode.x === timeField) targetChannel = 'x';
          else if (child.encode.y === timeField) targetChannel = 'y';
        }

        // If not found in local mark, could rely on defaults but Vistral requires explicit encode usually.
        // If we found a target channel, update its scale.
        if (targetChannel) {
          // Don't override an explicit 'band' scale with 'time'
          const existingType = child.scale[targetChannel]?.type || (spec.scales?.[targetChannel] as any)?.type;
          if (existingType === 'band') {
            continue;
          }

          child.scale[targetChannel] = {
            ...(child.scale[targetChannel] ?? {}),
            type: 'time',
            domainMin: new Date(minTs),
            domainMax: new Date(maxTs),
            mask,
          };
        }
      }
    }
  }

  applyTimeBandAxis(g2Spec);
  applyOutsideLabelHeadroom(g2Spec);

  if (spec.g2Overrides) {
    return deepMerge(g2Spec, spec.g2Overrides);
  }

  return g2Spec;
}

/**
 * Value labels drawn past the end of a bar need room inside the plot, or the
 * longest bar's label is clipped. Extend the value domain by about 12% (the
 * nice tick method then rounds it up to the next tick).
 */
function applyOutsideLabelHeadroom(g2Spec: Record<string, any>): void {
  const data = g2Spec.data as Record<string, unknown>[] | undefined;
  if (!Array.isArray(data) || data.length === 0 || !Array.isArray(g2Spec.children)) return;
  for (const child of g2Spec.children) {
    if (child.type !== 'interval' || !Array.isArray(child.labels)) continue;
    const outside = child.labels.some((l: Record<string, unknown>) => l.position === 'right' || l.position === 'top');
    const yField = child.encode?.y;
    if (!outside || typeof yField !== 'string') continue;
    if (child.scale?.y?.domain || child.scale?.y?.domainMax !== undefined) continue;
    let max = -Infinity;
    for (const row of data) {
      const v = Number(row[yField]);
      if (Number.isFinite(v) && v > max) max = v;
    }
    if (!(max > 0)) continue;
    child.scale = { ...(child.scale ?? {}), y: { ...(child.scale?.y ?? {}), domainMax: max * 1.12 } };
  }
}

/**
 * Bar/column charts keep a band (category) x scale, which G2 needs for bar
 * widths. When the category values are timestamps, a plain band axis hides
 * empty periods, repeats the date on every label and rotates crowded labels.
 * This pass turns such an axis into a time-aware one:
 *
 * - the domain lists every bucket between the first and last timestamp, so
 *   gaps keep their width;
 * - labels appear only on round time boundaries (about 8 at most), show the
 *   time of day, and add the date on the first label and when the day changes;
 * - the tooltip title shows the full bucket time.
 *
 * Timestamps with uneven gaps (raw event times) are left as plain categories:
 * a band axis gives every bar the same width, so round time labels would not
 * describe where the bars are.
 */
function applyTimeBandAxis(g2Spec: Record<string, any>): void {
  const data = g2Spec.data as Record<string, unknown>[] | undefined;
  if (!Array.isArray(data) || data.length === 0 || !Array.isArray(g2Spec.children)) return;

  for (const child of g2Spec.children) {
    if (child.type !== 'interval') continue;
    const field = child.encode?.x;
    if (typeof field !== 'string') continue;
    const scaleType = child.scale?.x?.type;
    if (scaleType && scaleType !== 'band') continue;
    if (Array.isArray(child.scale?.x?.domain)) continue;

    const values = data.map((row) => row[field]);
    if (!isDateTimeLike(values)) continue;

    const unique = Array.from(new Set(values.map(toTimestamp).filter((t) => !Number.isNaN(t)))).sort(
      (a, b) => a - b
    );
    const step = inferStep(unique);
    if (!isOnGrid(unique, step)) continue;
    const buckets = fillBuckets(unique, step);

    // Use epoch numbers as band keys so filled buckets and data rows match.
    g2Spec.data = (g2Spec.data as Record<string, unknown>[]).map((row) => {
      const t = toTimestamp(row[field]);
      return Number.isNaN(t) ? row : { ...row, [field]: t };
    });

    const interval = pickLabelInterval(buckets, step);
    const labelled = labelledBuckets(buckets, interval);
    const ordered = buckets.filter((t) => labelled.has(t));
    const formatInterval = labelFormatInterval(ordered, interval);
    const labelText = new Map<number, string>();
    ordered.forEach((t, i) => labelText.set(t, formatTimeTick(t, ordered[i - 1], formatInterval)));

    child.scale = {
      ...(child.scale ?? {}),
      x: { ...(child.scale?.x ?? {}), type: 'band', domain: buckets },
    };

    g2Spec.axis = g2Spec.axis ?? {};
    // G2 axes follow the channel, so this is the x axis even when a
    // horizontal bar chart draws it vertically.
    const axisKey = 'x';
    const axis = g2Spec.axis[axisKey] === false ? false : { ...(g2Spec.axis[axisKey] ?? {}) };
    if (axis !== false) {
      axis.labelFormatter = (v: unknown) => labelText.get(Number(v)) ?? '';
      axis.tickFilter = (v: unknown) => labelText.has(Number(v));
      axis.labelAutoRotate = false;
      axis.labelAutoHide = false;
      axis.labelAutoEllipsis = false;
      g2Spec.axis[axisKey] = axis;
    }

    const tooltip = child.tooltip === false ? false : { ...(child.tooltip ?? {}) };
    if (tooltip !== false && tooltip.title === undefined) {
      tooltip.title = (d: Record<string, unknown>) => formatTimeFull(Number(d[field]), step);
      child.tooltip = tooltip;
    }
  }
}
