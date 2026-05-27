/**
 * GeoChartL7 — AntV L7 / MapLibre GL-based geo chart.
 *
 * Uses the L7 `Map` adapter (maplibre-gl) for WebGL-accelerated rendering.
 * Free tile providers (CartoDB, OpenStreetMap) work without any API token.
 * Pass `config.mapboxToken` to use Mapbox-hosted styles instead.
 */

import React, { useEffect, useRef, useMemo } from 'react';
import { Scene, PointLayer } from '@antv/l7';
import { MapLibre as L7Map } from '@antv/l7-maps';

import type { GeoChartConfig, StreamDataSource, ColumnDefinition } from '../types';
import { createGeoTooltip, type GeoTooltipHandle } from './geo-tooltip';
import type { VistralTheme } from '../types/theme';
import { DEFAULT_MAX_ITEMS } from '../types/spec';
import { findColumnIndex, rowToArray, applyTemporalFilter } from '../utils';
import { isDarkTheme, resolveSeriesPalette } from '../core/theme-registry';

// ─── Tile style builders ────────────────────────────────────────────────────

const RASTER_TILES: Record<string, string[]> = {
  'openstreetmap': ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
  'cartodb-dark':  ['https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png'],
  'cartodb-light': ['https://basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png'],
};

/** Build a minimal MapLibre GL style using a free raster tile provider. */
function buildRasterStyle(tileProvider: string): object {
  const tiles = RASTER_TILES[tileProvider] ?? RASTER_TILES['cartodb-dark'];
  return {
    version: 8,
    sources: {
      'base': { type: 'raster', tiles, tileSize: 256 },
    },
    layers: [{ id: 'base', type: 'raster', source: 'base' }],
  };
}

// ─── Props ───────────────────────────────────────────────────────────────────

export interface GeoChartL7Props {
  config: GeoChartConfig;
  data: StreamDataSource;
  theme?: string | VistralTheme;
  className?: string;
  style?: React.CSSProperties;
  maxItems?: number;
  /**
   * Fired when the user pans or zooms the map. The callback receives the
   * full config with updated `center` and `zoom`, mirroring the pattern used
   * by other charts (e.g. DataTable). Hosts that want to persist the view
   * (e.g. dashboards) can merge `center`/`zoom` back into their stored config.
   */
  onConfigChange?: (config: GeoChartConfig) => void;
}

// ─── Shared data processing (mirrors GeoChart.tsx) ──────────────────────────

function useGeoPoints(
  dataSource: StreamDataSource,
  config: GeoChartConfig,
  theme: string | VistralTheme | undefined,
  maxItems?: number
) {
  const latIndex  = findColumnIndex(dataSource.columns, config.latitude);
  const lngIndex  = findColumnIndex(dataSource.columns, config.longitude);
  const colorIndex = config.color ? findColumnIndex(dataSource.columns, config.color) : -1;
  const sizeIndex  = config.size?.key ? findColumnIndex(dataSource.columns, config.size.key) : -1;

  return useMemo(() => {
    if (latIndex < 0 || lngIndex < 0) return [];

    const { columns, data } = dataSource;
    let rows = data.map((row) => rowToArray(row, columns));
    if (config.temporal) rows = applyTemporalFilter(rows, columns, config.temporal);
    rows = rows.slice(-(maxItems ?? config.maxItems ?? DEFAULT_MAX_ITEMS));

    // Collect unique color categories
    const colorValues: string[] = [];
    if (colorIndex >= 0) {
      rows.forEach((r) => {
        const v = String(r[colorIndex] ?? '');
        if (!colorValues.includes(v)) colorValues.push(v);
      });
    }

    const palette = resolveSeriesPalette(theme, config.colors);

    // Size range
    let sizeMin = Infinity, sizeMax = -Infinity;
    if (sizeIndex >= 0) {
      rows.forEach((r) => {
        const v = Number(r[sizeIndex]);
        if (!isNaN(v)) { sizeMin = Math.min(sizeMin, v); sizeMax = Math.max(sizeMax, v); }
      });
    }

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

        let size = config.size?.value ?? 6;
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
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSource, latIndex, lngIndex, colorIndex, sizeIndex, config, theme]);
}

// ─── Component ───────────────────────────────────────────────────────────────

export const GeoChartL7: React.FC<GeoChartL7Props> = ({
  config,
  data: dataSource,
  theme = 'dark',
  className,
  style,
  maxItems,
  onConfigChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef     = useRef<Scene | null>(null);
  const layerRef     = useRef<PointLayer | null>(null);
  const loadedRef    = useRef(false);
  const pendingRef   = useRef<typeof points | null>(null);
  const tooltipRef    = useRef<GeoTooltipHandle | null>(null);
  const columnsRef    = useRef<ColumnDefinition[]>(dataSource.columns);
  const themeRef      = useRef(theme);

  // Refs kept fresh so the scene-init effect (deps: []) can read the latest
  // callback / config without re-creating the scene on every render.
  const onConfigChangeRef = useRef(onConfigChange);
  const configRef = useRef(config);
  useEffect(() => { onConfigChangeRef.current = onConfigChange; }, [onConfigChange]);
  useEffect(() => { configRef.current = config; }, [config]);
  useEffect(() => { columnsRef.current = dataSource.columns; }, [dataSource.columns]);
  useEffect(() => { themeRef.current = theme; }, [theme]);

  const dark = isDarkTheme(theme);
  const tileProvider = config.tileProvider ?? (dark ? 'cartodb-dark' : 'cartodb-light');
  const initCenter   = config.center ?? [0, 0]; // [lat, lng]
  const initZoom     = config.zoom ?? 2;

  const points = useGeoPoints(dataSource, config, theme, maxItems);

  // ── Scene initialisation (once on mount) ─────────────────────────────────
  useEffect(() => {
    if (!containerRef.current || sceneRef.current) return;

    // React 18 Strict Mode (dev) double-mounts every effect: mount → cleanup
    // → re-mount, all synchronously. L7's Scene constructor synchronously
    // appends a WebGL canvas to the container, but scene.destroy() can't
    // fully tear it down before the second mount runs — so without this
    // guard the first scene's canvas stays in the DOM next to the second
    // one. Its event listeners die with the destroyed scene, so it freezes
    // showing the initial frame's data points and never updates again.
    while (containerRef.current.firstChild) {
      containerRef.current.removeChild(containerRef.current.firstChild);
    }

    // Tracks whether this effect has been cleaned up. L7's 'loaded' event
    // fires asynchronously after tile load; if cleanup ran first we must
    // not attach a layer to the (now-destroyed) scene.
    let cancelled = false;

    const mapStyle = buildRasterStyle(tileProvider);

    const scene = new Scene({
      id: containerRef.current,
      map: new L7Map({
        style: mapStyle as unknown as string,
        center: [initCenter[1], initCenter[0]], // L7 expects [lng, lat]
        zoom: initZoom,
        minZoom: 0,
        maxZoom: 18,
        rotateEnable: false,
        pitchEnable: false,
      }),
      logoVisible: false,
      antialias: true,
    });

    scene.on('loaded', () => {
      if (cancelled) return;
      const layer = new PointLayer({ name: 'geoLayer' });
      layer
        .source([], { parser: { type: 'json', x: 'lng', y: 'lat' } })
        .shape('circle')
        .size(config.size?.value ?? 6)
        .color(config.pointColor ?? '#3B82F6')
        .style({ opacity: config.pointOpacity ?? 0.8 });

      scene.addLayer(layer);
      layerRef.current = layer;
      loadedRef.current = true;

      if (containerRef.current) {
        tooltipRef.current = createGeoTooltip(containerRef.current, themeRef.current);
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
        if (!containerRef.current) return;
        const rect = containerRef.current.getBoundingClientRect();
        const clientX = rect.left + x;
        const clientY = rect.top + y;
        handle.show(row, columnsRef.current, tip.items, clientX, clientY);
      });

      layer.on('mouseout', () => {
        tooltipRef.current?.hide();
      });

      // Apply any data that arrived before the scene was ready
      if (pendingRef.current !== null) {
        const pending = pendingRef.current;
        applyPoints(layer, pending, config);
        pendingRef.current = null;
        if (config.autoFit && pending.length > 0) {
          const bounds = computeBounds(pending);
          if (bounds) scene.fitBounds(bounds);
        }
      }

      // Emit view changes when a user gesture ends. We use the underlying
      // MapLibre 'moveend' event, which covers both pan AND zoom completion.
      // Note: scene.on('dragend',...) does NOT proxy to map drag — L7's
      // Scene routes 'dragend' to its internal box-select handler instead,
      // so map pans never reach it. 'moveend' isn't in SceneEventList so it
      // falls through scene.on → map.on as expected.
      // We skip events for the first tick after load so any programmatic
      // moves (e.g. autoFit during initial render) don't trip a spurious emit.
      let viewChangeArmed = false;
      setTimeout(() => { viewChangeArmed = true; }, 0);
      const emitViewChange = () => {
        if (!viewChangeArmed) return;
        const cb = onConfigChangeRef.current;
        if (!cb) return;
        // L7 returns center as { lng, lat } object; spec stores [lat, lng].
        const c = scene.getCenter() as { lng: number; lat: number };
        const z = scene.getZoom();
        const nextCenter: [number, number] = [c.lat, c.lng];
        const currentConfig = configRef.current;
        const sameCenter =
          !!currentConfig.center &&
          Math.abs(currentConfig.center[0] - nextCenter[0]) < 1e-6 &&
          Math.abs(currentConfig.center[1] - nextCenter[1]) < 1e-6;
        const sameZoom = currentConfig.zoom !== undefined && Math.abs(currentConfig.zoom - z) < 1e-4;
        if (sameCenter && sameZoom) return;
        cb({ ...currentConfig, center: nextCenter, zoom: z });
      };
      scene.on('moveend', emitViewChange);
    });

    sceneRef.current = scene;

    return () => {
      cancelled = true;
      loadedRef.current = false;
      sceneRef.current = null;
      layerRef.current = null;
      tooltipRef.current?.destroy();
      tooltipRef.current = null;
      scene.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Update map style when tile provider changes (theme switch) ───────────
  useEffect(() => {
    if (!loadedRef.current || !sceneRef.current) return;
    sceneRef.current.setMapStyle(buildRasterStyle(tileProvider) as unknown as string);
  }, [tileProvider]);

  // Tooltip captures theme styling at create time; recreate when theme
  // changes so the floating <div>'s CSS tokens stay in sync. Mirrors the
  // pattern above for tileProvider/setMapStyle on theme change.
  useEffect(() => {
    if (!loadedRef.current || !containerRef.current) return;
    tooltipRef.current?.destroy();
    tooltipRef.current = createGeoTooltip(containerRef.current, theme);
  }, [theme]);

  // ── Update data when points change ───────────────────────────────────────
  useEffect(() => {
    if (!loadedRef.current || !layerRef.current) {
      pendingRef.current = points; // buffer until scene is ready
      return;
    }
    applyPoints(layerRef.current, points, config);

    if (config.autoFit && sceneRef.current && points.length > 0) {
      const bounds = computeBounds(points);
      if (bounds) sceneRef.current.fitBounds(bounds);
    }
  }, [points, config]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{
        width: '100%',
        height: '100%',
        position: 'relative',
        ...style,
      }}
      data-testid="geo-chart-l7"
    />
  );
};

// ── Bounds helpers ────────────────────────────────────────────────────────

function computeBounds(points: Array<{ lat: number; lng: number }>): [[number, number], [number, number]] | null {
  if (points.length === 0) return null;
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  const latPad = Math.max(0.01, (maxLat - minLat) * 0.15);
  const lngPad = Math.max(0.01, (maxLng - minLng) * 0.15);
  return [
    [Math.max(-180, minLng - lngPad), Math.max(-85, minLat - latPad)],
    [Math.min(180, maxLng + lngPad),  Math.min(85,  maxLat + latPad)],
  ];
}

// ── Layer data + style update ─────────────────────────────────────────────

function applyPoints(
  layer: PointLayer,
  points: Array<{ lat: number; lng: number; color: string; size: number; row: unknown[] }>,
  config: GeoChartConfig
) {
  layer.setData(
    // __row is echoed back on L7 feature events; consumers read it
    // off the feature to look up the original row.
    points.map((p) => ({ lng: p.lng, lat: p.lat, color: p.color, size: p.size, __row: p.row })) as unknown as Record<string, unknown>[],
    { parser: { type: 'json', x: 'lng', y: 'lat' } }
  );

  if (config.color) {
    // categorical coloring — values already resolved to hex in useGeoPoints
    layer.color('color');
  } else {
    layer.color(config.pointColor ?? '#3B82F6');
  }

  if (config.size?.key) {
    layer.size('size');
  } else {
    layer.size(config.size?.value ?? 6);
  }

  layer.style({ opacity: config.pointOpacity ?? 0.8 });
}
