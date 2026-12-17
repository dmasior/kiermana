import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link2 } from 'lucide-react';
import type {
  CurrencyCode,
  FxMode,
  FxRateData,
  MarketPriceSeries,
  ParsedXtbReport,
} from './types/portfolio';
import { formatDateKey, parseXtbArrayBuffer } from './lib/xtbParser';
import { computePortfolioAnalytics } from './lib/portfolioAnalytics';
import {
  clearMarketCache,
  fetchMarketHistory,
  fetchNbpFxRates,
  parsePriceHistoryCsv,
} from './lib/marketService';
import {
  decodeShareHash,
  isShareHash,
  SHARE_NORMALIZED_TARGET,
  type ShareMetadata,
} from './lib/shareLink';
import { OG_QUERY_PARAM } from '../shared/ogSummary';
import { formatPercent } from './lib/formatters';
import { UploadDropzone } from './components/UploadDropzone';
import { CurrencyBar } from './components/CurrencyBar';
import { BragCardModal } from './components/BragCardModal';
import { ShareModal } from './components/ShareModal';
import { KpiCards } from './components/KpiCards';
import { AssetPriceChart } from './components/AssetPriceChart';
import { PortfolioValueChart } from './components/PortfolioValueChart';
import { LotsAnalysisChart } from './components/LotsAnalysisChart';
import { TransactionsPanel } from './components/TransactionsPanel';
import { ErrorBoundary } from './components/ErrorBoundary';

const DEFAULT_DOCUMENT_TITLE =
  'Analiza portfela XTB — wykresy, DCA i NBP | kiermana.pl';

function defaultRateForCurrency(cur: CurrencyCode): string {
  switch (cur.toUpperCase()) {
    case 'EUR':
      return '4.3000';
    case 'GBP':
      return '5.0000';
    case 'CHF':
      return '4.5000';
    default:
      return '4.0000';
  }
}

function computeReportFetchRange(parsed: ParsedXtbReport): {
  fromDate: string;
  toDate: string;
} {
  const allDates = [
    ...parsed.cashOperations.map((o) => o.dateKey),
    ...parsed.trades.map((t) => t.dateKey),
  ].sort();
  const fromDate = allDates[0] || formatDateKey(parsed.reportGeneratedAt);
  const today = formatDateKey(new Date());
  const reportDate = formatDateKey(parsed.reportGeneratedAt);
  const toDate = reportDate > today ? reportDate : today;
  return { fromDate, toDate };
}

export function App() {
  const [report, setReport] = useState<ParsedXtbReport | null>(null);
  const [selectedTicker, setSelectedTicker] = useState<string>('');
  const [displayCurrency, setDisplayCurrency] = useState<CurrencyCode>('USD');
  const [fxMode, setFxMode] = useState<FxMode>('historical');
  const [manualFxRate, setManualFxRate] = useState<string>('4.0000');

  const [marketPrices, setMarketPrices] = useState<Record<string, MarketPriceSeries>>({});
  const [customYahooSymbols, setCustomYahooSymbols] = useState<Record<string, string>>({});
  const [fxData, setFxData] = useState<FxRateData | null>(null);

  const [loadingFile, setLoadingFile] = useState(false);
  const [fetchingExternal, setFetchingExternal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shareMeta, setShareMeta] = useState<ShareMetadata | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [bragModalOpen, setBragModalOpen] = useState(false);
  const [reportSessionId, setReportSessionId] = useState(0);

  // Prevents stale network responses from overwriting a newly loaded report
  const requestSeqRef = useRef(0);

  const loadExternalData = useCallback(
    async (
      parsed: ParsedXtbReport,
      symbolOverrides: Record<string, string>,
      bypassCache = false,
      options?: { preserveManualFx?: boolean }
    ) => {
      const seq = ++requestSeqRef.current;
      setFetchingExternal(true);
      try {
        if (bypassCache) clearMarketCache();

        const { fromDate, toDate } = computeReportFetchRange(parsed);

        const [nbpResult, ...tickerResults] = await Promise.all([
          parsed.accountCurrency !== 'PLN'
            ? fetchNbpFxRates({
                currency: parsed.accountCurrency,
                fromDate,
                toDate,
                bypassCache,
              })
            : Promise.resolve(null),
          ...parsed.tickers.map((ticker) =>
            fetchMarketHistory({
              xtbTicker: ticker,
              fromDate,
              toDate,
              customYahooSymbol: symbolOverrides[ticker],
              bypassCache,
            })
          ),
        ]);

        if (seq !== requestSeqRef.current) return;

        if (nbpResult) {
          setFxData(nbpResult);
          if (nbpResult.spotRate > 0 && !options?.preserveManualFx) {
            setManualFxRate(nbpResult.spotRate.toFixed(4));
          }
        } else {
          setFxData(null);
        }

        const priceMap: Record<string, MarketPriceSeries> = {};
        for (const res of tickerResults) {
          priceMap[res.xtbTicker] = res;
        }
        setMarketPrices(priceMap);
      } finally {
        if (seq === requestSeqRef.current) {
          setFetchingExternal(false);
        }
      }
    },
    []
  );

  // Load shared report from URL hash on mount and when hash changes
  useEffect(() => {
    let active = true;

    const loadFromCurrentHash = async () => {
      const hash = window.location.hash;
      if (!isShareHash(hash)) return;

      setError(null);
      setLoadingFile(true);
      try {
        const decoded = await decodeShareHash(hash);
        if (!active) return;

        const { report: sharedReport, viewState, meta } = decoded;
        const canConvertToPln = sharedReport.accountCurrency !== 'PLN';
        const validDisplayCurrency =
          viewState.displayCurrency === 'PLN' && canConvertToPln
            ? 'PLN'
            : sharedReport.accountCurrency;

        setReport(sharedReport);
        setReportSessionId((id) => id + 1);
        setShareMeta(meta);
        setShareModalOpen(false);
        setBragModalOpen(false);
        setSelectedTicker(viewState.selectedTicker || sharedReport.tickers[0] || '');
        setDisplayCurrency(validDisplayCurrency);
        setFxMode(viewState.fxMode);
        setManualFxRate(
          viewState.manualFxRate || defaultRateForCurrency(sharedReport.accountCurrency)
        );
        setCustomYahooSymbols(viewState.customYahooSymbols);
        setMarketPrices({});
        setFxData(null);

        void loadExternalData(sharedReport, viewState.customYahooSymbols, false, {
          preserveManualFx: viewState.fxMode === 'manual',
        });
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Nie udało się otworzyć udostępnionego raportu z linku.'
        );
      } finally {
        if (active) setLoadingFile(false);
      }
    };

    void loadFromCurrentHash();
    const onHashChange = () => {
      // Remove stale ?og= when switching to another shared hash
      const params = new URLSearchParams(window.location.search);
      if (params.has(OG_QUERY_PARAM)) {
        params.delete(OG_QUERY_PARAM);
        const search = params.toString();
        window.history.replaceState(
          null,
          '',
          `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`
        );
        document.title = DEFAULT_DOCUMENT_TITLE;
      }
      void loadFromCurrentHash();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      active = false;
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [loadExternalData]);

  const ingestArrayBuffer = useCallback(
    (buffer: ArrayBuffer, fileName: string) => {
      setError(null);
      setLoadingFile(true);
      try {
        const parsed = parseXtbArrayBuffer(buffer, fileName);
        const currentParams = new URLSearchParams(window.location.search);
        const hadOgParam = currentParams.has(OG_QUERY_PARAM);
        if (isShareHash(window.location.hash) || hadOgParam) {
          currentParams.delete(OG_QUERY_PARAM);
          const remainingSearch = currentParams.toString();
          const cleanUrl = `${window.location.pathname}${remainingSearch ? `?${remainingSearch}` : ''}`;
          window.history.replaceState(null, '', cleanUrl);
        }
        document.title = DEFAULT_DOCUMENT_TITLE;
        setReport(parsed);
        setReportSessionId((id) => id + 1);
        setShareMeta(null);
        setShareModalOpen(false);
        setBragModalOpen(false);
        setSelectedTicker(parsed.tickers[0] || '');
        setDisplayCurrency(parsed.accountCurrency);
        setFxMode('historical');
        setManualFxRate(defaultRateForCurrency(parsed.accountCurrency));
        setMarketPrices({});
        setCustomYahooSymbols({});
        setFxData(null);
        void loadExternalData(parsed, {}, false);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Nie udało się wczytać pliku XLSX.'
        );
      } finally {
        setLoadingFile(false);
      }
    },
    [loadExternalData]
  );

  const handleFileSelected = useCallback(
    async (file: File) => {
      try {
        const buffer = await file.arrayBuffer();
        ingestArrayBuffer(buffer, file.name);
      } catch {
        setError('Błąd odczytu pliku z dysku.');
      }
    },
    [ingestArrayBuffer]
  );

  const handleApplyCustomYahooSymbol = useCallback(
    async (ticker: string, symbol: string) => {
      if (!report) return;
      const nextOverrides = { ...customYahooSymbols, [ticker]: symbol };
      setCustomYahooSymbols(nextOverrides);
      const { fromDate, toDate } = computeReportFetchRange(report);
      const seq = requestSeqRef.current;
      setFetchingExternal(true);
      try {
        const res = await fetchMarketHistory({
          xtbTicker: ticker,
          fromDate,
          toDate,
          customYahooSymbol: symbol || undefined,
          bypassCache: true,
        });
        if (seq !== requestSeqRef.current) return;
        setMarketPrices((prev) => ({ ...prev, [ticker]: res }));
      } finally {
        if (seq === requestSeqRef.current) {
          setFetchingExternal(false);
        }
      }
    },
    [report, customYahooSymbols]
  );

  const handleImportPriceCsv = useCallback(async (ticker: string, file: File) => {
    setError(null);
    try {
      const text = await file.text();
      const series = parsePriceHistoryCsv(text, ticker, `CSV (${file.name})`);
      setMarketPrices((prev) => ({ ...prev, [ticker]: series }));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Nie udało się wczytać pliku CSV z notowaniami.'
      );
    }
  }, []);

  const parsedManualFx = useMemo(() => {
    const n = Number(manualFxRate.replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? n : fxData?.spotRate || 4.0;
  }, [manualFxRate, fxData]);

  const analytics = useMemo(() => {
    if (!report) return null;
    return computePortfolioAnalytics({
      report,
      displayCurrency,
      fxMode,
      fxData,
      manualFxRate: parsedManualFx,
      marketPrices,
    });
  }, [report, displayCurrency, fxMode, fxData, parsedManualFx, marketPrices]);

  const activeTicker = useMemo(() => {
    if (!report || !analytics) return '';
    return selectedTicker && analytics.assets[selectedTicker]
      ? selectedTicker
      : report.tickers[0] || '';
  }, [report, analytics, selectedTicker]);

  const shareViewState = useMemo(
    () => ({
      displayCurrency,
      fxMode,
      manualFxRate,
      selectedTicker: activeTicker,
      customYahooSymbols,
    }),
    [displayCurrency, fxMode, manualFxRate, activeTicker, customYahooSymbols]
  );

  if (!report || !analytics) {
    return (
      <UploadDropzone
        onFileSelected={handleFileSelected}
        loading={loadingFile}
        error={error}
      />
    );
  }

  const selectedAsset = activeTicker ? analytics.assets[activeTicker] : null;
  const hasLiveMarketData = Object.values(marketPrices).some(
    (m) => m.source === 'yahoo' && m.points.length > 0
  );

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-4 focus:py-2 focus:rounded-md focus:bg-slate-900 focus:text-white focus:text-xs focus:font-semibold"
      >
        Przejdź do treści
      </a>

      <CurrencyBar
        report={report}
        displayCurrency={displayCurrency}
        onDisplayCurrencyChange={setDisplayCurrency}
        fxMode={fxMode}
        onFxModeChange={setFxMode}
        fxData={fxData}
        manualFxRate={manualFxRate}
        onManualFxRateChange={setManualFxRate}
        isFetchingExternal={fetchingExternal}
        onRefreshExternal={() =>
          void loadExternalData(report, customYahooSymbols, true, {
            preserveManualFx: fxMode === 'manual',
          })
        }
        onFileSelected={handleFileSelected}
        hasLiveMarketData={hasLiveMarketData}
        onOpenBragCard={() => setBragModalOpen(true)}
        onOpenShare={() => setShareModalOpen(true)}
        shareMeta={shareMeta}
      />

      <main
        id="main-content"
        className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6"
      >
        {shareMeta && (
          <div
            role="status"
            className="rounded-lg bg-blue-50 border border-blue-200 px-4 py-3 text-xs text-blue-950 flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-start sm:items-center gap-2">
              <Link2 aria-hidden="true" className="w-4 h-4 text-blue-700 shrink-0 mt-0.5 sm:mt-0" />
              <span>
                <strong className="font-semibold">Oglądasz udostępniony raport.</strong>{' '}
                {shareMeta.anonymized && 'Dane konta zostały zanonimizowane.'}{' '}
                {shareMeta.normalized &&
                  `Kwoty i wolumeny zostały przeskalowane do ${SHARE_NORMALIZED_TARGET.toLocaleString('pl-PL')} ${report.accountCurrency} — ceny rynkowe i stopy zwrotu (%) są rzeczywiste.`}
              </span>
            </div>
          </div>
        )}
        {error && (
          <div
            role="alert"
            className="rounded-lg bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-800"
          >
            {error}
          </div>
        )}

        {/* Ticker switcher pills for multi-asset portfolios */}
        {report.tickers.length > 1 && (
          <nav
            aria-label="Wybór instrumentu z raportu"
            className="flex flex-wrap items-center gap-2"
          >
            <span className="text-xs text-slate-600 font-medium mr-1">Aktywa w raporcie:</span>
            {report.tickers.map((t) => {
              const a = analytics.assets[t];
              const isSelected = t === activeTicker;
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedTicker(t)}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-semibold border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                    isSelected
                      ? 'bg-blue-50 border-blue-700 text-slate-900'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <span>{t}</span>
                  {a && (
                    <span
                      className={`tabular-nums font-medium ${
                        a.unrealizedPnlPct >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {formatPercent(a.unrealizedPnlPct)}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        )}

        {/* KPI Cards + FX Attribution */}
        <KpiCards analytics={analytics} selectedAsset={selectedAsset} />

        {/* Primary Chart: Asset Price + Buy/Sell Markers + DCA */}
        {selectedAsset && (
          <ErrorBoundary fallbackTitle="Błąd wykresu ceny aktywa">
            <AssetPriceChart
              key={selectedAsset.ticker}
              asset={selectedAsset}
              displayCurrency={displayCurrency}
              accountCurrency={report.accountCurrency}
              customYahooSymbol={customYahooSymbols[selectedAsset.ticker] || ''}
              onApplyCustomYahooSymbol={handleApplyCustomYahooSymbol}
              onImportPriceCsv={handleImportPriceCsv}
            />
          </ErrorBoundary>
        )}

        {/* Secondary Chart: Total Portfolio Value vs Deposits & P&L */}
        <ErrorBoundary fallbackTitle="Błąd wykresu wartości portfela">
          <PortfolioValueChart analytics={analytics} />
        </ErrorBoundary>

        {/* Tertiary Chart: Per-Purchase Lot Performance (+ Allocation if multi-asset) */}
        {selectedAsset && (
          <ErrorBoundary fallbackTitle="Błąd analizy transz">
            <LotsAnalysisChart
              asset={selectedAsset}
              analytics={analytics}
              displayCurrency={displayCurrency}
            />
          </ErrorBoundary>
        )}

        {/* Detailed Tables */}
        <TransactionsPanel
          key={`session-${reportSessionId}`}
          report={report}
          analytics={analytics}
          selectedTicker={activeTicker}
          fxMode={fxMode}
          fxData={fxData}
          manualFxRate={parsedManualFx}
        />
      </main>

      <BragCardModal
        isOpen={bragModalOpen}
        onClose={() => setBragModalOpen(false)}
        onSwitchToShare={() => {
          setBragModalOpen(false);
          setShareModalOpen(true);
        }}
        report={report}
        analytics={analytics}
        shareMeta={shareMeta}
      />

      <ShareModal
        isOpen={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        onSwitchToBragCard={() => {
          setShareModalOpen(false);
          setBragModalOpen(true);
        }}
        report={report}
        analytics={analytics}
        viewState={shareViewState}
        currentShareMeta={shareMeta}
      />

      <footer className="border-t border-slate-200 bg-white mt-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span className="font-semibold text-slate-800">
            kiermana<span className="text-blue-700">.pl</span>
          </span>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>100% lokalnie w przeglądarce • Dane wyłącznie informacyjne</span>
            <a
              href="https://github.com/dmasior/kiermana"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-slate-700 hover:text-slate-900 underline underline-offset-2"
            >
              GitHub (MIT)
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default App;
