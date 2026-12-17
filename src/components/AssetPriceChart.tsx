import { useEffect, useMemo, useRef, useState } from 'react';
import type { EChartsOption } from 'echarts';
import { Check, Edit3, FileUp, Info } from 'lucide-react';
import type { AssetTimeline, CurrencyCode, TradeDayMarker } from '../types/portfolio';
import {
  escapeHtml,
  formatFxRate,
  formatMoney,
  formatNumber,
  formatPercent,
  formatSignedMoney,
} from '../lib/formatters';
import { EChartBox } from './EChartBox';

interface AssetPriceChartProps {
  asset: AssetTimeline;
  displayCurrency: CurrencyCode;
  accountCurrency: CurrencyCode;
  customYahooSymbol: string;
  onApplyCustomYahooSymbol: (ticker: string, symbol: string) => void;
  onImportPriceCsv: (ticker: string, file: File) => void;
  isDemoMode?: boolean;
}

type RangePreset = '1M' | '3M' | '6M' | 'YTD' | 'ALL';

function computeZoomStart(dates: string[], preset: RangePreset): number {
  if (dates.length === 0 || preset === 'ALL') return 0;
  const lastDate = dates[dates.length - 1];
  const lastMs = Date.parse(lastDate);
  let targetDate = dates[0];

  if (preset === 'YTD') {
    targetDate = `${lastDate.slice(0, 4)}-01-01`;
  } else {
    const days = preset === '1M' ? 31 : preset === '3M' ? 92 : 183;
    targetDate = new Date(lastMs - days * 86400_000).toISOString().slice(0, 10);
  }
  const idx = dates.findIndex((d) => d >= targetDate);
  if (idx <= 0) return 0;
  return Math.floor((idx / dates.length) * 100);
}

export function AssetPriceChart({
  asset,
  displayCurrency,
  accountCurrency,
  customYahooSymbol,
  onApplyCustomYahooSymbol,
  onImportPriceCsv,
  isDemoMode = false,
}: AssetPriceChartProps) {
  const [range, setRange] = useState<RangePreset>('ALL');
  const [editingSymbol, setEditingSymbol] = useState(false);
  const [symbolDraft, setSymbolDraft] = useState(
    customYahooSymbol || asset.yahooSymbol || ''
  );
  const [showAvgLine, setShowAvgLine] = useState(true);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setEditingSymbol(false);
    setSymbolDraft(customYahooSymbol || asset.yahooSymbol || '');
  }, [asset.ticker, customYahooSymbol, asset.yahooSymbol]);

  const isConverted = displayCurrency !== accountCurrency;
  const safeTicker = escapeHtml(asset.ticker);
  const stooqDownloadUrl = `https://stooq.pl/q/d/l/?s=${encodeURIComponent(
    asset.ticker.toLowerCase()
  )}&i=d`;

  const option = useMemo<EChartsOption>(() => {
    const dates = asset.points.map((p) => p.date);
    const prices = asset.points.map((p) => Number(p.priceDisplay.toFixed(4)));
    const avgCosts = asset.points.map((p) =>
      p.avgCostDisplay !== null ? Number(p.avgCostDisplay.toFixed(4)) : null
    );

    const pointByDate = new Map(asset.points.map((p) => [p.date, p]));
    const buyByDate = new Map<string, TradeDayMarker>(
      asset.buyMarkers.map((m) => [m.date, m])
    );
    const sellByDate = new Map<string, TradeDayMarker>(
      asset.sellMarkers.map((m) => [m.date, m])
    );

    const maxBuyVal = Math.max(
      1,
      ...asset.buyMarkers.map((m) => m.totalValueDisplay)
    );
    const buyScatterData = asset.buyMarkers.map((m) => ({
      value: [m.date, Number(m.weightedPriceDisplay.toFixed(4))],
      symbolSize: 10 + Math.round(Math.sqrt(m.totalValueDisplay / maxBuyVal) * 12),
      marker: m,
    }));

    const maxSellVal = Math.max(
      1,
      ...asset.sellMarkers.map((m) => m.totalValueDisplay)
    );
    const sellScatterData = asset.sellMarkers.map((m) => ({
      value: [m.date, Number(m.weightedPriceDisplay.toFixed(4))],
      symbolSize: 11 + Math.round(Math.sqrt(m.totalValueDisplay / maxSellVal) * 10),
      marker: m,
    }));

    const startPct = computeZoomStart(dates, range);

    return {
      backgroundColor: 'transparent',
      animationDuration: 350,
      grid: {
        left: 16,
        right: 20,
        top: 32,
        bottom: 72,
        containLabel: true,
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
          type: 'cross',
          lineStyle: { color: '#94a3b8', type: 'dashed' },
          crossStyle: { color: '#94a3b8' },
          label: {
            backgroundColor: '#334155',
            color: '#ffffff',
            fontSize: 11,
          },
        },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const first = list[0] as { axisValue?: string } | undefined;
          const date = first?.axisValue || '';
          const pt = pointByDate.get(date);
          if (!pt) return escapeHtml(date);

          const buy = buyByDate.get(date);
          const sell = sellByDate.get(date);

          let html = `<div style="min-width:240px;font-variant-numeric:tabular-nums;">`;
          html += `<div style="font-weight:700;color:#0f172a;margin-bottom:6px;display:flex;justify-content:space-between;gap:12px;">
            <span>${escapeHtml(date)}</span>
            ${
              isConverted
                ? `<span style="color:#1d4ed8;font-weight:600;">1 ${escapeHtml(
                    accountCurrency
                  )} = ${formatFxRate(pt.fxRate)} ${escapeHtml(displayCurrency)}</span>`
                : ''
            }
          </div>`;

          html += `<div style="display:flex;justify-content:space-between;gap:16px;margin-bottom:3px;">
            <span style="color:#475569;">Cena (${safeTicker}):</span>
            <span style="font-weight:600;color:#1d4ed8;">${formatMoney(
              pt.priceDisplay,
              displayCurrency
            )}</span>
          </div>`;

          if (isConverted) {
            html += `<div style="display:flex;justify-content:space-between;gap:16px;margin-bottom:3px;">
              <span style="color:#475569;">Cena w ${escapeHtml(accountCurrency)}:</span>
              <span style="color:#334155;">${formatMoney(
                pt.priceAccount,
                accountCurrency
              )}</span>
            </div>`;
          }

          if (pt.avgCostDisplay !== null) {
            html += `<div style="display:flex;justify-content:space-between;gap:16px;margin-bottom:3px;">
              <span style="color:#475569;">Średnia cena zakupu (DCA):</span>
              <span style="font-weight:600;color:#b45309;">${formatMoney(
                pt.avgCostDisplay,
                displayCurrency
              )}</span>
            </div>`;
          }

          html += `<div style="display:flex;justify-content:space-between;gap:16px;margin-bottom:3px;">
            <span style="color:#475569;">Posiadany wolumen:</span>
            <span style="color:#0f172a;font-weight:500;">${formatNumber(
              pt.volume,
              4
            )} szt.</span>
          </div>`;

          if (buy) {
            const pnlColor = buy.pnlDisplay >= 0 ? '#047857' : '#be123c';
            html += `<div style="margin-top:8px;padding-top:8px;border-top:1px solid #e2e8f0;">
              <div style="font-weight:700;color:#047857;margin-bottom:4px;">● ZAKUP (${
                buy.trades.length
              } ${buy.trades.length === 1 ? 'zlecenie' : 'zlecenia'})</div>
              <div style="display:flex;justify-content:space-between;gap:12px;">
                <span style="color:#475569;">Cena zakupu:</span>
                <span style="color:#0f172a;font-weight:600;">${formatMoney(
                  buy.weightedPriceDisplay,
                  displayCurrency
                )}</span>
              </div>
              <div style="display:flex;justify-content:space-between;gap:12px;">
                <span style="color:#475569;">Kupiono:</span>
                <span style="color:#0f172a;">${formatNumber(
                  buy.totalVolume,
                  4
                )} szt. (${formatMoney(buy.totalValueDisplay, displayCurrency)})</span>
              </div>
              <div style="display:flex;justify-content:space-between;gap:12px;margin-top:2px;">
                <span style="color:#475569;">Wynik tej transzy dziś:</span>
                <span style="font-weight:700;color:${pnlColor};">${formatSignedMoney(
                  buy.pnlDisplay,
                  displayCurrency
                )} (${formatPercent(buy.pnlPct)})</span>
              </div>
            </div>`;
          }

          if (sell) {
            html += `<div style="margin-top:8px;padding-top:8px;border-top:1px solid #e2e8f0;">
              <div style="font-weight:700;color:#be123c;margin-bottom:4px;">◆ SPRZEDAŻ (${
                sell.trades.length
              })</div>
              <div style="display:flex;justify-content:space-between;gap:12px;">
                <span style="color:#475569;">Cena sprzedaży:</span>
                <span style="color:#0f172a;font-weight:600;">${formatMoney(
                  sell.weightedPriceDisplay,
                  displayCurrency
                )}</span>
              </div>
              <div style="display:flex;justify-content:space-between;gap:12px;">
                <span style="color:#475569;">Sprzedano:</span>
                <span style="color:#0f172a;">${formatNumber(
                  sell.totalVolume,
                  4
                )} szt. (${formatMoney(sell.totalValueDisplay, displayCurrency)})</span>
              </div>
            </div>`;
          }

          html += `</div>`;
          return html;
        },
      },
      legend: {
        top: 0,
        right: 0,
        textStyle: { color: '#475569', fontSize: 12 },
        itemWidth: 12,
        itemHeight: 8,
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
        scale: true,
        axisLine: { show: false },
        splitLine: { lineStyle: { color: '#e2e8f0', type: 'dashed' } },
        axisLabel: {
          color: '#475569',
          fontSize: 11,
          formatter: (v: number) =>
            `${new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 2 }).format(v)} ${displayCurrency}`,
        },
      },
      dataZoom: [
        {
          type: 'inside',
          start: startPct,
          end: 100,
        },
        {
          type: 'slider',
          start: startPct,
          end: 100,
          height: 24,
          bottom: 10,
          borderColor: '#e2e8f0',
          backgroundColor: '#f8fafc',
          fillerColor: 'rgba(29, 78, 216, 0.12)',
          handleStyle: { color: '#1d4ed8', borderColor: '#1e40af' },
          moveHandleStyle: { color: '#94a3b8' },
          dataBackground: {
            lineStyle: { color: '#cbd5e1' },
            areaStyle: { color: '#e2e8f0' },
          },
          selectedDataBackground: {
            lineStyle: { color: '#1d4ed8' },
            areaStyle: { color: 'rgba(29, 78, 216, 0.14)' },
          },
          textStyle: { color: '#475569', fontSize: 11 },
        },
      ],
      series: [
        {
          name: `Cena ${asset.ticker}`,
          type: 'line',
          data: prices,
          showSymbol: false,
          smooth: false,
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
          z: 2,
        },
        ...(showAvgLine
          ? [
              {
                name: 'Średnia cena zakupu (DCA)',
                type: 'line' as const,
                data: avgCosts,
                showSymbol: false,
                step: 'end' as const,
                lineStyle: { width: 1.6, color: '#b45309', type: 'dashed' as const },
                itemStyle: { color: '#b45309' },
                z: 3,
              },
            ]
          : []),
        {
          name: 'Miejsca zakupu',
          type: 'scatter',
          data: buyScatterData,
          itemStyle: {
            color: '#047857',
            borderColor: '#ffffff',
            borderWidth: 2,
            shadowBlur: 0,
          },
          emphasis: {
            scale: 1.2,
          },
          z: 6,
        },
        ...(sellScatterData.length > 0
          ? [
              {
                name: 'Miejsca sprzedaży',
                type: 'scatter' as const,
                symbol: 'diamond',
                data: sellScatterData,
                itemStyle: {
                  color: '#be123c',
                  borderColor: '#ffffff',
                  borderWidth: 2,
                  shadowBlur: 0,
                },
                emphasis: {
                  scale: 1.2,
                },
                z: 6,
              },
            ]
          : []),
      ],
    };
  }, [asset, displayCurrency, accountCurrency, isConverted, range, showAvgLine, safeTicker]);

  return (
    <section
      aria-labelledby="asset-price-chart-heading"
      className="rounded-lg bg-white border border-slate-200 p-4 sm:p-5 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2
              id="asset-price-chart-heading"
              className="text-base font-semibold text-slate-900"
            >
              {asset.instrument}{' '}
              <span className="text-blue-700 font-medium text-sm">({asset.ticker})</span>
            </h2>
            <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 text-xs font-medium">
              {asset.category}
            </span>
            <span
              className={`px-2 py-0.5 rounded text-xs font-medium border ${
                asset.priceSource === 'yahoo'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              {asset.priceSource === 'yahoo'
                ? `Notowania: ${asset.yahooSymbol}`
                : 'Interpolacja z punktów XLSX'}
            </span>
          </div>
          <p className="text-xs text-slate-600 mt-1 leading-relaxed">
            Zielone punkty oznaczają Twoje zakupy (rozmiar proporcjonalny do kwoty). Najedź na
            punkt, aby zobaczyć szczegóły i aktualny wynik transzy.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Import CSV daily prices (100% offline Stooq / Yahoo CSV) */}
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            aria-label={`Importuj plik CSV z notowaniami dla ${asset.ticker}`}
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportPriceCsv(asset.ticker, f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => csvInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white hover:bg-slate-50 border border-slate-300 text-xs font-medium text-slate-700 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            title="Wgraj dzienną historię cen z pliku CSV (Stooq.pl lub Yahoo Finance)"
          >
            <FileUp aria-hidden="true" className="w-3.5 h-3.5 text-slate-600" />
            Import CSV cen
          </button>

          {/* Yahoo symbol override (hidden in offline demo mode) */}
          {!isDemoMode &&
            (editingSymbol ? (
              <form
                className="inline-flex items-center gap-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  onApplyCustomYahooSymbol(asset.ticker, symbolDraft.trim());
                  setEditingSymbol(false);
                }}
              >
                <label htmlFor="yahoo-symbol-input" className="sr-only">
                  Symbol Yahoo Finance dla {asset.ticker}
                </label>
                <input
                  id="yahoo-symbol-input"
                  type="text"
                  value={symbolDraft}
                  onChange={(e) => setSymbolDraft(e.target.value)}
                  placeholder="np. CNDX.L"
                  className="w-28 px-2 py-1.5 rounded-md bg-white border border-slate-300 text-xs font-medium text-slate-900 placeholder:text-slate-500 focus:border-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                />
                <button
                  type="submit"
                  aria-label="Zastosuj symbol Yahoo"
                  className="p-1.5 rounded-md bg-slate-900 text-white hover:bg-slate-800 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                  title="Zastosuj symbol Yahoo"
                >
                  <Check aria-hidden="true" className="w-3.5 h-3.5" />
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setSymbolDraft(customYahooSymbol || asset.yahooSymbol || '');
                  setEditingSymbol(true);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white hover:bg-slate-50 border border-slate-300 text-xs font-medium text-slate-700 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                title="Zmień mapowanie symbolu na Yahoo Finance"
              >
                <Edit3 aria-hidden="true" className="w-3.5 h-3.5 text-slate-600" />
                Symbol Yahoo
              </button>
            ))}

          {/* Toggle DCA line */}
          <button
            type="button"
            aria-pressed={showAvgLine}
            onClick={() => setShowAvgLine((v) => !v)}
            className={`px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
              showAvgLine
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            Linia DCA
          </button>

          {/* Range presets */}
          <div
            role="tablist"
            aria-label="Zakres czasu wykresu"
            className="inline-flex items-center rounded-md bg-slate-100 border border-slate-200 p-0.5"
          >
            {(['1M', '3M', '6M', 'YTD', 'ALL'] as RangePreset[]).map((p) => (
              <button
                key={p}
                type="button"
                role="tab"
                aria-selected={range === p}
                onClick={() => setRange(p)}
                className={`px-2.5 py-1 rounded text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                  range === p
                    ? 'bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {p === 'ALL' ? 'Wszystko' : p}
              </button>
            ))}
          </div>
        </div>
      </div>

      {asset.priceSource === 'xlsx-fallback' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900">
          <div className="flex items-start gap-2">
            <Info aria-hidden="true" className="w-4 h-4 shrink-0 text-amber-700 mt-0.5" />
            <span>
              Wykres łączy ceny z Twoich transakcji i dnia raportu (brak dziennych notowań online).
              Możesz wgrać historię dzienną z{' '}
              <a
                href={stooqDownloadUrl}
                target="_blank"
                rel="noreferrer"
                className="underline font-medium text-blue-700 hover:text-blue-900"
              >
                Stooq.pl (CSV)
              </a>{' '}
              przyciskiem „Import CSV cen”.
            </span>
          </div>
        </div>
      )}

      <EChartBox
        option={option}
        height={410}
        ariaLabel={`Wykres ceny ${asset.instrument} (${asset.ticker}) w ${displayCurrency}`}
      />
    </section>
  );
}
