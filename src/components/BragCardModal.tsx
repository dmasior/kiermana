import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { ParsedXtbReport, PortfolioAnalytics } from '../types/portfolio';
import type { ShareMetadata } from '../lib/shareLink';
import {
  BRAG_FORMAT_SPECS,
  buildBragCardModel,
  buildBragFilename,
  canvasToPngBlob,
  renderBragCardToCanvas,
  type BragCardFormat,
  type BragCardOptions,
  type BragCardTheme,
  type BragChartMode,
} from '../lib/bragCard';

interface BragCardModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSwitchToShare?: () => void;
  report: ParsedXtbReport;
  analytics: PortfolioAnalytics;
  shareMeta: ShareMetadata | null;
}

const FORMAT_OPTIONS: BragCardFormat[] = ['landscape', 'square', 'story'];

const THEME_OPTIONS: {
  id: BragCardTheme;
  label: string;
  swatchClass: string;
}[] = [
  { id: 'dark', label: 'Ciemny', swatchClass: 'bg-slate-900 border-slate-700' },
  { id: 'navy', label: 'Granat', swatchClass: 'bg-indigo-950 border-indigo-700' },
  { id: 'light', label: 'Jasny', swatchClass: 'bg-white border-slate-300' },
];

export function BragCardModal({
  isOpen,
  onClose,
  onSwitchToShare,
  report,
  analytics,
  shareMeta,
}: BragCardModalProps) {
  const titleId = useId();
  const titleInputId = useId();
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [format, setFormat] = useState<BragCardFormat>('landscape');
  const [theme, setTheme] = useState<BragCardTheme>('dark');
  const [chartMode, setChartMode] = useState<BragChartMode>('pnl-pct');
  const [hideAmounts, setHideAmounts] = useState<boolean>(
    Boolean(shareMeta?.normalized)
  );
  const [showHoldings, setShowHoldings] = useState<boolean>(true);
  const [showFxAttribution, setShowFxAttribution] = useState<boolean>(true);
  const [customTitle, setCustomTitle] = useState<string>('');

  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'download' | 'copy' | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setCopyStatus('idle');
    setActionError(null);
    if (shareMeta?.normalized) {
      setHideAmounts(true);
    }
    closeBtnRef.current?.focus();
  }, [isOpen, shareMeta?.normalized]);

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

  const options = useMemo<BragCardOptions>(
    () => ({
      format,
      theme,
      chartMode,
      hideAmounts,
      showHoldings,
      showFxAttribution,
      customTitle,
    }),
    [
      format,
      theme,
      chartMode,
      hideAmounts,
      showHoldings,
      showFxAttribution,
      customTitle,
    ]
  );

  const model = useMemo(
    () => buildBragCardModel(report, analytics, options),
    [report, analytics, options]
  );

  useEffect(() => {
    if (!isOpen) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderBragCardToCanvas(canvas, model, options);
  }, [isOpen, model, options]);

  if (!isOpen) return null;

  const formatSpec = BRAG_FORMAT_SPECS[format];
  const hasOpenHoldings = model.holdings.length > 0;
  const hasFxAttribution = Boolean(analytics.fxAttribution);

  const handleDownload = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setActionError(null);
    setBusyAction('download');
    try {
      const blob = await canvasToPngBlob(canvas);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = buildBragFilename(model.endDate, format);
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Nie udało się zapisać pliku PNG.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyImage = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setActionError(null);
    setBusyAction('copy');
    try {
      if (
        !navigator.clipboard ||
        typeof navigator.clipboard.write !== 'function' ||
        typeof ClipboardItem === 'undefined'
      ) {
        throw new Error(
          'Twoja przeglądarka nie obsługuje kopiowania obrazów do schowka — użyj przycisku „Pobierz PNG”.'
        );
      }
      const blob = await canvasToPngBlob(canvas);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setCopyStatus('copied');
      window.setTimeout(() => setCopyStatus('idle'), 2500);
    } catch (err) {
      setCopyStatus('error');
      setActionError(
        err instanceof Error
          ? err.message
          : 'Nie udało się skopiować obrazka do schowka — użyj przycisku „Pobierz PNG”.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-[1px] overflow-y-auto"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden my-auto"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200 text-blue-700 flex items-center justify-center shrink-0">
              <ImageIcon aria-hidden="true" className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 id={titleId} className="text-sm font-semibold text-slate-900">
                Obrazek podsumowujący portfel
              </h2>
              <p className="text-xs text-slate-600">
                Gotowy PNG na Wykop, X i Discorda — generowany lokalnie.
              </p>
            </div>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Zamknij generator obrazka"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            <X aria-hidden="true" className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_310px] gap-5">
          {/* Left: Live Canvas Preview */}
          <div className="flex flex-col gap-3 min-w-0">
            <div className="flex-1 min-h-[280px] rounded-xl bg-slate-100 border border-slate-200 p-4 flex items-center justify-center overflow-hidden">
              <canvas
                ref={canvasRef}
                aria-label={`Podgląd grafiki podsumowującej portfel (${formatSpec.label})`}
                className="max-w-full max-h-[500px] w-auto h-auto rounded-lg shadow-lg ring-1 ring-slate-900/10"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <div className="inline-flex items-center gap-1.5 text-emerald-800">
                <ShieldCheck
                  aria-hidden="true"
                  className="w-4 h-4 text-emerald-700 shrink-0"
                />
                <span>Bez numeru konta, nazwy pliku i ID pozycji.</span>
              </div>
              <span className="tabular-nums font-medium text-slate-500">
                PNG • {formatSpec.hint} px
              </span>
            </div>
          </div>

          {/* Right: Customization Sidebar */}
          <div className="space-y-4">
            {/* Format selector */}
            <fieldset className="space-y-1.5">
              <legend className="text-xs font-semibold text-slate-800">
                Format grafiki
              </legend>
              <div className="grid grid-cols-1 gap-1.5">
                {FORMAT_OPTIONS.map((fmt) => {
                  const spec = BRAG_FORMAT_SPECS[fmt];
                  const active = format === fmt;
                  return (
                    <button
                      key={fmt}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setFormat(fmt)}
                      className={`px-3 py-2 rounded-lg border text-left transition-colors flex items-center justify-between gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                        active
                          ? 'bg-blue-50 border-blue-700 text-slate-900'
                          : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <span className="text-xs font-semibold">{spec.label}</span>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {spec.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {/* Theme selector */}
            <fieldset className="space-y-1.5">
              <legend className="text-xs font-semibold text-slate-800">
                Motyw kolorystyczny
              </legend>
              <div className="grid grid-cols-3 gap-1.5">
                {THEME_OPTIONS.map((t) => {
                  const active = theme === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setTheme(t.id)}
                      className={`px-2.5 py-2 rounded-lg border text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                        active
                          ? 'bg-blue-50 border-blue-700 text-slate-900 font-semibold'
                          : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`w-3 h-3 rounded-full border ${t.swatchClass}`}
                      />
                      {t.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {/* Custom header title */}
            <div className="space-y-1.5">
              <label
                htmlFor={titleInputId}
                className="block text-xs font-semibold text-slate-800"
              >
                Nagłówek (opcjonalnie)
              </label>
              <input
                id={titleInputId}
                type="text"
                maxLength={48}
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="Podsumowanie portfela"
                className="w-full px-3 py-2 rounded-md bg-white border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              />
            </div>

            {/* Chart mode */}
            <fieldset className="space-y-1.5">
              <legend className="text-xs font-semibold text-slate-800">
                Wykres na grafice
              </legend>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'pnl-pct', label: 'Stopa zwrotu (%)' },
                    { id: 'value-vs-deposits', label: 'Wartość vs Wpłaty' },
                  ] as const
                ).map((opt) => {
                  const disabled = hideAmounts && opt.id === 'value-vs-deposits';
                  const active = model.effectiveChartMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      onClick={() => setChartMode(opt.id)}
                      className={`px-2.5 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                        active
                          ? 'bg-blue-50 border-blue-700 text-slate-900 font-semibold'
                          : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              {hideAmounts && (
                <p className="text-[11px] text-slate-500">
                  Przy ukrytych kwotach tylko wykres %.
                </p>
              )}
            </fieldset>

            {/* Privacy & content toggles */}
            <div className="space-y-2 pt-1">
              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white hover:border-slate-300 p-2.5 text-xs cursor-pointer transition-colors">
                <input
                  type="checkbox"
                  checked={hideAmounts}
                  onChange={(e) => setHideAmounts(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded border-slate-300 accent-blue-700"
                />
                <div>
                  <span className="font-semibold text-slate-900 block">
                    Ukryj dokładne kwoty (tylko %)
                  </span>
                  <span className="text-slate-600 block mt-0.5 leading-snug">
                    Bez wartości w {analytics.displayCurrency}.
                  </span>
                </div>
              </label>

              {hasOpenHoldings && (
                <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white hover:border-slate-300 p-2.5 text-xs cursor-pointer transition-colors">
                  <input
                    type="checkbox"
                    checked={showHoldings}
                    onChange={(e) => setShowHoldings(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 accent-blue-700"
                  />
                  <span className="font-medium text-slate-800">
                    Pokaż skład portfela (top pozycje)
                  </span>
                </label>
              )}

              {hasFxAttribution && (
                <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white hover:border-slate-300 p-2.5 text-xs cursor-pointer transition-colors">
                  <input
                    type="checkbox"
                    checked={showFxAttribution}
                    onChange={(e) => setShowFxAttribution(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 accent-blue-700"
                  />
                  <span className="font-medium text-slate-800">
                    Pokaż wpływ kursu {analytics.accountCurrency}/PLN
                  </span>
                </label>
              )}
            </div>

            {actionError && (
              <div
                role="alert"
                className="rounded-md bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800"
              >
                {actionError}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
            <span>
              Waluta: <strong className="text-slate-800">{analytics.displayCurrency}</strong>
            </span>
            {onSwitchToShare && (
              <button
                type="button"
                onClick={onSwitchToShare}
                className="text-blue-700 hover:underline font-medium cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                Albo udostępnij link
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 rounded-md bg-white hover:bg-slate-100 border border-slate-300 text-xs font-medium text-slate-700 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              Zamknij
            </button>

            <button
              type="button"
              onClick={() => void handleCopyImage()}
              disabled={busyAction !== null}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                copyStatus === 'copied'
                  ? 'bg-emerald-700 border-emerald-700 text-white'
                  : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800'
              }`}
            >
              {copyStatus === 'copied' ? (
                <>
                  <Check aria-hidden="true" className="w-3.5 h-3.5" />
                  Skopiowano obrazek
                </>
              ) : (
                <>
                  <Copy aria-hidden="true" className="w-3.5 h-3.5" />
                  Kopiuj obrazek
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleDownload()}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-900 text-xs font-semibold text-white transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              <Download aria-hidden="true" className="w-3.5 h-3.5" />
              Pobierz PNG
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
