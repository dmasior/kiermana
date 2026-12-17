import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, Link2, ShieldCheck, X } from 'lucide-react';
import type { ParsedXtbReport, PortfolioAnalytics } from '../types/portfolio';
import {
  buildShareUrl,
  SHARE_NORMALIZED_TARGET,
  SHARE_URL_WARN_LENGTH,
  type ShareMetadata,
  type ShareViewState,
} from '../lib/shareLink';
import {
  buildOgPortfolioSummary,
  encodeOgSummary,
} from '../../shared/ogSummary';

interface ShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSwitchToBragCard?: () => void;
  report: ParsedXtbReport;
  analytics: PortfolioAnalytics;
  viewState: ShareViewState;
  currentShareMeta: ShareMetadata | null;
}

const FX_MODE_LABELS: Record<ShareViewState['fxMode'], string> = {
  historical: 'historyczny NBP',
  spot: 'bieżący NBP',
  manual: 'własny kurs',
};

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function ShareModal({
  isOpen,
  onClose,
  onSwitchToBragCard,
  report,
  analytics,
  viewState,
  currentShareMeta,
}: ShareModalProps) {
  const titleId = useId();
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  const alreadyNormalized = Boolean(currentShareMeta?.normalized);
  const [hideAmounts, setHideAmounts] = useState(false);
  const [includeSocialPreview, setIncludeSocialPreview] = useState(true);
  const [shareUrl, setShareUrl] = useState('');
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const ogToken = useMemo(() => {
    if (!includeSocialPreview) return '';
    const summary = buildOgPortfolioSummary({
      displayCurrency: analytics.displayCurrency,
      totalPnlPct: analytics.totalPnlPct,
      unrealizedPnlPct: analytics.unrealizedPnlPct,
      cashBalanceDisplay: analytics.cashBalanceDisplay,
      tradeCount: report.trades.length,
      timeline: analytics.portfolioTimeline,
      assets: Object.values(analytics.assets),
    });
    return encodeOgSummary(summary);
  }, [includeSocialPreview, analytics, report.trades.length]);

  useEffect(() => {
    if (!isOpen) return;
    setCopied(false);
    closeBtnRef.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setGenerating(true);
    setGenError(null);
    setCopied(false);

    void buildShareUrl({
      report,
      viewState,
      options: {
        anonymizeAccount: true,
        hideAmounts: !alreadyNormalized && hideAmounts,
        alreadyNormalized,
      },
      ogToken: ogToken || undefined,
    })
      .then(({ url }) => {
        if (cancelled) return;
        setShareUrl(url);
      })
      .catch((err) => {
        if (cancelled) return;
        setShareUrl('');
        setGenError(
          err instanceof Error
            ? err.message
            : 'Nie udało się wygenerować linku udostępniania.'
        );
      })
      .finally(() => {
        if (!cancelled) setGenerating(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, report, viewState, hideAmounts, alreadyNormalized, ogToken]);

  if (!isOpen) return null;

  const isLongUrl = shareUrl.length > SHARE_URL_WARN_LENGTH;
  const formattedTarget = SHARE_NORMALIZED_TARGET.toLocaleString('pl-PL');
  const formattedLength = shareUrl.length.toLocaleString('pl-PL');

  const handleCopy = async () => {
    if (!shareUrl) return;
    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } else if (urlInputRef.current) {
      urlInputRef.current.focus();
      urlInputRef.current.select();
    }
  };

  const viewSummaryParts: string[] = [viewState.displayCurrency];
  if (viewState.displayCurrency !== report.accountCurrency) {
    viewSummaryParts.push(
      viewState.fxMode === 'manual'
        ? `kurs własny ${viewState.manualFxRate}`
        : FX_MODE_LABELS[viewState.fxMode]
    );
  }
  if (viewState.selectedTicker) {
    viewSummaryParts.push(viewState.selectedTicker);
  }
  const customSymbolCount = Object.values(viewState.customYahooSymbols).filter((s) =>
    s.trim()
  ).length;
  if (customSymbolCount > 0) {
    viewSummaryParts.push(`własne symbole Yahoo (${customSymbolCount})`);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200 text-blue-700 flex items-center justify-center shrink-0">
              <Link2 aria-hidden="true" className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 id={titleId} className="text-sm font-semibold text-slate-900">
                Udostępnij link
              </h2>
              <p className="text-xs text-slate-600">
                {includeSocialPreview
                  ? 'Dane zapisane w samym linku — bez bazy danych.'
                  : 'Wszystkie dane tylko w linku — nic nie trafia na serwer.'}
              </p>
            </div>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Zamknij okno udostępniania"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            <X aria-hidden="true" className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {/* Mandatory anonymization summary */}
          <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 flex items-start gap-2.5 text-xs text-emerald-900">
            <ShieldCheck
              aria-hidden="true"
              className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5"
            />
            <div>
              <p className="font-semibold text-emerald-950">
                Anonimizacja danych konta aktywna automatycznie
              </p>
              <p className="mt-0.5 text-emerald-800 leading-relaxed">
                Bez numeru konta, nazwy pliku, ID pozycji i&nbsp;tytułów przelewów.
              </p>
            </div>
          </div>

          {/* Optional hide exact amounts toggle */}
          <label
            className={`flex items-start gap-3 rounded-lg border p-3 text-xs transition-colors ${
              alreadyNormalized
                ? 'bg-slate-50 border-slate-200 text-slate-600 cursor-not-allowed'
                : 'bg-white border-slate-200 hover:border-slate-300 cursor-pointer'
            }`}
          >
            <input
              type="checkbox"
              checked={alreadyNormalized || hideAmounts}
              disabled={alreadyNormalized}
              onChange={(e) => setHideAmounts(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-slate-300 accent-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            />
            <div>
              <span className="font-semibold text-slate-900 block">
                Ukryj dokładne kwoty (skala do {formattedTarget}{' '}
                {report.accountCurrency})
              </span>
              <span className="text-slate-600 block mt-0.5 leading-relaxed">
                {alreadyNormalized
                  ? 'Ten raport ma już przeskalowane kwoty.'
                  : 'Kwoty przeskalowane, procenty i wykresy zostają prawdziwe.'}
              </span>
            </div>
          </label>

          {/* Optional dynamic social OG card toggle (percentage-only) */}
          <label className="flex items-start gap-3 rounded-lg border border-slate-200 bg-white hover:border-slate-300 p-3 text-xs cursor-pointer transition-colors">
            <input
              type="checkbox"
              checked={includeSocialPreview}
              onChange={(e) => setIncludeSocialPreview(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-slate-300 accent-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            />
            <div>
              <span className="font-semibold text-slate-900 block">
                Podgląd wykresu na X, Wykopie i Discordzie (tylko %)
              </span>
              <span className="text-slate-600 block mt-0.5 leading-relaxed">
                Dołącza skrót % i top spółki (zero kwot) do wygenerowania miniatury w locie — bez zapisywania.
              </span>
            </div>
          </label>

          {/* Saved view state info */}
          <p className="text-xs text-slate-600">
            <span className="font-medium text-slate-700">Zapisany stan widoku:</span>{' '}
            {viewSummaryParts.join(' • ')}
          </p>

          {/* Generated URL field + copy */}
          <div className="space-y-2">
            <label
              htmlFor="share-link-url"
              className="block text-xs font-medium text-slate-700"
            >
              Wygenerowany link
            </label>
            <div className="flex items-stretch gap-2">
              <input
                ref={urlInputRef}
                id="share-link-url"
                type="text"
                readOnly
                value={generating ? 'Generowanie linku...' : shareUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 min-w-0 px-3 py-2 rounded-md bg-slate-50 border border-slate-300 text-xs font-mono text-slate-800 focus:bg-white focus:border-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              />
              <button
                type="button"
                onClick={() => void handleCopy()}
                disabled={generating || !shareUrl}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold border transition-colors shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                  copied
                    ? 'bg-emerald-700 border-emerald-700 text-white'
                    : 'bg-slate-900 hover:bg-slate-800 border-slate-900 text-white'
                }`}
              >
                {copied ? (
                  <>
                    <Check aria-hidden="true" className="w-3.5 h-3.5" />
                    Skopiowano
                  </>
                ) : (
                  <>
                    <Copy aria-hidden="true" className="w-3.5 h-3.5" />
                    Kopiuj link
                  </>
                )}
              </button>
            </div>

            {genError && (
              <div
                role="alert"
                className="rounded-md bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800"
              >
                {genError}
              </div>
            )}

            {!generating && shareUrl && (
              <div className="flex items-center justify-between text-xs text-slate-600 tabular-nums">
                <span>Długość: {formattedLength} zn.</span>
                <span>Ceny i kursy NBP pobierane na żywo</span>
              </div>
            )}

            {isLongUrl && (
              <div
                role="status"
                className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 flex items-start gap-2 text-xs text-amber-900"
              >
                <AlertTriangle
                  aria-hidden="true"
                  className="w-4 h-4 text-amber-700 shrink-0 mt-0.5"
                />
                <span>
                  Długi link ({formattedLength} zn.) — SMS lub komunikator może go uciąć.
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
          <span>Każdy z tym linkiem zobaczy zawarte w nim dane.</span>
          <div className="flex items-center gap-2 shrink-0">
            {onSwitchToBragCard && (
              <button
                type="button"
                onClick={onSwitchToBragCard}
                className="px-2.5 py-1.5 rounded-md text-blue-700 hover:bg-blue-50 font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                Wolisz obrazek PNG?
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-md bg-white hover:bg-slate-100 border border-slate-300 font-medium text-slate-700 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              Zamknij
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
