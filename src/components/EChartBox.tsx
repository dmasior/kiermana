import { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';

interface EChartBoxProps {
  option: EChartsOption;
  height?: number | string;
  className?: string;
  ariaLabel?: string;
}

export function EChartBox({
  option,
  height = 380,
  className = '',
  ariaLabel,
}: EChartBoxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = echarts.init(el, undefined, { renderer: 'canvas' });
    chartRef.current = chart;

    const observer = new ResizeObserver(() => {
      try {
        if (!chart.isDisposed()) chart.resize();
      } catch {
        // Ignore resize error during unmount
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!chartRef.current) return;
    try {
      chartRef.current.setOption(option, { notMerge: true });
      setRenderError(null);
    } catch (err) {
      console.error('ECharts setOption error:', err);
      setRenderError(
        err instanceof Error ? err.message : 'Błąd renderowania wykresu'
      );
    }
  }, [option]);

  if (renderError) {
    return (
      <div
        role="alert"
        style={{ height: typeof height === 'number' ? `${height}px` : height }}
        className="flex items-center justify-center rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 p-4 text-center"
      >
        Nie udało się wyrenderować wykresu: {renderError}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      role={ariaLabel ? 'img' : undefined}
      aria-label={ariaLabel}
      style={{
        height: typeof height === 'number' ? `${height}px` : height,
        width: '100%',
      }}
      className={className}
    />
  );
}
