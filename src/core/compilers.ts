/**
 * Config Compilers — bridge between legacy chart configs and VistralSpec.
 *
 * These functions convert the existing high-level chart configuration
 * objects (TimeSeriesConfig, BarColumnConfig) into the declarative
 * VistralSpec grammar.
 */

import type { TimeSeriesConfig, BarColumnConfig } from '../types';
import {
  DEFAULT_MAX_ITEMS,
} from '../types/spec';
import type {
  VistralSpec,
  MarkSpec,
  TransformSpec,
  TemporalSpec,
  LabelSpec,
  AxisLabelSpec,
} from '../types/spec';
import type { VistralTheme } from '../types/theme';
import { resolveTheme } from './theme-registry';
import { formatTickNumber, makeNiceTickMethod, type TickState } from './axis-format';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Map the legacy TemporalConfig to a TemporalSpec.
 * Falls back to the given `defaultField` when the config's field is empty.
 */
function mapTemporal(
  temporal: TimeSeriesConfig['temporal'] | BarColumnConfig['temporal'],
  defaultField: string | string[]
): TemporalSpec | undefined {
  if (!temporal) return undefined;
  return {
    mode: temporal.mode,
    field: temporal.field || defaultField,
    range: temporal.range,
  };
}

/**
 * Override the theme's series palette with a per-chart `colors` array.
 * Returns the original theme reference when no colors are provided so the
 * registry's built-in dark/light identity is preserved (callers may rely on it).
 */
function withPaletteOverride(
  theme: string | VistralTheme,
  colors: string[] | undefined
): string | VistralTheme {
  if (!colors || colors.length === 0) return theme;
  const base = resolveTheme(theme);
  return { ...base, palette: colors };
}

function applyUnit(
  s: string,
  unit?: { position: 'left' | 'right'; value: string }
): string {
  if (!unit?.value) return s;
  return unit.position === 'left' ? `${unit.value}${s}` : `${s}${unit.value}`;
}

/**
 * Build an AxisLabelSpec from optional digits / unit / tickLabel.maxChar.
 * Returns undefined when nothing is requested.
 */
function buildAxisLabels(opts: {
  digits?: number;
  unit?: { position: 'left' | 'right'; value: string };
  tickLabel?: { maxChar: number };
}): AxisLabelSpec | undefined {
  const { digits, unit, tickLabel } = opts;
  const hasUnit = !!unit?.value;
  const hasDigits = digits !== undefined;
  const hasMaxChar = !!tickLabel?.maxChar;
  if (!hasUnit && !hasDigits && !hasMaxChar) return undefined;

  const labels: AxisLabelSpec = {};
  if (hasUnit || hasDigits) {
    labels.format = (v: unknown) => {
      const n = hasDigits ? Number(v).toFixed(digits) : String(v);
      return applyUnit(n, unit);
    };
  }
  if (hasMaxChar) {
    labels.maxLength = tickLabel!.maxChar;
  }
  return labels;
}

/**
 * Value-axis labels and ticks.
 *
 * Ticks come from a nice 1/2/5 step (whole numbers only when the chart shows
 * whole numbers), and each label uses as many decimals as the tick step needs,
 * so small ranges never print duplicate labels such as "0, 0, 1, 1".
 * Values from 10,000 up are shortened (15M, 60k). `fractionDigits` still
 * controls data labels and tooltips.
 */
function buildValueAxis(opts: {
  digits?: number;
  unit?: { position: 'left' | 'right'; value: string };
  tickLabel?: { maxChar: number };
}): { labels: AxisLabelSpec; tickMethod: ReturnType<typeof makeNiceTickMethod> } {
  const state: TickState = { step: 0 };
  const integerOnly = opts.digits === 0;
  const tickMethod = makeNiceTickMethod(state, integerOnly);
  const labels: AxisLabelSpec = {
    format: (v: unknown) => {
      const n = Number(v);
      // Before G2 has computed ticks (or when it bypasses the tick method)
      // fall back to the configured precision.
      if (!state.step && opts.digits === undefined) return applyUnit(String(v), opts.unit);
      const step = state.step || Math.pow(10, -(opts.digits ?? 0));
      return applyUnit(formatTickNumber(n, step), opts.unit);
    },
  };
  if (opts.tickLabel?.maxChar) {
    labels.maxLength = opts.tickLabel.maxChar;
  }
  return { labels, tickMethod };
}

/**
 * Build a tooltip valueFormatter that applies digits and/or unit.
 * Returns undefined when neither is configured.
 */
function buildValueFormatter(
  digits: number | undefined,
  unit?: { position: 'left' | 'right'; value: string }
): ((v: unknown) => string) | undefined {
  const hasUnit = !!unit?.value;
  const hasDigits = digits !== undefined;
  if (!hasUnit && !hasDigits) return undefined;
  return (v: unknown) => {
    const n = hasDigits ? Number(v).toFixed(digits) : String(v);
    return applyUnit(n, unit);
  };
}

// ---------------------------------------------------------------------------
// compileTimeSeriesConfig
// ---------------------------------------------------------------------------

/**
 * Compile a `TimeSeriesConfig` into a `VistralSpec`.
 *
 * Mapping summary:
 * - `chartType` -> mark type ('line' | 'area')
 * - `xAxis` / `yAxis` / `color` -> encode channels
 * - `lineStyle: 'curve'` -> style.shape: 'smooth', else 'line'
 * - Always adds style.connect: true
 * - `points: true` -> adds second point mark (tooltip: false)
 * - `dataLabel: true` -> adds label; if showAll is false, selector: 'last'
 * - area + color -> transforms: [{ type: 'stackY' }]
 * - scales.x: time scale with optional mask from xFormat
 * - scales.y: linear, nice, optional domain from yRange
 * - temporal -> maps to TemporalSpec
 * - streaming: { maxItems: config.maxItems ?? DEFAULT_MAX_ITEMS }
 * - axes, legend, theme, animate configured per defaults
 */
export function compileTimeSeriesConfig(
  config: TimeSeriesConfig,
  theme: string | VistralTheme = 'dark'
): VistralSpec {
  const { chartType, xAxis, yAxis, color } = config;
  const digits = config.fractionDigits;

  // -- Primary mark ----------------------------------------------------------
  const mark: MarkSpec = {
    type: chartType, // 'line' | 'area'
    encode: {
      x: xAxis,
      y: yAxis,
      ...(color ? { color } : {}),
    },
    style: {
      connect: true,
      ...(config.chartType === 'line'
        ? { shape: config.lineStyle === 'curve' ? 'smooth' : 'line' }
        : {}),
      ...(config.chartType === 'area' && config.lineStyle === 'curve'
        ? { shape: 'smooth' }
        : {}),
    },
  };

  // Labels
  if (config.dataLabel) {
    const label: LabelSpec = {
      text: digits !== undefined
        ? (datum: Record<string, unknown>) => Number(datum[yAxis]).toFixed(digits)
        : yAxis,
      overlapHide: true,
    };
    if (config.showAll === false) {
      label.selector = 'last';
    }
    mark.labels = [label];
  }

  // Tooltip — mark-level so G2's extractTooltip applies valueFormatter per datum
  const valueFormatter = buildValueFormatter(digits, config.unit);
  if (valueFormatter) {
    mark.tooltip = {
      items: [{ field: yAxis, valueFormatter }],
    } as any;
  }

  // -- Marks array -----------------------------------------------------------
  const marks: MarkSpec[] = [mark];

  if (config.points) {
    marks.push({
      type: 'point',
      encode: {
        x: xAxis,
        y: yAxis,
        ...(color ? { color } : {}),
      },
      tooltip: false,
    });
  }

  // -- Transforms ------------------------------------------------------------
  const transforms: TransformSpec[] = [];
  if (chartType === 'area' && color) {
    transforms.push({ type: 'stackY' });
  }

  // -- Scales ----------------------------------------------------------------
  const xScale: Record<string, unknown> = { type: 'time' };
  if (config.xFormat) {
    xScale.mask = config.xFormat;
  }

  const valueAxis = buildValueAxis({
    digits,
    unit: config.unit,
    tickLabel: config.yTickLabel,
  });
  const yScale: Record<string, unknown> = {
    type: 'linear',
    nice: true,
    tickMethod: valueAxis.tickMethod,
  };
  if (
    config.yRange &&
    config.yRange.min != null &&
    config.yRange.max != null
  ) {
    yScale.domain = [config.yRange.min, config.yRange.max];
  }

  // -- Temporal --------------------------------------------------------------
  // Default to axis-bound sliding window for time series charts
  const temporal = mapTemporal(config.temporal, xAxis)
    ?? { mode: 'axis' as const, field: xAxis, range: 2 };

  // -- Axes ------------------------------------------------------------------
  const gridY = config.gridlines ?? true;

  // -- Legend ----------------------------------------------------------------
  const legend =
    config.legend === false
      ? (false as const)
      : { position: 'bottom' as const, interactive: true };

  // -- Assemble spec ---------------------------------------------------------
  const spec: VistralSpec = {
    marks,
    scales: {
      x: xScale,
      y: yScale,
    },
    ...(transforms.length > 0 ? { transforms } : {}),
    ...(temporal ? { temporal } : {}),
    streaming: { maxItems: config.maxItems ?? DEFAULT_MAX_ITEMS },
    axes: {
      x: { title: config.xTitle || false, grid: false },
      y: {
        title: config.yTitle || false,
        grid: gridY,
        labels: valueAxis.labels,
      },
    },
    legend,
    theme: withPaletteOverride(theme, config.colors),
    animate: false,
  };

  return spec;
}

// ---------------------------------------------------------------------------
// compileBarColumnConfig
// ---------------------------------------------------------------------------

/**
 * Compile a `BarColumnConfig` into a `VistralSpec`.
 *
 * Mapping summary:
 * - mark type is always 'interval'
 * - `chartType 'bar'` -> coordinate: { transforms: [{ type: 'transpose' }] }
 * - `color` set -> transforms: stackY (if groupType==='stack') or dodgeX
 * - `dataLabel: true` -> label with text: yAxis, overlapHide: true
 * - scales: x with padding 0.5, y linear with nice
 * - Same streaming/axes/legend/theme/animate defaults as time series
 */
export function compileBarColumnConfig(
  config: BarColumnConfig,
  theme: string | VistralTheme = 'dark'
): VistralSpec {
  const { xAxis, yAxis, color, chartType } = config;
  const isBar = chartType === 'bar';
  const digits = config.fractionDigits;

  // Standard Mapping:
  // xAxis -> Independent Variable (Category) -> x channel (Band scale)
  // yAxis -> Dependent Variable (Value)    -> y channel (Linear scale)
  //
  // For Bar Charts, we apply 'transpose' to flip the visual axes.

  // -- Primary mark ----------------------------------------------------------
  const mark: MarkSpec = {
    type: 'interval',
    encode: {
      x: xAxis,
      y: yAxis,
      ...(color ? { color } : {}),
    },
  };

  // Labels: Always display the VALUE (yAxis).
  // Single-series and dodged bars put the value just past the end of the bar,
  // so short bars never push their label onto the category axis. Stacked
  // segments keep the value inside and hide it when it does not fit.
  if (config.dataLabel) {
    const stacked = !!color && config.groupType === 'stack';
    mark.labels = [
      {
        text: digits !== undefined
          ? (datum: Record<string, unknown>) => Number(datum[yAxis]).toFixed(digits)
          : yAxis,
        overlapHide: true,
        ...(stacked
          ? { position: 'inside', transform: [{ type: 'overflowHide' }, { type: 'contrastReverse' }] }
          : isBar
            ? { position: 'right', dx: 4, textAlign: 'start' }
            : { position: 'top', dy: -4, textBaseline: 'bottom' }),
      },
    ];
  }

  // Tooltip — mark-level so G2's extractTooltip applies valueFormatter per datum
  const valueFormatter = buildValueFormatter(digits, config.unit);
  if (valueFormatter) {
    mark.tooltip = {
      items: [{ field: yAxis, valueFormatter }],
    } as any;
  }

  // -- Transforms ------------------------------------------------------------
  const transforms: TransformSpec[] = [];
  if (color) {
    transforms.push({
      type: config.groupType === 'stack' ? 'stackY' : 'dodgeX',
    });
  }

  // -- Coordinate ------------------------------------------------------------
  const coordinate = isBar
    ? { transforms: [{ type: 'transpose' }] }
    : undefined;

  // -- Scales ----------------------------------------------------------------
  // G2 Interval Mark expects 'x' to be the discrete (band) axis.
  // We use Transpose for Bar Charts to flip it to the vertical axis.
  const valueAxis = buildValueAxis({
    digits,
    unit: config.unit,
    tickLabel: config.yTickLabel,
  });
  const scales = {
    x: { type: 'band' as const, padding: 0.5 },
    y: { type: 'linear' as const, nice: true, tickMethod: valueAxis.tickMethod },
  };

  // -- Temporal --------------------------------------------------------------
  // Default temporal field is the Category field (xAxis)
  const temporal = mapTemporal(config.temporal, xAxis);

  // -- Axes ------------------------------------------------------------------
  const gridY = config.gridlines ?? true;

  // -- Legend ----------------------------------------------------------------
  const legend =
    config.legend === false
      ? (false as const)
      : { position: 'bottom' as const, interactive: true };

  // -- Assemble spec ---------------------------------------------------------
  const spec: VistralSpec = {
    marks: [mark],
    scales,
    ...(transforms.length > 0 ? { transforms } : {}),
    ...(coordinate ? { coordinate } : {}),
    ...(temporal ? { temporal } : {}),
    streaming: { maxItems: config.maxItems ?? DEFAULT_MAX_ITEMS },
    axes: {
      x: {
        title: config.xTitle || false,
        grid: false,
        ...((): { labels?: AxisLabelSpec } => {
          const labels = buildAxisLabels({ tickLabel: config.xTickLabel });
          return labels ? { labels } : {};
        })(),
      },
      y: {
        title: config.yTitle || false,
        grid: gridY,
        labels: valueAxis.labels,
      },
    },
    legend,
    theme: withPaletteOverride(theme, config.colors),
    animate: false,
  };

  return spec;
}
