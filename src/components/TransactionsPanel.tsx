import { useState } from 'react';
import type {
  CurrencyCode,
  FxMode,
  FxRateData,
  ParsedXtbReport,
  PortfolioAnalytics,
} from '../types/portfolio';
import {
  formatDateTimePl,
  formatFxRate,
  formatMoney,
  formatNumber,
  formatPercent,
  formatSignedMoney,
} from '../lib/formatters';
import { resolveFxRateForDate } from '../lib/portfolioAnalytics';
import { formatDateKey } from '../lib/xtbParser';

interface TransactionsPanelProps {
  report: ParsedXtbReport;
  analytics: PortfolioAnalytics;
  selectedTicker: string;
  fxMode: FxMode;
  fxData: FxRateData | null;
  manualFxRate: number;
}

type TableTab = 'buys' | 'open-lots' | 'cash' | 'closed';

const KIND_LABELS: Record<string, { label: string; cls: string }> = {
  buy: { label: 'Zakup', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  sell: { label: 'Sprzedaż', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  deposit: { label: 'Wpłata / Transfer', cls: 'bg-blue-50 text-blue-800 border-blue-200' },
  withdrawal: { label: 'Wypłata', cls: 'bg-amber-50 text-amber-900 border-amber-200' },
  dividend: { label: 'Dywidenda', cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  interest: { label: 'Odsetki', cls: 'bg-teal-50 text-teal-800 border-teal-200' },
  tax: { label: 'Podatek', cls: 'bg-orange-50 text-orange-900 border-orange-200' },
  fee: { label: 'Prowizja', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  other: { label: 'Inne', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
};

export function TransactionsPanel({
  report,
  analytics,
  selectedTicker,
  fxMode,
  fxData,
  manualFxRate,
}: TransactionsPanelProps) {
  const [tab, setTab] = useState<TableTab>('buys');
  const [onlySelectedTicker, setOnlySelectedTicker] = useState(false);

  const cur: CurrencyCode = analytics.displayCurrency;
  const accCur: CurrencyCode = report.accountCurrency;
  const isConverted = cur !== accCur;

  const getFx = (dateKey: string) =>
    resolveFxRateForDate(dateKey, accCur, cur, fxMode, fxData, manualFxRate);

  const filteredTrades = [...report.trades]
    .filter((t) => (!onlySelectedTicker ? true : t.ticker === selectedTicker))
    .reverse();

  const filteredOpenLots = [...report.openLots]
    .filter((l) => (!onlySelectedTicker ? true : l.ticker === selectedTicker))
    .reverse();

  const filteredCash = [...report.cashOperations].reverse();
  const filteredClosed = [...report.closedPositions].reverse();

  return (
    <section
      aria-labelledby="transactions-panel-heading"
      className="rounded-lg bg-white border border-slate-200 overflow-hidden"
    >
      <h2 id="transactions-panel-heading" className="sr-only">
        Szczegółowe tabele transakcji, pozycji i operacji gotówkowych
      </h2>

      <div className="p-4 sm:px-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Zestawienia szczegółowe"
          className="inline-flex flex-wrap items-center gap-0.5 rounded-md bg-slate-100 border border-slate-200 p-0.5 text-xs"
        >
          {(
            [
              { id: 'buys', label: `Transakcje (${report.trades.length})` },
              { id: 'open-lots', label: `Otwarte pozycje (${report.openLots.length})` },
              { id: 'cash', label: `Operacje gotówkowe (${report.cashOperations.length})` },
              { id: 'closed', label: `Zamknięte (${report.closedPositions.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded font-medium transition-colors cursor-pointer tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                tab === t.id
                  ? 'bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {report.tickers.length > 1 && (tab === 'buys' || tab === 'open-lots') && (
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={onlySelectedTicker}
              onChange={(e) => setOnlySelectedTicker(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-blue-700 accent-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            />
            Tylko {selectedTicker}
          </label>
        )}
      </div>

      <div className="overflow-x-auto">
        {tab === 'buys' && (
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 font-semibold">
              <tr>
                <th scope="col" className="px-4 py-3 whitespace-nowrap">
                  Data (UTC)
                </th>
                <th scope="col" className="px-4 py-3">
                  Typ
                </th>
                <th scope="col" className="px-4 py-3">
                  Instrument
                </th>
                <th scope="col" className="px-4 py-3 text-right">
                  Wolumen
                </th>
                <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">
                  Cena ({cur})
                </th>
                <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">
                  Wartość ({cur})
                </th>
                {isConverted && (
                  <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">
                    Kurs {accCur}/PLN
                  </th>
                )}
                <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">
                  Wynik dziś
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredTrades.map((tr, idx) => {
                const fx = getFx(tr.dateKey);
                const asset = analytics.assets[tr.ticker];
                const latestPriceDisp = asset?.latestPriceDisplay ?? tr.price * fx;
                const costDisp = tr.value * fx;
                const curValDisp = tr.volume * latestPriceDisp;
                const pnlDisp = tr.side === 'BUY' ? curValDisp - costDisp : costDisp - curValDisp;
                const pnlPct = costDisp > 0 ? (pnlDisp / costDisp) * 100 : 0;

                return (
                  <tr key={`${tr.id}-${idx}`} className="hover:bg-slate-50 transition-colors">
                    <td className="px-4 py-3 tabular-nums text-slate-700 whitespace-nowrap">
                      {formatDateTimePl(tr.time)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded font-semibold border ${
                          tr.side === 'BUY'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-rose-50 text-rose-800 border-rose-200'
                        }`}
                      >
                        {tr.side === 'BUY' ? 'KUPNO' : 'SPRZEDAŻ'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{tr.ticker}</div>
                      <div className="text-xs text-slate-600">{tr.instrument}</div>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-800">
                      {formatNumber(tr.volume, 4)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-800 whitespace-nowrap">
                      {formatMoney(tr.price * fx, cur)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-900 font-semibold whitespace-nowrap">
                      {formatMoney(costDisp, cur)}
                    </td>
                    {isConverted && (
                      <td className="px-4 py-3 text-right tabular-nums text-blue-700 font-medium whitespace-nowrap">
                        {formatFxRate(fx)}
                      </td>
                    )}
                    <td
                      className={`px-4 py-3 text-right tabular-nums font-semibold whitespace-nowrap ${
                        pnlDisp >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {formatSignedMoney(pnlDisp, cur)}{' '}
                      <span className="font-medium">({formatPercent(pnlPct)})</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {tab === 'open-lots' && (
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 font-semibold">
              <tr>
                <th scope="col" className="px-4 py-3 whitespace-nowrap">
                  Pozycja ID
                </th>
                <th scope="col" className="px-4 py-3">
                  Otwarto
                </th>
                <th scope="col" className="px-4 py-3">
                  Ticker
                </th>
                <th scope="col" className="px-4 py-3 text-right">
                  Wolumen
                </th>
                <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">
                  Cena otwarcia
                </th>
                <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">
                  Cena raportu
                </th>
                <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">
                  Wartość ({cur})
                </th>
                <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">
                  Zysk raportu
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredOpenLots.map((lot, idx) => {
                const openFx = getFx(lot.dateKey);
                const spotFx = analytics.effectiveSpotFx;
                const valDisp = lot.value * spotFx;
                const costDisp = lot.volume * lot.openPrice * openFx;
                const pnlDisp =
                  lot.type === 'SELL' ? costDisp - valDisp : valDisp - costDisp;
                const pnlPct = costDisp > 0 ? (pnlDisp / costDisp) * 100 : 0;

                return (
                  <tr key={`${lot.positionId}-${idx}`} className="hover:bg-slate-50 transition-colors">
                    <td className="px-4 py-3 tabular-nums text-slate-600">{lot.positionId}</td>
                    <td className="px-4 py-3 tabular-nums text-slate-700 whitespace-nowrap">
                      {formatDateTimePl(lot.openTime)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900">{lot.ticker}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-800">
                      {formatNumber(lot.volume, 4)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-700 whitespace-nowrap">
                      {formatMoney(lot.openPrice * openFx, cur)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-blue-700 font-medium whitespace-nowrap">
                      {formatMoney(lot.currentPrice * spotFx, cur)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-900 font-semibold whitespace-nowrap">
                      {formatMoney(valDisp, cur)}
                    </td>
                    <td
                      className={`px-4 py-3 text-right tabular-nums font-semibold whitespace-nowrap ${
                        pnlDisp >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {formatSignedMoney(pnlDisp, cur)}{' '}
                      <span className="font-medium">({formatPercent(pnlPct)})</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {tab === 'cash' && (
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 font-semibold">
              <tr>
                <th scope="col" className="px-4 py-3">
                  Data
                </th>
                <th scope="col" className="px-4 py-3">
                  Kategoria
                </th>
                <th scope="col" className="px-4 py-3 whitespace-nowrap">
                  Typ XTB
                </th>
                <th scope="col" className="px-4 py-3">
                  Ticker
                </th>
                <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">
                  Kwota ({cur})
                </th>
                {isConverted && (
                  <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">
                    Kwota ({accCur})
                  </th>
                )}
                <th scope="col" className="px-4 py-3">
                  Komentarz
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredCash.map((op, idx) => {
                const fx = getFx(op.dateKey);
                const badge = KIND_LABELS[op.kind] || KIND_LABELS.other;
                return (
                  <tr key={`${op.id}-${idx}`} className="hover:bg-slate-50 transition-colors">
                    <td className="px-4 py-3 tabular-nums text-slate-700 whitespace-nowrap">
                      {formatDateTimePl(op.time)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded font-medium border ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{op.rawType}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">{op.ticker || '—'}</td>
                    <td
                      className={`px-4 py-3 text-right tabular-nums font-semibold whitespace-nowrap ${
                        op.amount >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {formatSignedMoney(op.amount * fx, cur)}
                    </td>
                    {isConverted && (
                      <td className="px-4 py-3 text-right tabular-nums text-slate-600 whitespace-nowrap">
                        {formatSignedMoney(op.amount, accCur)}
                      </td>
                    )}
                    <td className="px-4 py-3 text-slate-600 max-w-md truncate" title={op.comment}>
                      {op.comment || '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {tab === 'closed' &&
          (filteredClosed.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-600">
              Ten raport nie zawiera żadnych zamkniętych pozycji.
            </div>
          ) : (
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 font-semibold">
                <tr>
                  <th scope="col" className="px-4 py-3">
                    Zamknięto
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Ticker
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Wolumen
                  </th>
                  <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">
                    Cena otwarcia
                  </th>
                  <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">
                    Cena zamknięcia
                  </th>
                  <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">
                    Zysk / Strata ({cur})
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredClosed.map((c, idx) => {
                  const openFx = getFx(formatDateKey(c.openTime));
                  const closeFx = getFx(formatDateKey(c.closeTime));
                  const pnlDisp =
                    c.purchaseValue > 0 && c.saleValue > 0
                      ? c.saleValue * closeFx -
                        c.purchaseValue * openFx +
                        (c.commission + c.swap + c.rollover) * closeFx
                      : c.profitLoss * closeFx;
                  return (
                    <tr key={`${c.positionId}-${idx}`} className="hover:bg-slate-50 transition-colors">
                      <td className="px-4 py-3 tabular-nums text-slate-700 whitespace-nowrap">
                        {formatDateTimePl(c.closeTime)}
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-900">{c.ticker}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-800">
                        {formatNumber(c.volume, 4)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700 whitespace-nowrap">
                        {formatMoney(c.openPrice * openFx, cur)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700 whitespace-nowrap">
                        {formatMoney(c.closePrice * closeFx, cur)}
                      </td>
                      <td
                        className={`px-4 py-3 text-right tabular-nums font-semibold whitespace-nowrap ${
                          pnlDisp >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {formatSignedMoney(pnlDisp, cur)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ))}
      </div>
    </section>
  );
}
