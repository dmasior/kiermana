import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import type { AssetTimeline, CurrencyCode, PortfolioAnalytics } from '../types/portfolio';
import {
  escapeHtml,
  formatMoney,
  formatNumber,
  formatPercent,
  formatSignedMoney,
} from '../lib/formatters';
import { EChartBox } from './EChartBox';

interface LotsAnalysisChartProps {
  asset: AssetTimeline;
  analytics: PortfolioAnalytics;
  displayCurrency: CurrencyCode;
}

const ALLOCATION_PALETTE = [
  '#1d4ed8',
  '#047857',
  '#b45309',
  '#475569',
  '#0369a1',
  '#6d28d9',
  '#be123c',
  '#0f766e',
];

export function LotsAnalysisChart({
  asset,
  analytics,
  displayCurrency,
}: LotsAnalysisChartProps) {
  const assetList = useMemo(
    () => Object.values(analytics.assets).filter((a) => a.currentVolume > 0),
    [analytics.assets]
  );
  const showAllocation = assetList.length > 1;

  const lotsOption = useMemo<EChartsOption>(() => {
    const markers = asset.buyMarkers;
    const dates = markers.map((m) => m.date);
    const values = markers.map((m) => ({
      value: Number(m.pnlDisplay.toFixed(2)),
      itemStyle: {
        color: m.pnlDisplay >= 0 ? '#047857' : '#be123c',
        borderRadius: m.pnlDisplay >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3],
      },
      marker: m,
    }));

    return {
      backgroundColor: 'transparent',
      animationDuration: 350,
      grid: { left: 16, right: 16, top: 20, bottom: 28, containLabel: true },
      tooltip: {
        trigger: 'axis',
        axisPointer: {
          type: 'shadow',
          shadowStyle: { color: 'rgba(15, 23, 42, 0.04)' },
        },
        backgroundColor: '#ffffff',
        borderColor: '#cbd5e1',
        borderWidth: 1,
        extraCssText:
          'box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08); border-radius: 6px; padding: 10px 12px;',
        textStyle: { color: '#0f172a', fontSize: 12 },
        formatter: (params: unknown) => {
          const item = (Array.isArray(params) ? params[0] : params) as {
            dataIndex?: number;
          };
          const m = item?.dataIndex !== undefined ? markers[item.dataIndex] : undefined;
          if (!m) return '';
          const color = m.pnlDisplay >= 0 ? '#047857' : '#be123c';
          return `<div style="min-width:210px;font-variant-numeric:tabular-nums;">
            <div style="font-weight:700;color:#0f172a;margin-bottom:4px;">Zakup ${escapeHtml(
              m.date
            )}</div>
            <div style="display:flex;justify-content:space-between;gap:12px;">
              <span style="color:#475569;">Cena zakupu:</span>
              <span style="color:#0f172a;font-weight:600;">${formatMoney(
                m.weightedPriceDisplay,
                displayCurrency
              )}</span>
            </div>
            <div style="display:flex;justify-content:space-between;gap:12px;">
              <span style="color:#475569;">Wolumen:</span>
              <span style="color:#0f172a;">${formatNumber(m.totalVolume, 4)} szt.</span>
            </div>
            <div style="display:flex;justify-content:space-between;gap:12px;">
              <span style="color:#475569;">Zainwestowano:</span>
              <span style="color:#334155;">${formatMoney(
                m.totalValueDisplay,
                displayCurrency
              )}</span>
            </div>
            <div style="display:flex;justify-content:space-between;gap:12px;margin-top:6px;padding-top:6px;border-top:1px solid #e2e8f0;">
              <span style="color:#475569;">Wynik transzy:</span>
              <span style="font-weight:700;color:${color};">${formatSignedMoney(
                m.pnlDisplay,
                displayCurrency
              )} (${formatPercent(m.pnlPct)})</span>
            </div>
          </div>`;
        },
      },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: '#cbd5e1' } },
        axisTick: { lineStyle: { color: '#cbd5e1' } },
        axisLabel: { color: '#475569', fontSize: 11, rotate: dates.length > 10 ? 35 : 0 },
      },
      yAxis: {
        type: 'value',
        axisLine: { show: false },
        splitLine: { lineStyle: { color: '#e2e8f0', type: 'dashed' } },
        axisLabel: {
          color: '#475569',
          fontSize: 11,
          formatter: (v: number) =>
            `${new Intl.NumberFormat('pl-PL', { notation: 'compact' }).format(v)} ${displayCurrency}`,
        },
      },
      series: [
        {
          name: 'Wynik transzy',
          type: 'bar',
          barMaxWidth: 34,
          data: values,
        },
      ],
    };
  }, [asset, displayCurrency]);

  const allocationOption = useMemo<EChartsOption>(() => {
    return {
      backgroundColor: 'transparent',
      color: ALLOCATION_PALETTE,
      tooltip: {
        trigger: 'item',
        backgroundColor: '#ffffff',
        borderColor: '#cbd5e1',
        borderWidth: 1,
        extraCssText:
          'box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08); border-radius: 6px; padding: 8px 10px;',
        textStyle: { color: '#0f172a', fontSize: 12 },
        formatter: (p: unknown) => {
          const d = p as { name: string; value: number; percent: number };
          return `<div style="font-variant-numeric:tabular-nums;"><strong>${escapeHtml(
            d.name
          )}</strong><br/>${formatMoney(d.value, displayCurrency)} (${d.percent}%)</div>`;
        },
      },
      series: [
        {
          type: 'pie',
          radius: ['48%', '76%'],
          itemStyle: { borderColor: '#ffffff', borderWidth: 2, borderRadius: 4 },
          label: { color: '#334155', fontSize: 12, formatter: '{b}: {d}%' },
          labelLine: { lineStyle: { color: '#94a3b8' } },
          data: assetList.map((a) => ({
            name: a.ticker,
            value: Number(a.marketValueDisplay.toFixed(2)),
          })),
        },
      ],
    };
  }, [assetList, displayCurrency]);

  return (
    <div className={`grid grid-cols-1 ${showAllocation ? 'lg:grid-cols-3' : ''} gap-4`}>
      <section
        aria-labelledby="lots-analysis-heading"
        className={`rounded-lg bg-white border border-slate-200 p-4 sm:p-5 space-y-3 ${
          showAllocation ? 'lg:col-span-2' : ''
        }`}
      >
        <div>
          <h2 id="lots-analysis-heading" className="text-base font-semibold text-slate-900">
            Wynik poszczególnych dni zakupu — {asset.ticker}
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Które zakupy są obecnie na plusie, a które pod wodą (w {displayCurrency}).
          </p>
        </div>
        {asset.buyMarkers.length === 0 ? (
          <div className="h-[290px] flex items-center justify-center text-xs text-slate-600">
            Brak zarejestrowanych zakupów dla tego instrumentu.
          </div>
        ) : (
          <EChartBox
            option={lotsOption}
            height={290}
            ariaLabel={`Wynik poszczególnych dni zakupu dla ${asset.ticker} w ${displayCurrency}`}
          />
        )}
      </section>

      {showAllocation && (
        <section
          aria-labelledby="allocation-chart-heading"
          className="rounded-lg bg-white border border-slate-200 p-4 sm:p-5 space-y-3"
        >
          <div>
            <h2
              id="allocation-chart-heading"
              className="text-base font-semibold text-slate-900"
            >
              Alokacja aktywów
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">Udział instrumentów w portfelu.</p>
          </div>
          <EChartBox
            option={allocationOption}
            height={290}
            ariaLabel="Alokacja aktywów w portfelu"
          />
        </section>
      )}
    </div>
  );
}
