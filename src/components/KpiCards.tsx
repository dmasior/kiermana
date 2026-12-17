import {
  Coins,
  Scale,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type { AssetTimeline, PortfolioAnalytics } from '../types/portfolio';
import {
  formatFxRate,
  formatMoney,
  formatNumber,
  formatPercent,
  formatSignedMoney,
} from '../lib/formatters';

interface KpiCardsProps {
  analytics: PortfolioAnalytics;
  selectedAsset: AssetTimeline | null;
}

export function KpiCards({ analytics, selectedAsset }: KpiCardsProps) {
  const cur = analytics.displayCurrency;
  const pnlPositive = analytics.totalPnlDisplay >= 0;
  const unrealizedPositive = analytics.unrealizedPnlDisplay >= 0;

  return (
    <section aria-labelledby="kpi-summary-heading" className="space-y-3">
      <h2 id="kpi-summary-heading" className="sr-only">
        Podsumowanie portfela
      </h2>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Total Portfolio Value */}
        <div className="rounded-lg bg-white border border-slate-200 p-4 sm:p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-600 text-xs font-medium">
            <span>Wartość portfela</span>
            <Wallet aria-hidden="true" className="w-4 h-4 text-slate-500" />
          </div>
          <div className="mt-2.5">
            <div className="text-2xl font-semibold text-slate-900 tracking-tight tabular-nums">
              {formatMoney(analytics.totalValueDisplay, cur)}
            </div>
            <div className="text-xs text-slate-600 mt-1.5 flex items-center justify-between gap-2 tabular-nums">
              <span>Aktywa: {formatMoney(analytics.holdingsValueDisplay, cur)}</span>
              <span>Gotówka: {formatMoney(analytics.cashBalanceDisplay, cur)}</span>
            </div>
          </div>
        </div>

        {/* Card 2: Invested Capital */}
        <div className="rounded-lg bg-white border border-slate-200 p-4 sm:p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-600 text-xs font-medium">
            <span>Wpłaty netto (kapitał)</span>
            <Coins aria-hidden="true" className="w-4 h-4 text-slate-500" />
          </div>
          <div className="mt-2.5">
            <div className="text-2xl font-semibold text-slate-900 tracking-tight tabular-nums">
              {formatMoney(analytics.netDepositsDisplay, cur)}
            </div>
            <div className="text-xs text-slate-600 mt-1.5 tabular-nums">
              Koszt otwartych pozycji: {formatMoney(analytics.costBasisDisplay, cur)}
            </div>
          </div>
        </div>

        {/* Card 3: Total P&L */}
        <div className="rounded-lg bg-white border border-slate-200 p-4 sm:p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-600 text-xs font-medium">
            <span>Zysk / Strata łącznie</span>
            {pnlPositive ? (
              <TrendingUp aria-hidden="true" className="w-4 h-4 text-emerald-700" />
            ) : (
              <TrendingDown aria-hidden="true" className="w-4 h-4 text-rose-700" />
            )}
          </div>
          <div className="mt-2.5">
            <div
              className={`text-2xl font-semibold tracking-tight tabular-nums ${
                pnlPositive ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {formatSignedMoney(analytics.totalPnlDisplay, cur)}
            </div>
            <div className="mt-1.5 flex items-center gap-2 text-xs tabular-nums">
              <span
                className={`inline-flex items-center px-1.5 py-0.5 rounded font-semibold border ${
                  pnlPositive
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-rose-50 text-rose-800 border-rose-200'
                }`}
              >
                {formatPercent(analytics.totalPnlPct)}
              </span>
              <span className="text-slate-600 truncate">
                Otwarte:{' '}
                <span
                  className={`font-medium ${
                    unrealizedPositive ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {formatPercent(analytics.unrealizedPnlPct)}
                </span>
              </span>
            </div>
          </div>
        </div>

        {/* Card 4: Selected Asset Avg Buy vs Current */}
        <div className="rounded-lg bg-white border border-slate-200 p-4 sm:p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-600 text-xs font-medium">
            <span>
              {selectedAsset
                ? `${selectedAsset.ticker} — Śr. cena vs bieżąca`
                : 'Pozycje i odsetki'}
            </span>
            <Scale aria-hidden="true" className="w-4 h-4 text-slate-500" />
          </div>
          {selectedAsset ? (
            selectedAsset.currentVolume > 0 ? (
              <div className="mt-2.5">
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-semibold text-slate-900 tracking-tight tabular-nums">
                    {formatMoney(selectedAsset.latestPriceDisplay, cur)}
                  </span>
                </div>
                <div className="text-xs text-slate-600 mt-1.5 flex items-center justify-between gap-2 tabular-nums">
                  <span>
                    Śr. zakup:{' '}
                    <strong className="text-amber-800 font-semibold">
                      {formatMoney(selectedAsset.avgCostDisplay, cur)}
                    </strong>
                  </span>
                  <span>{formatNumber(selectedAsset.currentVolume, 4)} szt.</span>
                </div>
              </div>
            ) : (
              <div className="mt-2.5">
                <div className="text-lg font-semibold text-slate-800">Pozycja zamknięta</div>
                <div className="text-xs text-slate-600 mt-1.5 tabular-nums">
                  Zrealizowany wynik:{' '}
                  <strong
                    className={`font-semibold ${
                      selectedAsset.realizedPnlAccount >= 0
                        ? 'text-emerald-700'
                        : 'text-rose-700'
                    }`}
                  >
                    {formatSignedMoney(
                      selectedAsset.realizedPnlAccount * analytics.effectiveSpotFx,
                      cur
                    )}
                  </strong>
                </div>
              </div>
            )
          ) : (
            <div className="mt-2.5 text-xs text-slate-600 tabular-nums">
              Dywidendy: {formatMoney(analytics.dividendsDisplay, cur)} • Odsetki netto:{' '}
              {formatMoney(analytics.interestNetDisplay, cur)}
            </div>
          )}
        </div>
      </div>

      {/* FX Attribution strip when viewing USD/EUR account in PLN with historical NBP rates */}
      {analytics.fxAttribution && (
        <div className="rounded-lg bg-slate-100/80 border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-800 font-semibold">
              Rozbicie wyniku w PLN
            </span>
            <span className="text-slate-600 tabular-nums">
              Śr. kurs wpłat:{' '}
              <strong className="text-slate-900 font-semibold">
                {formatFxRate(analytics.fxAttribution.avgDepositFxRate)}
              </strong>{' '}
              → bieżący:{' '}
              <strong className="text-slate-900 font-semibold">
                {formatFxRate(analytics.fxAttribution.currentFxRate)}
              </strong>{' '}
              <span
                className={`font-semibold ${
                  analytics.fxAttribution.fxChangePct >= 0
                    ? 'text-emerald-700'
                    : 'text-rose-700'
                }`}
              >
                ({formatPercent(analytics.fxAttribution.fxChangePct)})
              </span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-5 tabular-nums">
            <div>
              <span className="text-slate-600">Wynik aktywów: </span>
              <span
                className={`font-semibold ${
                  analytics.fxAttribution.assetReturnDisplay >= 0
                    ? 'text-emerald-700'
                    : 'text-rose-700'
                }`}
              >
                {formatSignedMoney(analytics.fxAttribution.assetReturnDisplay, 'PLN')}
              </span>
            </div>
            <div>
              <span className="text-slate-600">
                Wpływ kursu {analytics.accountCurrency}/PLN:{' '}
              </span>
              <span
                className={`font-semibold ${
                  analytics.fxAttribution.fxReturnDisplay >= 0
                    ? 'text-emerald-700'
                    : 'text-rose-700'
                }`}
              >
                {formatSignedMoney(analytics.fxAttribution.fxReturnDisplay, 'PLN')}
              </span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
