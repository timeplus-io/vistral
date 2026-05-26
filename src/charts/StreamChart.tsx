/**
 * StreamChart - Universal Streaming Chart Component
 * Automatically renders the appropriate chart based on configuration
 */

import React, { useMemo } from 'react';
import type {
  ChartConfig,
  StreamDataSource,
  TimeSeriesConfig,
  BarColumnConfig,
  SingleValueConfig,
  MultipleValueConfig,
  TableConfig,
  GeoChartConfig,
  MarkdownConfig,
} from '../types';
import type { VistralTheme } from '../types/theme';
import { SingleValueChart } from './SingleValueChart';
import { MultipleValueChart } from './MultipleValueChart';
import { DataTable } from './DataTable';
import { GeoChart } from './GeoChart';
import { MarkdownChart } from './MarkdownChart';
import { VistralChart } from './VistralChart';
import { compileTimeSeriesConfig, compileBarColumnConfig } from '../core/compilers';
import { isDarkTheme } from '../core/theme-registry';

export interface StreamChartProps {
  /** Chart configuration */
  config: ChartConfig;
  /** Data source with columns and data */
  data: StreamDataSource;
  /** Color theme */
  theme?: string | VistralTheme;
  /** Show data table instead of chart */
  showTable?: boolean;
  /** Container className */
  className?: string;
  /** Container style */
  style?: React.CSSProperties;
  /** Callback when configuration changes */
  onConfigChange?: (config: ChartConfig) => void;
}

/**
 * Check if configuration is for a time series chart
 */
function isTimeSeriesConfig(config: ChartConfig): config is TimeSeriesConfig {
  return config.chartType === 'line' || config.chartType === 'area';
}

/**
 * Check if configuration is for a bar/column chart
 */
function isBarColumnConfig(config: ChartConfig): config is BarColumnConfig {
  return config.chartType === 'bar' || config.chartType === 'column';
}

/**
 * Check if configuration is for a single value chart
 */
function isSingleValueConfig(config: ChartConfig): config is SingleValueConfig {
  return config.chartType === 'singleValue';
}

/**
 * Check if configuration is for a multiple value chart
 */
function isMultipleValueConfig(config: ChartConfig): config is MultipleValueConfig {
  return config.chartType === 'multipleValue';
}

/**
 * Check if configuration is for a table
 */
function isTableConfig(config: ChartConfig): config is TableConfig {
  return config.chartType === 'table';
}

/**
 * Check if configuration is for a geo chart
 */
function isGeoConfig(config: ChartConfig): config is GeoChartConfig {
  return config.chartType === 'geo';
}

function isMarkdownConfig(config: ChartConfig): config is MarkdownConfig {
  return config.chartType === 'markdown';
}

/**
 * Error Boundary for chart rendering errors
 */
class ChartErrorBoundary extends React.Component<
  { children: React.ReactNode; theme: string | VistralTheme },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode; theme: string | VistralTheme }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      const { theme } = this.props;
      return (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            textAlign: 'center',
            color: isDarkTheme(theme) ? '#F87171' : '#DC2626',
            backgroundColor: isDarkTheme(theme) ? 'rgba(127, 29, 29, 0.1)' : 'rgba(254, 226, 226, 0.5)',
            borderRadius: '8px',
          }}
        >
          <svg
            width="48"
            height="48"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          <p style={{ marginTop: '16px', fontWeight: 500 }}>Chart rendering error</p>
          <p
            style={{
              marginTop: '8px',
              fontSize: '12px',
              color: isDarkTheme(theme) ? '#FCA5A5' : '#F87171',
            }}
          >
            {this.state.error?.message || 'Unknown error'}
          </p>
        </div>
      );
    }

    return this.props.children;
  }
}

/**
 * Placeholder for unsupported chart types
 */
const UnsupportedChart: React.FC<{ chartType: string; theme: string | VistralTheme }> = ({
  chartType,
  theme,
}) => (
  <div
    style={{
      width: '100%',
      height: '100%',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '24px',
      textAlign: 'center',
      color: isDarkTheme(theme) ? '#FCD34D' : '#D97706',
      backgroundColor: isDarkTheme(theme) ? 'rgba(120, 53, 15, 0.1)' : 'rgba(254, 243, 199, 0.5)',
      borderRadius: '8px',
    }}
  >
    <svg
      width="48"
      height="48"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
      <line x1="9" y1="9" x2="15" y2="15" />
      <line x1="15" y1="9" x2="9" y2="15" />
    </svg>
    <p style={{ marginTop: '16px', fontWeight: 500 }}>
      Unsupported chart type: "{chartType}"
    </p>
    <p
      style={{
        marginTop: '8px',
        fontSize: '12px',
        color: isDarkTheme(theme) ? '#FDE68A' : '#F59E0B',
      }}
    >
      Supported types: line, area, bar, column, singleValue, table, geo
    </p>
  </div>
);

/**
 * StreamChart Component
 * 
 * Universal chart component for streaming data visualization.
 * Automatically renders the appropriate chart based on the config.chartType property.
 * 
 * @example
 * ```tsx
 * <StreamChart
 *   config={{
 *     chartType: 'line',
 *     xAxis: 'timestamp',
 *     yAxis: 'value',
 *     legend: true,
 *   }}
 *   data={{
 *     columns: [
 *       { name: 'timestamp', type: 'datetime64' },
 *       { name: 'value', type: 'float64' },
 *     ],
 *     data: [...],
 *   }}
 *   theme="dark"
 * />
 * ```
 */
export const StreamChart: React.FC<StreamChartProps> = ({
  config,
  data,
  theme = 'dark',
  showTable = false,
  className,
  style,
  onConfigChange,
}) => {
  // If showTable is true, always render as table
  if (showTable) {
    const tableConfig: TableConfig = {
      chartType: 'table',
      tableStyles: {},
      tableWrap: false,
    };

    return (
      <ChartErrorBoundary theme={theme}>
        <DataTable
          config={tableConfig}
          data={data}
          theme={theme}
          className={className}
          style={style}
          onConfigChange={onConfigChange as (config: TableConfig) => void}
          maxRows={config.maxItems}
        />
      </ChartErrorBoundary>
    );
  }

  // Render appropriate chart based on config type
  const chartComponent = useMemo(() => {
    // Phase 2: Use Grammar Abstraction for Time Series
    if (isTimeSeriesConfig(config)) {
      const spec = compileTimeSeriesConfig(config, theme);
      return (
        <VistralChart
          spec={spec}
          source={data}
          className={className}
          style={style}
        />
      );
    }

    // Phase 2: Use Grammar Abstraction for Bar/Column
    if (isBarColumnConfig(config)) {
      const spec = compileBarColumnConfig(config, theme);
      return (
        <VistralChart
          spec={spec}
          source={data}
          className={className}
          style={style}
        />
      );
    }

    if (isSingleValueConfig(config)) {
      return (
        <SingleValueChart
          config={config}
          data={data}
          theme={theme}
          className={className}
          style={style}
        />
      );
    }

    if (isMultipleValueConfig(config)) {
      return (
        <MultipleValueChart
          config={config}
          data={data}
          theme={theme}
          className={className}
          style={style}
        />
      );
    }

    if (isTableConfig(config)) {
      return (
        <DataTable
          config={config}
          data={data}
          theme={theme}
          className={className}
          style={style}
          onConfigChange={onConfigChange as (config: TableConfig) => void}
          maxRows={config.maxItems}
        />
      );
    }

    if (isGeoConfig(config)) {
      return (
        <GeoChart
          config={config}
          data={data}
          theme={theme}
          className={className}
          style={style}
          maxItems={config.maxItems}
          onConfigChange={onConfigChange as (config: GeoChartConfig) => void}
        />
      );
    }

    if (isMarkdownConfig(config)) {
      return (
        <MarkdownChart
          config={config}
          data={data}
          theme={theme}
          className={className}
          style={style}
        />
      );
    }

    // Unsupported chart type
    return <UnsupportedChart chartType={config.chartType} theme={theme} />;
  }, [config, data, theme, className, style, onConfigChange]);

  return <ChartErrorBoundary theme={theme}>{chartComponent}</ChartErrorBoundary>;
};

export default StreamChart;

// Re-export individual chart components
export { SingleValueChart } from './SingleValueChart';
export { MultipleValueChart } from './MultipleValueChart';
export { DataTable } from './DataTable';
export { GeoChart } from './GeoChart';
export { MarkdownChart } from './MarkdownChart';
export type { MarkdownChartProps } from './MarkdownChart';
