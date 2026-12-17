import { useMemo, useState } from 'react';
import type { EChartsOption } from 'echarts';
import type { PortfolioAnalytics } from '../types/portfolio';
import {
  escapeHtml,
  formatMoney,
  formatPercent,
  formatSignedMoney,
} from '../lib/formatters';
import { EChartBox } from './EChartBox';

interface PortfolioValueChartProps {
  analytics: PortfolioAnalytics;
}

type ViewMode = 'value-vs-deposits' | 'pnl-amount' | 'pnl-pct';

function buildZeroSplitGradient(
  minVal: number,
  maxVal: number,
  positiveColor: string,
  negativeColor: string
) {
  if (minVal >= 0) return positiveColor;
  if (maxVal <= 0) return negativeColor;

  const span = maxVal - minVal;
  const zeroRatio = span > 0 ? Math.max(0, Math.min(1, maxVal / span)) : 0.5;
  const eps = 0.0001;
  const beforeZero = Math.max(0, zeroRatio - eps);
  const afterZero = Math.min(1, zeroRatio + eps);

  return {
    type: 'linear' as const,
    x: 0,
    y: 0,
    x2: 0,
    y2: 1,
    colorStops: [
      { offset: 0, color: positiveColor },
      { offset: beforeZero, color: positiveColor },
      { offset: afterZero, color: negativeColor },
      { offset: 1, color: negativeColor },
    ],
  };
}

function computePnlAxisBounds(values: number[]): { yMin: number; yMax: number } {
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) return { yMin: -1, yMax: 1 };

  const rawMin = Math.min(...finite, 0);
  const rawMax = Math.max(...finite, 0);

  if (rawMin === rawMax) {
    return { yMin: rawMin - 1, yMax: rawMax + 1 };
  }

  const pad = (rawMax - rawMin) * 0.12;
  const yMin = rawMin < 0 ? rawMin - pad : 0;
  const yMax = rawMax > 0 ? rawMax + pad : 0;
  return {
    yMin: Number(yMin.toFixed(4)),
    yMax: Number(yMax.toFixed(4)),
  };
}

export function PortfolioValueChart({ analytics }: PortfolioValueChartProps) {
  const [mode, setMode] = useState<ViewMode>('value-vs-deposits');
  const cur = analytics.displayCurrency;

  const option = useMemo<EChartsOption>(() => {
    const timeline = analytics.portfolioTimeline;
    const dates = timeline.map((p) => p.date);
    const pointByDate = new Map(timeline.map((p) => [p.date, p]));

    if (mode === 'value-vs-deposits') {
      return {
        backgroundColor: 'transparent',
        animationDuration: 350,
        grid: { left: 16, right: 20, top: 34, bottom: 32, containLabel: true },
        legend: {
          top: 0,
          right: 0,
          textStyle: { color: '#475569', fontSize: 12 },
        },
        tooltip: {
          trigger: 'axis',
          backgroundColor: '#ffffff',
          borderColor: '#cbd5e1',
          borderWidth: 1,
          extraCssText:
            'box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08); border-radius: 6px; padding: 10px 12px;',
          textStyle: { color: '#0f172a', fontSize: 12 },
          axisPointer: {
            lineStyle: { color: '#94a3b8', type: 'dashed' },
          },
          formatter: (params: unknown) => {
            const list = Array.isArray(params) ? params : [params];
            const date = (list[0] as { axisValue?: string })?.axisValue || '';
            const pt = pointByDate.get(date);
            if (!pt) return escapeHtml(date);
            const pnlColor = pt.totalPnlDisplay >= 0 ? '#047857' : '#be123c';
            return `<div style="min-width:220px;font-variant-numeric:tabular-nums;">
              <div style="font-weight:700;color:#0f172a;margin-bottom:6px;">${escapeHtml(date)}</div>
              <div style="display:flex;justify-content:space-between;gap:14px;margin-bottom:2px;">
                <span style="color:#475569;">Wartość portfela:</span>
                <span style="font-weight:600;color:#1d4ed8;">${formatMoney(
                  pt.totalValueDisplay,
                  cur
                )}</span>
              </div>
              <div style="display:flex;justify-content:space-between;gap:14px;">
                <span style="color:#475569;">Wpłaty netto:</span>
                <span style="color:#334155;font-weight:500;">${formatMoney(
                  pt.investedCapitalDisplay,
                  cur
                )}</span>
              </div>
              <div style="display:flex;justify-content:space-between;gap:14px;margin-top:6px;padding-top:6px;border-top:1px solid #e2e8f0;">
                <span style="color:#475569;">Zysk / Strata:</span>
                <span style="font-weight:700;color:${pnlColor};">${formatSignedMoney(
                  pt.totalPnlDisplay,
                  cur
                )} (${formatPercent(pt.totalPnlPct)})</span>
              </div>
            </div>`;
          },
        },
        xAxis: {
          type: 'category',
          data: dates,
          boundaryGap: false,
          axisLine: { lineStyle: { color: '#cbd5e1' } },
          axisTick: { lineStyle: { color: '#cbd5e1' } },
          axisLabel: { color: '#475569', fontSize: 11 },
        },
        yAxis: {
          type: 'value',
          axisLine: { show: false },
          splitLine: { lineStyle: { color: '#e2e8f0', type: 'dashed' } },
          axisLabel: {
            color: '#475569',
            fontSize: 11,
            formatter: (v: number) =>
              `${new Intl.NumberFormat('pl-PL', { notation: 'compact' }).format(v)} ${cur}`,
          },
        },
        series: [
          {
            name: 'Wartość portfela',
            type: 'line',
            data: timeline.map((p) => Number(p.totalValueDisplay.toFixed(2))),
            showSymbol: false,
            lineStyle: { width: 2, color: '#1d4ed8' },
            itemStyle: { color: '#1d4ed8' },
            areaStyle: {
              color: {
                type: 'linear',
                x: 0,
                y: 0,
                x2: 0,
                y2: 1,
                colorStops: [
                  { offset: 0, color: 'rgba(29, 78, 216, 0.08)' },
                  { offset: 1, color: 'rgba(29, 78, 216, 0.00)' },
                ],
              },
            },
          },
          {
            name: 'Wpłaty netto (kapitał)',
            type: 'line',
            step: 'end',
            data: timeline.map((p) => Number(p.investedCapitalDisplay.toFixed(2))),
            showSymbol: false,
            lineStyle: { width: 1.6, color: '#64748b', type: 'dashed' },
            itemStyle: { color: '#64748b' },
          },
        ],
      };
    }

    const isPct = mode === 'pnl-pct';
    const values = timeline.map((p) =>
      Number((isPct ? p.totalPnlPct : p.totalPnlDisplay).toFixed(2))
    );
    const { yMin, yMax } = computePnlAxisBounds(values);
    const lineColor = buildZeroSplitGradient(yMin, yMax, '#047857', '#be123c');
    const areaColor = buildZeroSplitGradient(
      yMin,
      yMax,
      'rgba(4, 120, 87, 0.12)',
      'rgba(190, 18, 60, 0.12)'
    );

    return {
      backgroundColor: 'transparent',
      animationDuration: 350,
      grid: { left: 16, right: 20, top: 24, bottom: 32, containLabel: true },
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#ffffff',
        borderColor: '#cbd5e1',
        borderWidth: 1,
        extraCssText:
          'box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08); border-radius: 6px; padding: 10px 12px;',
        textStyle: { color: '#0f172a', fontSize: 12 },
        axisPointer: {
          lineStyle: { color: '#94a3b8', type: 'dashed' },
        },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const date = (list[0] as { axisValue?: string })?.axisValue || '';
          const pt = pointByDate.get(date);
          if (!pt) return escapeHtml(date);
          const color = pt.totalPnlDisplay >= 0 ? '#047857' : '#be123c';
          return `<div style="min-width:200px;font-variant-numeric:tabular-nums;">
            <div style="font-weight:700;color:#0f172a;margin-bottom:4px;">${escapeHtml(date)}</div>
            <div style="font-weight:700;color:${color};font-size:13px;">
              ${formatSignedMoney(pt.totalPnlDisplay, cur)} (${formatPercent(pt.totalPnlPct)})
            </div>
            <div style="color:#475569;font-size:11px;margin-top:4px;">
              Portfel: ${formatMoney(pt.totalValueDisplay, cur)} • Wpłaty: ${formatMoney(
            pt.investedCapitalDisplay,
            cur
          )}
            </div>
          </div>`;
        },
      },
      xAxis: {
        type: 'category',
        data: dates,
        boundaryGap: false,
        axisLine: { lineStyle: { color: '#cbd5e1' } },
        axisTick: { lineStyle: { color: '#cbd5e1' } },
        axisLabel: { color: '#475569', fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        min: yMin,
        max: yMax,
        axisLine: { show: false },
        splitLine: { lineStyle: { color: '#e2e8f0', type: 'dashed' } },
        axisLabel: {
          color: '#475569',
          fontSize: 11,
          formatter: (v: number) =>
            isPct
              ? `${Number(v.toFixed(1))}%`
              : `${new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 0 }).format(v)} ${cur}`,
        },
      },
      series: [
        {
          name: isPct ? 'Stopa zwrotu %' : `Zysk / Strata (${cur})`,
          type: 'line',
          data: values,
          showSymbol: false,
          lineStyle: { width: 2, color: lineColor },
          itemStyle: {
            color: (values[values.length - 1] ?? 0) >= 0 ? '#047857' : '#be123c',
          },
          areaStyle: {
            origin: 0,
            color: areaColor,
          },
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { color: '#94a3b8', type: 'solid', width: 1 },
            data: [{ yAxis: 0 }],
          },
        },
      ],
    };
  }, [analytics, cur, mode]);

  return (
    <section
      aria-labelledby="portfolio-value-chart-heading"
      className="rounded-lg bg-white border border-slate-200 p-4 sm:p-5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            id="portfolio-value-chart-heading"
            className="text-base font-semibold text-slate-900"
          >
            Wartość portfela i wynik w czasie
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Porównanie wartości rynkowej ze skumulowanymi wpłatami w walucie {cur}.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Widok wykresu wartości portfela"
          className="inline-flex items-center rounded-md bg-slate-100 border border-slate-200 p-0.5 text-xs"
        >
          {(
            [
              { id: 'value-vs-deposits', label: 'Wartość vs Wpłaty' },
              { id: 'pnl-amount', label: `Zysk (${cur})` },
              { id: 'pnl-pct', label: 'Zysk (%)' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={mode === tab.id}
              onClick={() => setMode(tab.id)}
              className={`px-2.5 py-1 rounded font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                mode === tab.id
                  ? 'bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <EChartBox
        option={option}
        height={330}
        ariaLabel={`Wykres wartości portfela i wyniku w czasie (${cur})`}
      />
    </section>
  );
}
