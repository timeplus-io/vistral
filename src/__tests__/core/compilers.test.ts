
import { describe, it, expect } from 'vitest';
import { compileTimeSeriesConfig, compileBarColumnConfig } from '../../core/compilers';
import { DEFAULT_MAX_ITEMS } from '../../types/spec';
import type { TimeSeriesConfig, BarColumnConfig } from '../../types';

describe('compileTimeSeriesConfig', () => {
  const baseConfig: TimeSeriesConfig = {
    chartType: 'line',
    xAxis: 'timestamp',
    yAxis: 'value',
  };

  it('should produce a line mark from line chartType', () => {
    const spec = compileTimeSeriesConfig(baseConfig);
    expect(spec.marks[0].type).toBe('line');
  });

  it('should produce an area mark from area chartType', () => {
    const spec = compileTimeSeriesConfig({ ...baseConfig, chartType: 'area' });
    expect(spec.marks[0].type).toBe('area');
  });

  it('should encode color when color field is set', () => {
    const spec = compileTimeSeriesConfig({ ...baseConfig, color: 'series' });
    expect(spec.marks[0].encode?.color).toBe('series');
  });

  it('should add a point mark when points is true', () => {
    const spec = compileTimeSeriesConfig({ ...baseConfig, points: true });
    expect(spec.marks[1].type).toBe('point');
  });

  it('should add stackY transform for area with color', () => {
    const spec = compileTimeSeriesConfig({
      ...baseConfig,
      chartType: 'area',
      color: 'series',
    });
    // Updated expectation: stackY should include orderBy
    expect(spec.transforms).toEqual([{ type: 'stackY' }]);
  });

  it('should set correct default shape for area chart', () => {
    const spec = compileTimeSeriesConfig({ ...baseConfig, chartType: 'area' });
    expect(spec.marks[0].type).toBe('area');
    // Area chart should generally NOT have a shape set unless 'smooth' is requested
    // If it's undefined, G2 defaults correctly to 'area'.
    expect(spec.marks[0].style?.shape).toBeUndefined();
  });

  it('should set smooth shape for area chart when curve style requested', () => {
    const spec = compileTimeSeriesConfig({ ...baseConfig, chartType: 'area', lineStyle: 'curve' });
    expect(spec.marks[0].style?.shape).toBe('smooth');
  });

  it('should set line shape for line chart', () => {
    const spec = compileTimeSeriesConfig({ ...baseConfig, chartType: 'line' });
    expect(spec.marks[0].style?.shape).toBe('line');
  });

  it('should set time scale for x', () => {
    const spec = compileTimeSeriesConfig(baseConfig);
    expect(spec.scales?.x?.type).toBe('time');
  });

  it('should map temporal config', () => {
    const config: TimeSeriesConfig = {
      ...baseConfig,
      temporal: { mode: 'axis', field: 'timestamp', range: 5 },
    };
    const spec = compileTimeSeriesConfig(config);
    expect(spec.temporal?.mode).toBe('axis');
    expect(spec.temporal?.field).toBe('timestamp');
    expect(spec.temporal?.range).toBe(5);
  });

  it('should use xAxis as temporal field when temporal.field is not set', () => {
    const config: TimeSeriesConfig = {
      ...baseConfig,
      temporal: { mode: 'axis', field: '', range: 5 },
    };
    const spec = compileTimeSeriesConfig(config);
    expect(spec.temporal?.field).toBe('timestamp');
  });

  it('should produce smooth shape for curve lineStyle', () => {
    const spec = compileTimeSeriesConfig({ ...baseConfig, lineStyle: 'curve' });
    expect(spec.marks[0].style?.shape).toBe('smooth');
  });

  it('should produce line shape for straight lineStyle', () => {
    const spec = compileTimeSeriesConfig({ ...baseConfig, lineStyle: 'straight' });
    expect(spec.marks[0].style?.shape).toBe('line');
  });

  it('should set legend to false when legend is false', () => {
    const spec = compileTimeSeriesConfig({ ...baseConfig, legend: false });
    expect(spec.legend).toBe(false);
  });

  it('should set legend with position and interactive when legend is not false', () => {
    const spec = compileTimeSeriesConfig(baseConfig);
    expect(spec.legend).toMatchObject({
      position: 'bottom',
      interactive: true,
    });
  });

  it('should set y domain from yRange when both min and max are set', () => {
    const spec = compileTimeSeriesConfig({
      ...baseConfig,
      yRange: { min: 0, max: 100 },
    });
    expect(spec.scales?.y?.domain).toEqual([0, 100]);
  });

  it('should not set y domain when yRange values are null', () => {
    const spec = compileTimeSeriesConfig({
      ...baseConfig,
      yRange: { min: null, max: null },
    });
    expect(spec.scales?.y?.domain).toBeUndefined();
  });

  it('should add label when dataLabel is true', () => {
    const spec = compileTimeSeriesConfig({ ...baseConfig, dataLabel: true });
    expect(spec.marks[0].labels).toHaveLength(1);
    expect(spec.marks[0].labels![0].text).toBe('value');
  });

  it('should add selector:last to label when dataLabel true and showAll false', () => {
    const spec = compileTimeSeriesConfig({
      ...baseConfig,
      dataLabel: true,
      showAll: false,
    });
    expect(spec.marks[0].labels![0].selector).toBe('last');
  });

  it('should not add selector when dataLabel true and showAll true', () => {
    const spec = compileTimeSeriesConfig({
      ...baseConfig,
      dataLabel: true,
      showAll: true,
    });
    expect(spec.marks[0].labels![0].selector).toBeUndefined();
  });

  it('should use formatter function for data label when fractionDigits is set', () => {
    const spec = compileTimeSeriesConfig({ ...baseConfig, dataLabel: true, fractionDigits: 2 });
    const labelText = spec.marks[0].labels![0].text;
    expect(typeof labelText).toBe('function');
    expect((labelText as (d: Record<string, unknown>) => string)({ value: 3.14159 })).toBe('3.14');
  });

  it('should add y-axis label formatter when fractionDigits is set', () => {
    const spec = compileTimeSeriesConfig({ ...baseConfig, fractionDigits: 1 });
    const yAxis = spec.axes?.y as { labels?: { format?: (v: unknown) => string } };
    expect(typeof yAxis.labels?.format).toBe('function');
    expect(yAxis.labels!.format!(42.567)).toBe('42.6');
  });

  it('should always add a y-axis formatter and nice tick method', () => {
    const spec = compileTimeSeriesConfig(baseConfig);
    const yAxis = spec.axes?.y as { labels?: { format?: (v: unknown) => string } };
    expect(typeof yAxis.labels?.format).toBe('function');
    const tickMethod = (spec.scales?.y as any).tickMethod;
    expect(tickMethod(0, 20000000, 5)).toEqual([0, 5000000, 10000000, 15000000, 20000000]);
    // Labels follow the tick step and shorten large values
    expect(yAxis.labels!.format!(15000000)).toBe('15M');
    expect(yAxis.labels!.format!(5000000)).toBe('5M');
  });

  it('should use the tick step, not fractionDigits, for y-axis label precision', () => {
    const spec = compileTimeSeriesConfig({ ...baseConfig, fractionDigits: 2 });
    const yAxis = spec.axes?.y as { labels?: { format?: (v: unknown) => string } };
    const ticks = (spec.scales?.y as any).tickMethod(0, 100, 5);
    expect(ticks).toEqual([0, 20, 40, 60, 80, 100]);
    expect(ticks.map((t: number) => yAxis.labels!.format!(t))).toEqual(['0', '20', '40', '60', '80', '100']);
  });

  it('should add mark-level tooltip valueFormatter when fractionDigits is set', () => {
    const spec = compileTimeSeriesConfig({ ...baseConfig, fractionDigits: 2 });
    const items = (spec.marks[0].tooltip as any)?.items;
    expect(items).toHaveLength(1);
    expect(items[0].field).toBe('value');
    expect(items[0].valueFormatter(3.14159)).toBe('3.14');
  });

  it('should not add mark tooltip when fractionDigits is not set', () => {
    const spec = compileTimeSeriesConfig(baseConfig);
    expect(spec.marks[0].tooltip).toBeUndefined();
  });

  it('should prefix y-axis labels with unit when unit.position is left', () => {
    const spec = compileTimeSeriesConfig({
      ...baseConfig,
      unit: { position: 'left', value: '$' },
    });
    const yAxis = spec.axes?.y as { labels?: { format?: (v: unknown) => string } };
    expect(yAxis.labels!.format!(42)).toBe('$42');
  });

  it('should suffix y-axis labels with unit when unit.position is right', () => {
    const spec = compileTimeSeriesConfig({
      ...baseConfig,
      fractionDigits: 1,
      unit: { position: 'right', value: '%' },
    });
    const yAxis = spec.axes?.y as { labels?: { format?: (v: unknown) => string } };
    expect(yAxis.labels!.format!(42.56)).toBe('42.6%');
  });

  it('should include unit in mark tooltip valueFormatter', () => {
    const spec = compileTimeSeriesConfig({
      ...baseConfig,
      fractionDigits: 2,
      unit: { position: 'right', value: ' ms' },
    });
    const items = (spec.marks[0].tooltip as any)?.items;
    expect(items[0].valueFormatter(3.14159)).toBe('3.14 ms');
  });

  it('should emit tooltip valueFormatter when only unit is set', () => {
    const spec = compileTimeSeriesConfig({
      ...baseConfig,
      unit: { position: 'left', value: '$' },
    });
    const items = (spec.marks[0].tooltip as any)?.items;
    expect(items[0].valueFormatter(42)).toBe('$42');
  });

  it('should set y-axis labels.maxLength from yTickLabel.maxChar', () => {
    const spec = compileTimeSeriesConfig({
      ...baseConfig,
      yTickLabel: { maxChar: 4 },
    });
    const yAxis = spec.axes?.y as { labels?: { maxLength?: number } };
    expect(yAxis.labels?.maxLength).toBe(4);
  });

  it('should always set animate to false', () => {
    const spec = compileTimeSeriesConfig(baseConfig);
    expect(spec.animate).toBe(false);
  });

  it('should always set style.connect to true', () => {
    const spec = compileTimeSeriesConfig(baseConfig);
    expect(spec.marks[0].style?.connect).toBe(true);
  });

  it('should set x-axis mask from xFormat', () => {
    const spec = compileTimeSeriesConfig({ ...baseConfig, xFormat: 'HH:mm' });
    expect(spec.scales?.x?.mask).toBe('HH:mm');
  });

  it('should set streaming maxItems to DEFAULT_MAX_ITEMS when not configured', () => {
    const spec = compileTimeSeriesConfig(baseConfig);
    expect(spec.streaming?.maxItems).toBe(DEFAULT_MAX_ITEMS);
  });

  it('should use config.maxItems when provided', () => {
    const spec = compileTimeSeriesConfig({ ...baseConfig, maxItems: 500 });
    expect(spec.streaming?.maxItems).toBe(500);
  });

  it('should set theme to dark', () => {
    const spec = compileTimeSeriesConfig(baseConfig);
    expect(spec.theme).toBe('dark');
  });

  it('should override theme palette when config.colors is provided', () => {
    const colors = ['#ff0000', '#00ff00', '#0000ff'];
    const spec = compileTimeSeriesConfig({ ...baseConfig, colors });
    expect(typeof spec.theme).toBe('object');
    expect((spec.theme as { palette?: string[] }).palette).toEqual(colors);
  });

  it('should preserve theme identity when config.colors is empty', () => {
    const spec = compileTimeSeriesConfig({ ...baseConfig, colors: [] });
    expect(spec.theme).toBe('dark');
  });

  it('should set axes titles and gridlines', () => {
    const spec = compileTimeSeriesConfig({
      ...baseConfig,
      xTitle: 'Time Check',
      yTitle: 'Value Check',
      gridlines: false,
    });
    expect((spec.axes?.x as { title?: unknown; grid?: unknown })?.title).toBe('Time Check');
    expect((spec.axes?.y as { title?: unknown; grid?: unknown })?.title).toBe('Value Check');
    expect((spec.axes?.y as { title?: unknown; grid?: unknown })?.grid).toBe(false);
  });

  it('should default x grid to false and y grid to true', () => {
    const spec = compileTimeSeriesConfig(baseConfig);
    expect((spec.axes?.x as { grid?: unknown })?.grid).toBe(false);
    expect((spec.axes?.y as { grid?: unknown })?.grid).toBe(true);
  });
});

describe('compileBarColumnConfig', () => {
  const baseConfig: BarColumnConfig = {
    chartType: 'column',
    xAxis: 'category',
    yAxis: 'value',
  };

  it('should produce an interval mark', () => {
    const spec = compileBarColumnConfig(baseConfig);
    expect(spec.marks[0].type).toBe('interval');
  });

  it('should add transpose coordinate for bar chart', () => {
    const spec = compileBarColumnConfig({ ...baseConfig, chartType: 'bar' });
    expect(spec.coordinate?.transforms).toEqual([{ type: 'transpose' }]);
  });

  it('should not add transpose for column chart', () => {
    const spec = compileBarColumnConfig(baseConfig);
    expect(spec.coordinate).toBeUndefined();
  });

  it('should add stackY transform for stacked multi-series', () => {
    const spec = compileBarColumnConfig({
      ...baseConfig,
      color: 'type',
      groupType: 'stack',
    });
    expect(spec.transforms).toEqual([{ type: 'stackY' }]);
  });

  it('should add dodgeX transform for dodged multi-series', () => {
    const spec = compileBarColumnConfig({
      ...baseConfig,
      color: 'type',
      groupType: 'dodge',
    });
    expect(spec.transforms).toEqual([{ type: 'dodgeX' }]);
  });

  it('should default to dodgeX when color set but no groupType', () => {
    const spec = compileBarColumnConfig({ ...baseConfig, color: 'type' });
    expect(spec.transforms).toEqual([{ type: 'dodgeX' }]);
  });

  it('should map temporal config', () => {
    const config: BarColumnConfig = {
      ...baseConfig,
      temporal: { mode: 'frame', field: 'ts' },
    };
    const spec = compileBarColumnConfig(config);
    expect(spec.temporal?.mode).toBe('frame');
    expect(spec.temporal?.field).toBe('ts');
  });

  it('should add label when dataLabel is true', () => {
    const spec = compileBarColumnConfig({ ...baseConfig, dataLabel: true });
    expect(spec.marks[0].labels).toHaveLength(1);
    expect(spec.marks[0].labels![0].text).toBe('value');
    expect(spec.marks[0].labels![0].overlapHide).toBe(true);
  });

  it('should set x scale padding', () => {
    const spec = compileBarColumnConfig(baseConfig);
    expect(spec.scales?.x?.padding).toBe(0.5);
  });

  it('should set y scale to linear with nice', () => {
    const spec = compileBarColumnConfig(baseConfig);
    expect(spec.scales?.y?.type).toBe('linear');
    expect(spec.scales?.y?.nice).toBe(true);
  });

  it('should use formatter function for data label when fractionDigits is set', () => {
    const spec = compileBarColumnConfig({ ...baseConfig, dataLabel: true, fractionDigits: 3 });
    const labelText = spec.marks[0].labels![0].text;
    expect(typeof labelText).toBe('function');
    expect((labelText as (d: Record<string, unknown>) => string)({ value: 1.23456 })).toBe('1.235');
  });

  it('should add y-axis label formatter when fractionDigits is set', () => {
    const spec = compileBarColumnConfig({ ...baseConfig, fractionDigits: 0 });
    const yAxis = spec.axes?.y as { labels?: { format?: (v: unknown) => string } };
    expect(typeof yAxis.labels?.format).toBe('function');
    expect(yAxis.labels!.format!(99.9)).toBe('100');
  });

  it('should always add a y-axis formatter when fractionDigits is not set', () => {
    const spec = compileBarColumnConfig(baseConfig);
    const yAxis = spec.axes?.y as { labels?: { format?: (v: unknown) => string } };
    expect(typeof yAxis.labels?.format).toBe('function');
  });

  it('should only produce whole-number ticks for count axes (fractionDigits 0)', () => {
    const spec = compileBarColumnConfig({ ...baseConfig, fractionDigits: 0 });
    const yAxis = spec.axes?.y as { labels?: { format?: (v: unknown) => string } };
    const ticks = (spec.scales?.y as any).tickMethod(0, 1, 5);
    // Previously G2 produced 0, 0.2 ... 1 which rendered as "0,0,0,1,1,1"
    expect(ticks).toEqual([0, 1]);
    const labels = (spec.scales?.y as any).tickMethod(0, 2, 5).map((t: number) => yAxis.labels!.format!(t));
    expect(labels).toEqual(['0', '1', '2']);
  });

  it('should place single-series bar labels outside the bar end', () => {
    const spec = compileBarColumnConfig({ ...baseConfig, chartType: 'bar', dataLabel: true });
    expect(spec.marks[0].labels?.[0]).toMatchObject({ position: 'right' });
    const col = compileBarColumnConfig({ ...baseConfig, chartType: 'column', dataLabel: true });
    expect(col.marks[0].labels?.[0]).toMatchObject({ position: 'top' });
  });

  it('should keep stacked segment labels inside and hide them when they do not fit', () => {
    const spec = compileBarColumnConfig({
      ...baseConfig,
      color: 'series',
      groupType: 'stack',
      dataLabel: true,
    });
    const label = spec.marks[0].labels?.[0] as any;
    expect(label.position).toBe('inside');
    expect(label.transform).toEqual([{ type: 'overflowHide' }, { type: 'contrastReverse' }]);
  });

  it('should add mark-level tooltip valueFormatter when fractionDigits is set', () => {
    const spec = compileBarColumnConfig({ ...baseConfig, fractionDigits: 1 });
    const items = (spec.marks[0].tooltip as any)?.items;
    expect(items).toHaveLength(1);
    expect(items[0].field).toBe('value');
    expect(items[0].valueFormatter(9.99)).toBe('10.0');
  });

  it('should not add mark tooltip when fractionDigits is not set', () => {
    const spec = compileBarColumnConfig(baseConfig);
    expect(spec.marks[0].tooltip).toBeUndefined();
  });

  it('should prefix y-axis labels with unit on bar/column charts', () => {
    const spec = compileBarColumnConfig({
      ...baseConfig,
      fractionDigits: 0,
      unit: { position: 'left', value: '$' },
    });
    const yAxis = spec.axes?.y as { labels?: { format?: (v: unknown) => string } };
    expect(yAxis.labels!.format!(99.9)).toBe('$100');
  });

  it('should set y-axis labels.maxLength from yTickLabel.maxChar on bar/column', () => {
    const spec = compileBarColumnConfig({
      ...baseConfig,
      yTickLabel: { maxChar: 6 },
    });
    const yAxis = spec.axes?.y as { labels?: { maxLength?: number } };
    expect(yAxis.labels?.maxLength).toBe(6);
  });

  it('should set x-axis labels.maxLength from xTickLabel.maxChar on bar/column', () => {
    const spec = compileBarColumnConfig({
      ...baseConfig,
      xTickLabel: { maxChar: 8 },
    });
    const xAxis = spec.axes?.x as { labels?: { maxLength?: number } };
    expect(xAxis.labels?.maxLength).toBe(8);
  });

  it('should not set x-axis labels when no x-axis formatting is configured', () => {
    const spec = compileBarColumnConfig(baseConfig);
    const xAxis = spec.axes?.x as { labels?: unknown };
    expect(xAxis.labels).toBeUndefined();
  });

  it('should include unit in bar/column mark tooltip valueFormatter', () => {
    const spec = compileBarColumnConfig({
      ...baseConfig,
      fractionDigits: 1,
      unit: { position: 'right', value: '%' },
    });
    const items = (spec.marks[0].tooltip as any)?.items;
    expect(items[0].valueFormatter(9.99)).toBe('10.0%');
  });

  it('should always set animate to false', () => {
    const spec = compileBarColumnConfig(baseConfig);
    expect(spec.animate).toBe(false);
  });

  it('should set theme to dark', () => {
    const spec = compileBarColumnConfig(baseConfig);
    expect(spec.theme).toBe('dark');
  });

  it('should override theme palette when config.colors is provided', () => {
    const colors = ['#abcdef', '#123456'];
    const spec = compileBarColumnConfig({ ...baseConfig, colors });
    expect(typeof spec.theme).toBe('object');
    expect((spec.theme as { palette?: string[] }).palette).toEqual(colors);
  });

  it('should preserve theme identity when config.colors is empty', () => {
    const spec = compileBarColumnConfig({ ...baseConfig, colors: [] });
    expect(spec.theme).toBe('dark');
  });

  it('should encode color when color field is set', () => {
    const spec = compileBarColumnConfig({ ...baseConfig, color: 'type' });
    expect(spec.marks[0].encode?.color).toBe('type');
  });

  it('should set streaming maxItems to DEFAULT_MAX_ITEMS when not configured', () => {
    const spec = compileBarColumnConfig(baseConfig);
    expect(spec.streaming?.maxItems).toBe(DEFAULT_MAX_ITEMS);
  });

  it('should use config.maxItems when provided', () => {
    const spec = compileBarColumnConfig({ ...baseConfig, maxItems: 2000 });
    expect(spec.streaming?.maxItems).toBe(2000);
  });
});
