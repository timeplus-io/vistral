import { describe, it, expect } from 'vitest';
import {
  niceStep,
  makeNiceTickMethod,
  formatTickNumber,
  middleEllipsis,
  isDateTimeLike,
  fillBuckets,
  inferStep,
  pickLabelInterval,
  timeMaskForSpan,
  formatTimeTick,
} from '../../core/axis-format';
import { buildG2Options } from '../../core/spec-engine';
import { compileBarColumnConfig } from '../../core/compilers';

const MIN = 60_000;

describe('axis-format: numeric ticks', () => {
  it('picks 1/2/5 steps', () => {
    expect(niceStep(100, 5)).toBe(20);
    expect(niceStep(1, 5)).toBe(0.2);
    expect(niceStep(70, 5)).toBe(10);
  });

  it('never returns fractional ticks when integerOnly', () => {
    const state = { step: 0 };
    const ticks = makeNiceTickMethod(state, true)(0, 2, 5);
    expect(ticks).toEqual([0, 1, 2]);
    expect(state.step).toBe(1);
  });

  it('formats with precision from the step and shortens large values', () => {
    expect(formatTickNumber(0.4, 0.2)).toBe('0.4');
    expect(formatTickNumber(100, 20)).toBe('100');
    expect(formatTickNumber(60000, 10000)).toBe('60k');
    expect(formatTickNumber(15000000, 5000000)).toBe('15M');
    expect(formatTickNumber(2500000, 500000)).toBe('2.5M');
  });
});

describe('axis-format: labels', () => {
  it('truncates in the middle so shared prefixes stay distinguishable', () => {
    const a = middleEllipsis('mcp__plugin_playwright_playwright__browser_evaluate', 30);
    const b = middleEllipsis('mcp__plugin_playwright_playwright__browser_navigate', 30);
    expect(a.length).toBe(30);
    expect(a).not.toBe(b);
    expect(a.endsWith('evaluate')).toBe(true);
  });
});

describe('axis-format: time buckets', () => {
  it('detects datetime strings and Dates, not plain categories', () => {
    expect(isDateTimeLike(['2026-12-01 16:42:00', '2026-12-01 16:48:00'])).toBe(true);
    expect(isDateTimeLike([new Date()])).toBe(true);
    expect(isDateTimeLike(['Bash', 'Read'])).toBe(false);
    expect(isDateTimeLike([1, 2, 3])).toBe(false);
  });

  it('fills missing buckets on a regular grid', () => {
    const t0 = Date.UTC(2026, 11, 1, 17, 0);
    const sorted = [t0, t0 + 6 * MIN, t0 + 30 * MIN];
    const step = inferStep(sorted);
    expect(step).toBe(6 * MIN);
    expect(fillBuckets(sorted, step)).toHaveLength(6);
  });

  it('keeps labels to a handful of round boundaries', () => {
    const t0 = Date.UTC(2026, 11, 1, 16, 36);
    const buckets = Array.from({ length: 60 }, (_, i) => t0 + i * 6 * MIN); // 6h of 6-min buckets
    const iv = pickLabelInterval(buckets, 6 * MIN);
    expect(iv).toBe(60 * MIN);
  });

  it('shows the date only on the first label and on a new day', () => {
    const t = new Date(2026, 11, 1, 17, 0).getTime();
    expect(formatTimeTick(t, undefined, 30 * MIN)).toBe('Dec 1 17:00');
    expect(formatTimeTick(t + 30 * MIN, t, 30 * MIN)).toBe('17:30');
  });

  it('drops seconds from time masks unless the span is short', () => {
    const t = Date.UTC(2026, 11, 1, 10);
    expect(timeMaskForSpan(t, t + 6 * 60 * MIN)).toBe('HH:mm');
    expect(timeMaskForSpan(t, t + 5 * MIN)).toBe('HH:mm:ss');
  });
});

describe('bar/column charts with a time category axis', () => {
  it('fills empty buckets and thins labels', () => {
    const spec = compileBarColumnConfig({
      chartType: 'column',
      xAxis: 'time',
      yAxis: 'calls',
      color: 'tool',
      groupType: 'stack',
    });
    const rows = [
      { time: '2026-12-01 17:00:00', tool: 'Bash', calls: 3 },
      { time: '2026-12-01 17:06:00', tool: 'Bash', calls: 1 },
      { time: '2026-12-01 18:30:00', tool: 'Read', calls: 2 },
    ];
    const g2 = buildG2Options(spec, rows);
    const child = g2.children[0];
    // 17:00 .. 18:30 every 6 minutes = 16 buckets, including the empty ones
    expect(child.scale.x.domain).toHaveLength(16);
    expect(typeof g2.axis.x.labelFormatter).toBe('function');
    const labelled = child.scale.x.domain.filter((t: number) => g2.axis.x.tickFilter(t));
    expect(labelled.length).toBeGreaterThan(1);
    expect(labelled.length).toBeLessThanOrEqual(8);
    expect(g2.axis.x.labelAutoRotate).toBe(false);
  });

  const pad2 = (n: number) => String(n).padStart(2, '0');
  const localString = (t: number) => {
    const d = new Date(t);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ` +
      `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  };
  /** Axis labels for a column chart with `count` buckets of `stepMs`. */
  const labelsFor = (start: Date, stepMs: number, count: number): string[] => {
    const spec = compileBarColumnConfig({ chartType: 'column', xAxis: 'time', yAxis: 'calls' });
    const rows = Array.from({ length: count }, (_, i) => ({
      time: localString(start.getTime() + i * stepMs),
      calls: i + 1,
    }));
    const g2 = buildG2Options(spec, rows);
    return g2.children[0].scale.x.domain
      .filter((t: number) => g2.axis.x.tickFilter(t))
      .map((t: number) => g2.axis.x.labelFormatter(t));
  };
  const expectReadable = (labels: string[]) => {
    expect(labels.length).toBeGreaterThan(1);
    expect(labels.length).toBeLessThanOrEqual(8);
    expect(new Set(labels).size).toBe(labels.length);
  };

  it('keeps the time of day for 7-minute buckets', () => {
    const labels = labelsFor(new Date(2026, 11, 1, 17, 0), 7 * MIN, 10);
    expectReadable(labels);
    expect(labels[0]).toBe('Dec 1 17:00');
    labels.slice(1).forEach((l) => expect(l).toMatch(/^\d{2}:\d{2}$/));
  });

  it('keeps the time of day for 7-minute buckets over several hours', () => {
    const labels = labelsFor(new Date(2026, 11, 1, 17, 0), 7 * MIN, 60);
    expectReadable(labels);
    labels.forEach((l) => expect(l).toMatch(/\d{2}:\d{2}$/));
  });

  it('shows seconds for 7-second buckets', () => {
    const labels = labelsFor(new Date(2026, 11, 1, 17, 0), 7000, 100);
    expectReadable(labels);
    labels.forEach((l) => expect(l).toMatch(/\d{2}:\d{2}:\d{2}$/));
  });

  it('keeps the time of day for 4-hour buckets that never hit midnight', () => {
    // Labels land 16 hours apart. A time such as "17:00" may repeat on a
    // later day, so check the full sequence.
    expect(labelsFor(new Date(2026, 11, 1, 17, 0), 4 * 60 * MIN, 30)).toEqual([
      'Dec 1 17:00', 'Dec 2 09:00', 'Dec 3 01:00', '17:00',
      'Dec 4 09:00', 'Dec 5 01:00', '17:00', 'Dec 6 09:00',
    ]);
  });

  it('shows dates only for multi-day buckets aligned to midnight', () => {
    const labels = labelsFor(new Date(2026, 11, 1, 0, 0), 2 * 60 * MIN, 60);
    expectReadable(labels);
    expect(labels[0]).toBe('Dec 1');
    labels.forEach((l) => expect(l).toMatch(/^Dec \d+$/));
  });

  it('keeps round labels for common bucket sizes', () => {
    expect(labelsFor(new Date(2026, 11, 1, 17, 0), MIN, 60)).toEqual([
      'Dec 1 17:00', '17:10', '17:20', '17:30', '17:40', '17:50',
    ]);
    expect(labelsFor(new Date(2026, 11, 1, 16, 36), 6 * MIN, 60)).toEqual([
      'Dec 1 17:00', '18:00', '19:00', '20:00', '21:00', '22:00',
    ]);
  });

  it('leaves timestamps with uneven gaps as plain categories', () => {
    const spec = compileBarColumnConfig({ chartType: 'column', xAxis: 'time', yAxis: 'calls' });
    const rows = [
      { time: '2026-12-01 17:00:00', calls: 3 },
      { time: '2026-12-01 17:00:07', calls: 1 },
      { time: '2026-12-01 17:01:30', calls: 2 },
      { time: '2026-12-01 17:05:00', calls: 4 },
      { time: '2026-12-01 17:20:00', calls: 5 },
    ];
    const g2 = buildG2Options(spec, rows);
    expect(g2.children[0].scale?.x?.domain).toBeUndefined();
    expect(g2.axis?.x?.tickFilter).toBeUndefined();
    expect(g2.data.map((r: { time: unknown }) => r.time)).toEqual(rows.map((r) => r.time));
  });

  it('leaves plain category axes alone', () => {
    const spec = compileBarColumnConfig({ chartType: 'bar', xAxis: 'tool', yAxis: 'calls' });
    const g2 = buildG2Options(spec, [{ tool: 'Bash', calls: 3 }]);
    expect(g2.children[0].scale?.x?.domain).toBeUndefined();
  });
});

describe('Classic palette', () => {
  it('is available to choose but is not the default', async () => {
    const { findPaletteByLabel, DEFAULT_PALETTE } = await import('../../themes');
    expect(findPaletteByLabel('Classic').values).toEqual([
      '#4E79A7', '#F28E2B', '#E15759', '#76B7B2', '#59A14F',
      '#EDC948', '#B07AA1', '#FF9DA7', '#9C755F', '#BAB0AC',
    ]);
    expect(DEFAULT_PALETTE.label).toBe('Timeplus');
  });
});
