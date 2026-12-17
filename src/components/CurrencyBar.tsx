import {
  ArrowLeftRight,
  Image as ImageIcon,
  RefreshCw,
  Share2,
  Upload,
} from 'lucide-react';
import type { CurrencyCode, FxMode, FxRateData, ParsedXtbReport } from '../types/portfolio';
import type { ShareMetadata } from '../lib/shareLink';
import { formatDateTimePl, formatFxRate } from '../lib/formatters';

interface CurrencyBarProps {
  report: ParsedXtbReport;
  displayCurrency: CurrencyCode;
  onDisplayCurrencyChange: (cur: CurrencyCode) => void;
  fxMode: FxMode;
  onFxModeChange: (mode: FxMode) => void;
  fxData: FxRateData | null;
  manualFxRate: string;
  onManualFxRateChange: (val: string) => void;
  isFetchingExternal: boolean;
  onRefreshExternal: () => void;
  onRequestFileUpload: () => void;
  hasLiveMarketData: boolean;
  onOpenBragCard: () => void;
  onOpenShare: () => void;
  shareMeta?: ShareMetadata | null;
  isDemoMode?: boolean;
}

export function CurrencyBar({
  report,
  displayCurrency,
  onDisplayCurrencyChange,
  fxMode,
  onFxModeChange,
  fxData,
  manualFxRate,
  onManualFxRateChange,
  isFetchingExternal,
  onRefreshExternal,
  onRequestFileUpload,
  hasLiveMarketData,
  onOpenBragCard,
  onOpenShare,
  shareMeta,
  isDemoMode = false,
}: CurrencyBarProps) {
  const canConvertToPln = report.accountCurrency !== 'PLN';
  const showingPln = displayCurrency === 'PLN' && canConvertToPln;

  let statusBadge: { badgeClass: string; dotClass: string; label: string };
  if (isDemoMode) {
    statusBadge = {
      badgeClass: 'bg-emerald-50 border-emerald-200 text-emerald-800',
      dotClass: 'bg-emerald-700',
      label: 'Dane demo',
    };
  } else if (hasLiveMarketData) {
    statusBadge = {
      badgeClass: 'bg-emerald-50 border-emerald-200 text-emerald-800',
      dotClass: 'bg-emerald-700',
      label: 'Notowania dzienne',
    };
  } else if (isFetchingExternal) {
    statusBadge = {
      badgeClass: 'bg-blue-50 border-blue-200 text-blue-800',
      dotClass: 'bg-blue-700',
      label: 'Pobieranie notowań...',
    };
  } else {
    statusBadge = {
      badgeClass: 'bg-slate-100 border-slate-200 text-slate-700',
      dotClass: 'bg-slate-500',
      label: 'Tryb offline (XLSX)',
    };
  }

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Left: kiermana.pl wordmark + compact report metadata */}
          <div className="flex items-center gap-3 min-w-0">
            <div
              aria-hidden="true"
              className="w-8 h-8 rounded-md bg-slate-900 text-white text-sm font-bold flex items-center justify-center shrink-0 tracking-tight"
            >
              k
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base font-semibold text-slate-900 tracking-tight">
                  kiermana<span className="text-blue-700">.pl</span>
                </h1>
                <span
                  aria-hidden="true"
                  className="text-slate-300 select-none"
                >
                  |
                </span>
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded border text-xs font-medium tabular-nums ${
                    isDemoMode
                      ? 'bg-indigo-50 border-indigo-200 text-indigo-800'
                      : 'bg-slate-100 border-slate-200 text-slate-700'
                  }`}
                >
                  {isDemoMode
                    ? `Portfel demo (${report.accountCurrency})`
                    : shareMeta?.anonymized || !report.accountNumber
                      ? `Konto anonimowe (${report.accountCurrency})`
                      : `Konto ${report.accountNumber} (${report.accountCurrency})`}
                </span>
                <span
                  aria-live="polite"
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-medium border ${statusBadge.badgeClass}`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full ${statusBadge.dotClass}`}
                  />
                  {statusBadge.label}
                </span>
              </div>
              <p className="text-xs text-slate-600 truncate mt-0.5 tabular-nums">
                {report.fileName} • Raport z {formatDateTimePl(report.reportGeneratedAt)}
              </p>
            </div>
          </div>

          {/* Right: currency switch + actions */}
          <div className="flex flex-wrap items-center gap-2">
            {canConvertToPln && (
              <div
                role="group"
                aria-label="Waluta prezentacji danych"
                className="inline-flex items-center rounded-md bg-slate-100 border border-slate-200 p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={displayCurrency === report.accountCurrency}
                  onClick={() => onDisplayCurrencyChange(report.accountCurrency)}
                  className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                    displayCurrency === report.accountCurrency
                      ? 'bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {report.accountCurrency}
                </button>
                <button
                  type="button"
                  aria-pressed={displayCurrency === 'PLN'}
                  onClick={() => onDisplayCurrencyChange('PLN')}
                  className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                    displayCurrency === 'PLN'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ArrowLeftRight aria-hidden="true" className="w-3 h-3" />
                  PLN
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onOpenBragCard}
              title="Wygeneruj obrazek podsumowujący portfel na sociale / Wykop"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white hover:bg-slate-50 border border-slate-300 text-xs font-medium text-slate-700 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              <ImageIcon aria-hidden="true" className="w-3.5 h-3.5 text-slate-600" />
              Obrazek
            </button>

            <button
              type="button"
              onClick={onOpenShare}
              title="Wygeneruj link udostępniania z zanonimizowanym raportem"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white hover:bg-slate-50 border border-slate-300 text-xs font-medium text-slate-700 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              <Share2 aria-hidden="true" className="w-3.5 h-3.5 text-slate-600" />
              Udostępnij
            </button>

            {!isDemoMode && (
              <button
                type="button"
                onClick={onRefreshExternal}
                disabled={isFetchingExternal}
                title="Odśwież notowania rynkowe i kursy NBP"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white hover:bg-slate-50 border border-slate-300 text-xs font-medium text-slate-700 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                <RefreshCw
                  aria-hidden="true"
                  className={`w-3.5 h-3.5 text-slate-600 ${
                    isFetchingExternal ? 'animate-spin text-blue-700' : ''
                  }`}
                />
                Odśwież dane
              </button>
            )}

            <button
              type="button"
              onClick={onRequestFileUpload}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-900 text-xs font-semibold text-white transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              <Upload aria-hidden="true" className="w-3.5 h-3.5" />
              Nowy XLSX
            </button>
          </div>
        </div>

        {/* FX Options sub-bar when displaying converted PLN */}
        {showingPln && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-slate-200 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-slate-600 font-medium">
                Przeliczanie {report.accountCurrency} → PLN:
              </span>
              <div
                role="tablist"
                aria-label="Tryb przeliczania waluty"
                className="inline-flex flex-wrap items-center rounded-md bg-slate-100 border border-slate-200 p-0.5"
              >
                {(
                  [
                    { id: 'historical', label: 'Historyczny NBP (dzienny)' },
                    { id: 'spot', label: 'Bieżący kurs NBP' },
                    { id: 'manual', label: 'Własny kurs' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={fxMode === opt.id}
                    onClick={() => onFxModeChange(opt.id)}
                    className={`px-2.5 py-1 rounded font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                      fxMode === opt.id
                        ? 'bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {fxMode === 'manual' && (
                <div className="inline-flex items-center gap-1.5">
                  <label
                    htmlFor="manual-fx-rate-input"
                    className="text-slate-700 font-medium"
                  >
                    1 {report.accountCurrency} =
                  </label>
                  <input
                    id="manual-fx-rate-input"
                    type="number"
                    step="0.0001"
                    min="0.01"
                    value={manualFxRate}
                    onChange={(e) => onManualFxRateChange(e.target.value)}
                    className="w-24 px-2 py-1 rounded-md bg-white border border-slate-300 text-slate-900 tabular-nums text-xs font-medium focus:border-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                  />
                  <span className="text-slate-600">PLN</span>
                </div>
              )}
            </div>

            <div aria-live="polite" className="text-slate-600 flex items-center gap-2 tabular-nums">
              {fxData ? (
                fxData.source === 'nbp' ? (
                  <span>
                    {isDemoMode ? 'Kursy NBP (demo):' : 'Kurs NBP (Tabela A):'}{' '}
                    <strong className="text-slate-900 font-semibold">
                      1 {report.accountCurrency} = {formatFxRate(fxData.spotRate)} PLN
                    </strong>{' '}
                    {fxData.spotDate && (
                      <span className="text-slate-600">({fxData.spotDate})</span>
                    )}
                    {fxMode === 'historical' &&
                      Object.keys(fxData.dailyRates).length > 1 && (
                        <span className="ml-2 text-emerald-700 font-medium">
                          • {Object.keys(fxData.dailyRates).length} dni{' '}
                          {isDemoMode ? '(demo)' : 'z NBP'}
                        </span>
                      )}
                  </span>
                ) : (
                  <span className="text-amber-800 font-medium">
                    Tryb awaryjny kursu ({formatFxRate(fxData.spotRate)} PLN) —{' '}
                    {fxData.error || 'brak połączenia z NBP'}
                  </span>
                )
              ) : (
                <span>Pobieranie kursów NBP...</span>
              )}
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
