import { describe, it, expect } from 'vitest';
import { translateToG2Spec } from '../../core/spec-engine';
import type { VistralSpec } from '../../types/spec';

describe('translateToG2Spec', () => {
  it('should translate a simple line spec into a view with 1 child', () => {
    const spec: VistralSpec = {
      marks: [{ type: 'line', encode: { x: 'time', y: 'value' } }],
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.type).toBe('view');
    expect(g2.children).toHaveLength(1);
    expect(g2.children[0].type).toBe('line');
    expect(g2.children[0].encode).toEqual({ x: 'time', y: 'value' });
  });

  it('should merge top-level scales into marks', () => {
    const spec: VistralSpec = {
      scales: {
        x: { type: 'time' },
        y: { type: 'linear', nice: true },
      },
      marks: [{ type: 'line', encode: { x: 'time', y: 'value' } }],
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.children[0].scale).toEqual({
      x: { type: 'time' },
      y: { type: 'linear', nice: true },
    });
  });

  it('should let per-mark scales override top-level scales', () => {
    const spec: VistralSpec = {
      scales: {
        x: { type: 'time' },
        y: { type: 'linear', nice: true },
      },
      marks: [
        {
          type: 'line',
          encode: { x: 'time', y: 'value' },
          scales: { y: { type: 'log' } },
        },
      ],
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.children[0].scale).toEqual({
      x: { type: 'time' },
      y: { type: 'log' },
    });
  });

  it('should prepend top-level transforms before mark transforms', () => {
    const spec: VistralSpec = {
      transforms: [{ type: 'sortX' }],
      marks: [
        {
          type: 'line',
          transforms: [{ type: 'stackY' }],
        },
      ],
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.children[0].transform).toEqual([
      { type: 'sortX' },
      { type: 'stackY' },
    ]);
  });

  it('should translate coordinate with transforms renamed to transform', () => {
    const spec: VistralSpec = {
      coordinate: {
        type: 'polar',
        transforms: [{ type: 'transpose' }],
      },
      marks: [{ type: 'interval' }],
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.coordinate).toEqual({
      type: 'polar',
      transform: [{ type: 'transpose' }],
    });
    // Ensure the original `transforms` key is not present
    expect(g2.coordinate.transforms).toBeUndefined();
  });

  it('should translate axes to G2 axis format', () => {
    const spec: VistralSpec = {
      axes: {
        x: {
          title: 'Time',
          grid: true,
          line: true,
          labels: {
            format: '%Y-%m-%d',
            rotate: -45,
          },
        },
        y: {
          title: 'Value',
          grid: false,
        },
      },
      marks: [{ type: 'line' }],
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.axis).toMatchObject({
      x: {
        title: 'Time',
        grid: true,
        line: true,
        labelFormatter: '%Y-%m-%d',
        labelTransform: [{ type: 'rotate', angle: -45 }],
      },
      y: {
        title: 'Value',
        grid: false,
      },
    });
  });

  it('should compose labelFormatter that truncates in the middle when maxLength is set', () => {
    const spec: VistralSpec = {
      axes: {
        x: {
          labels: { maxLength: 4 },
        },
        y: {
          labels: {
            format: (v: unknown) => `value-${v}`,
            maxLength: 7,
          },
        },
      },
      marks: [{ type: 'interval' }],
    };

    const g2 = translateToG2Spec(spec);

    expect(typeof g2.axis.x.labelFormatter).toBe('function');
    // Middle truncation keeps both ends, so names sharing a long prefix stay distinct
    expect(g2.axis.x.labelFormatter('verylongname')).toBe('ve…e');
    expect(g2.axis.x.labelFormatter('abc')).toBe('abc');

    expect(typeof g2.axis.y.labelFormatter).toBe('function');
    expect(g2.axis.y.labelFormatter(42)).toBe('val…-42');
    expect(g2.axis.y.labelFormatter(1)).toBe('value-1');
  });

  it('should translate legend false', () => {
    const spec: VistralSpec = {
      legend: false,
      marks: [{ type: 'line' }],
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.legend).toBe(false);
  });

  it('should translate legend spec to { color: { position } }', () => {
    const spec: VistralSpec = {
      legend: { position: 'bottom' },
      marks: [{ type: 'line' }],
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.legend).toMatchObject({ color: { position: 'bottom' } });
  });

  it('should translate interactions array to object map', () => {
    const spec: VistralSpec = {
      interactions: [
        { type: 'tooltip' },
        { type: 'brushXFilter', reverse: true },
      ],
      marks: [{ type: 'line' }],
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.interaction).toEqual({
      tooltip: {},
      brushXFilter: { reverse: true },
    });
  });

  it('should translate annotations to additional children', () => {
    const spec: VistralSpec = {
      marks: [{ type: 'line', encode: { x: 'time', y: 'value' } }],
      annotations: [
        {
          type: 'lineY',
          value: 100,
          style: { stroke: 'red' },
          label: 'Threshold',
        },
      ],
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.children).toHaveLength(2);
    // First child is the mark
    expect(g2.children[0].type).toBe('line');
    // Second child is the annotation
    expect(g2.children[1].type).toBe('lineY');
    expect(g2.children[1].data).toEqual([100]);
    expect(g2.children[1].style).toEqual({ stroke: 'red' });
    expect(g2.children[1].labels).toEqual([{ text: 'Threshold' }]);
  });

  it('should translate mark labels with overlapHide', () => {
    const spec: VistralSpec = {
      marks: [
        {
          type: 'interval',
          labels: [
            {
              text: 'value',
              overlapHide: true,
              style: { fontSize: 12 },
            },
          ],
        },
      ],
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.children[0].labels).toEqual([
      {
        text: 'value',
        style: { fontSize: 12 },
        transform: [{ type: 'overlapHide' }],
      },
    ]);
  });

  it('should translate mark tooltip false', () => {
    const spec: VistralSpec = {
      marks: [
        {
          type: 'line',
          tooltip: false,
        },
      ],
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.children[0].tooltip).toBe(false);
  });

  it('should produce multiple children for multiple marks', () => {
    const spec: VistralSpec = {
      marks: [
        { type: 'line', encode: { x: 'time', y: 'value' } },
        { type: 'point', encode: { x: 'time', y: 'value' } },
      ],
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.children).toHaveLength(2);
    expect(g2.children[0].type).toBe('line');
    expect(g2.children[1].type).toBe('point');
  });
});

describe('translateToG2Spec — tooltip', () => {
  it('should translate top-level tooltip and rename format to valueFormatter', () => {
    const formatter = (v: unknown) => `${v} bps`;
    const spec: VistralSpec = {
      marks: [{ type: 'line', encode: { x: 'time', y: 'value' } }],
      tooltip: {
        title: (d: Record<string, unknown>) => String(d.time),
        items: [{ field: 'value', name: 'Throughput', format: formatter }],
      },
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.tooltip).toBeDefined();
    expect(g2.tooltip.title).toBe((spec.tooltip as { title: unknown }).title);
    expect(g2.tooltip.items).toHaveLength(1);
    expect(g2.tooltip.items[0].field).toBe('value');
    expect(g2.tooltip.items[0].name).toBe('Throughput');
    expect(g2.tooltip.items[0].valueFormatter).toBe(formatter);
    expect(g2.tooltip.items[0].format).toBeUndefined();
  });

  it('should pass tooltip: false through unchanged', () => {
    const spec: VistralSpec = {
      marks: [{ type: 'line', encode: { x: 'time', y: 'value' } }],
      tooltip: false,
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.tooltip).toBe(false);
  });

  it('should not set tooltip on g2 when spec.tooltip is undefined', () => {
    const spec: VistralSpec = {
      marks: [{ type: 'line', encode: { x: 'time', y: 'value' } }],
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.tooltip).toBeUndefined();
  });
});

describe('translateToG2Spec — legend.interactive', () => {
  it('should set interactive: true on legend.color when legend.interactive is true', () => {
    const spec: VistralSpec = {
      marks: [{ type: 'line', encode: { x: 'time', y: 'value' } }],
      legend: { interactive: true },
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.legend).toBeDefined();
    expect(g2.legend.color).toBeDefined();
    expect(g2.legend.color.interactive).toBe(true);
  });

  it('should not set interactive on legend.color when legend.interactive is false', () => {
    const spec: VistralSpec = {
      marks: [{ type: 'line', encode: { x: 'time', y: 'value' } }],
      legend: { interactive: false },
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.legend?.color?.interactive).toBeUndefined();
  });

  it('should not set interactive on legend.color when legend.interactive is omitted', () => {
    const spec: VistralSpec = {
      marks: [{ type: 'line', encode: { x: 'time', y: 'value' } }],
      legend: {},
    };

    const g2 = translateToG2Spec(spec);

    expect(g2.legend?.color?.interactive).toBeUndefined();
  });
});
