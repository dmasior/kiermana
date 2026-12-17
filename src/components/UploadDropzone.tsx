import { useRef, useState } from 'react';
import { ExternalLink, Lock, Play, Upload } from 'lucide-react';

const GITHUB_REPO_URL = 'https://github.com/dmasior/kiermana';

function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
    >
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
    </svg>
  );
}

interface UploadDropzoneProps {
  onFileSelected: (file: File) => void;
  onOpenDemo: () => void;
  loading: boolean;
  error: string | null;
}

export function UploadDropzone({
  onFileSelected,
  onOpenDemo,
  loading,
  error,
}: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (file) onFileSelected(file);
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="w-7 h-7 rounded-md bg-slate-900 text-white text-xs font-bold flex items-center justify-center tracking-tight"
            >
              k
            </span>
            <span className="text-base font-semibold tracking-tight text-slate-900">
              kiermana<span className="text-blue-700">.pl</span>
            </span>
          </div>
          <span className="text-xs text-slate-600">Dla raportów XTB</span>
        </div>
      </header>

      <main
        id="main-content"
        className="flex-1 flex flex-col items-center justify-center px-4 py-10"
      >
        <div className="max-w-xl w-full space-y-5">
          <div className="space-y-1.5 text-center sm:text-left">
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
              Analiza portfela XTB
            </h1>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
              Wrzuć raport <code className="font-mono text-xs sm:text-sm bg-slate-200/70 px-1.5 py-0.5 rounded text-slate-800">.xlsx</code> z&nbsp;xStation — wykres zysku, punkty DCA i&nbsp;kursy NBP.
            </p>
          </div>

          <section
            aria-labelledby="upload-heading"
            className="rounded-lg bg-white border border-slate-200 p-6 sm:p-8 space-y-4"
          >
            <h2 id="upload-heading" className="sr-only">
              Wczytaj raport XTB
            </h2>

            <div
              role="button"
              tabIndex={0}
              aria-label="Wybierz lub upuść plik raportu XTB w formacie XLSX"
              aria-disabled={loading}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  inputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setDragging(false);
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                handleFiles(e.dataTransfer.files);
              }}
              onClick={() => inputRef.current?.click()}
              className={`cursor-pointer rounded-lg border-2 border-dashed p-8 sm:p-10 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
                dragging
                  ? 'border-blue-700 bg-blue-50/60'
                  : 'border-slate-300 bg-slate-50/60 hover:border-slate-400 hover:bg-slate-50'
              }`}
            >
              <input
                ref={inputRef}
                type="file"
                accept=".xlsx,.xls"
                aria-label="Wybierz plik raportu XTB XLSX"
                className="sr-only"
                onChange={(e) => {
                  handleFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <div
                aria-hidden="true"
                className="mx-auto w-11 h-11 rounded-lg bg-white border border-slate-200 flex items-center justify-center mb-3.5"
              >
                <Upload className="w-5 h-5 text-slate-700" />
              </div>
              <p className="text-sm sm:text-base font-semibold text-slate-900">
                {loading ? 'Przetwarzanie raportu...' : 'Upuść plik .xlsx z XTB'}
              </p>
              <p className="text-xs text-slate-600 mt-1">
                Konta PLN, USD, EUR
              </p>
              <div className="mt-4">
                <span className="inline-flex items-center px-4 py-2 rounded-md bg-slate-900 text-white text-xs font-semibold">
                  Wybierz plik
                </span>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-md bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-800"
              >
                {error}
              </div>
            )}

            <div className="rounded-md bg-slate-50 border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-800">
                  Nie masz pod ręką raportu XTB?
                </p>
                <p className="text-xs text-slate-600 mt-0.5">
                  Sprawdź aplikację na 3 przykładowych portfelach (USD, PLN, EUR).
                </p>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={onOpenDemo}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-white hover:bg-slate-100 border border-slate-300 text-xs font-semibold text-slate-900 transition-colors cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                <Play aria-hidden="true" className="w-3.5 h-3.5 text-blue-700 fill-blue-700" />
                Zobacz demo
              </button>
            </div>

            <div className="flex items-center gap-2 pt-0.5 text-xs text-slate-600">
              <Lock aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span>100% lokalnie w&nbsp;przeglądarce — plik nigdzie nie trafia.</span>
            </div>
          </section>

          <section
            aria-labelledby="how-to-export-heading"
            className="rounded-lg bg-white border border-slate-200 p-5 sm:p-6 space-y-3"
          >
            <h2
              id="how-to-export-heading"
              className="text-sm font-semibold text-slate-900"
            >
              Jak wygenerować raport w XTB?
            </h2>
            <ol className="space-y-2 text-xs sm:text-sm text-slate-600 leading-relaxed">
              <li className="flex items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className="w-5 h-5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5"
                >
                  1
                </span>
                <span>
                  Zaloguj się do <strong className="font-medium text-slate-800">xStation</strong> (web) i&nbsp;wybierz konto.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className="w-5 h-5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5"
                >
                  2
                </span>
                <span>
                  Wejdź w&nbsp;<strong className="font-medium text-slate-800">Historia</strong> → <strong className="font-medium text-slate-800">Eksportuj / Nowy raport</strong>.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className="w-5 h-5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5"
                >
                  3
                </span>
                <span>
                  Wybierz pełny zakres dat i&nbsp;format <strong className="font-medium text-slate-800">Excel (.xlsx)</strong>.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className="w-5 h-5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5"
                >
                  4
                </span>
                <span>Wrzuć pobrany plik powyżej.</span>
              </li>
            </ol>
          </section>

          <section
            aria-labelledby="open-source-heading"
            className="rounded-lg bg-white border border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2">
              <GitHubIcon className="w-4 h-4 text-slate-800 shrink-0" />
              <h2
                id="open-source-heading"
                className="text-sm font-semibold text-slate-900"
              >
                Aplikacja jest Open Source (MIT)
              </h2>
            </div>
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              <GitHubIcon className="w-3.5 h-3.5 shrink-0" />
              <span>Zobacz na GitHubie</span>
              <ExternalLink aria-hidden="true" className="w-3 h-3 opacity-80 shrink-0" />
            </a>
          </section>
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span className="font-medium text-slate-700">kiermana.pl</span>
          <span>Dane wyłącznie informacyjne</span>
        </div>
      </footer>
    </div>
  );
}
