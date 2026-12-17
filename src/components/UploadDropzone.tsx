import { useRef, useState } from 'react';
import { Lock, Upload } from 'lucide-react';

interface UploadDropzoneProps {
  onFileSelected: (file: File) => void;
  loading: boolean;
  error: string | null;
}

export function UploadDropzone({
  onFileSelected,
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
          <span className="text-xs text-slate-600">
            Analiza raportów maklerskich XTB
          </span>
        </div>
      </header>

      <main
        id="main-content"
        className="flex-1 flex flex-col items-center justify-center px-4 py-12"
      >
        <div className="max-w-xl w-full space-y-6">
          <div className="space-y-2 text-center sm:text-left">
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
              Analiza portfela z pliku XLSX
            </h1>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
              Wgraj raport wyeksportowany z XTB, aby przeanalizować zmiany wartości aktywów w
              czasie, dokładne punkty zakupów, średnią cenę DCA oraz przeliczenie walut po
              historycznych kursach NBP.
            </p>
          </div>

          <section
            aria-labelledby="upload-heading"
            className="rounded-lg bg-white border border-slate-200 p-6 sm:p-8 space-y-5"
          >
            <h2 id="upload-heading" className="sr-only">
              Wczytaj raport maklerski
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
                className="mx-auto w-11 h-11 rounded-lg bg-white border border-slate-200 flex items-center justify-center mb-4"
              >
                <Upload className="w-5 h-5 text-slate-700" />
              </div>
              <p className="text-sm sm:text-base font-semibold text-slate-900">
                {loading
                  ? 'Przetwarzanie raportu...'
                  : 'Przeciągnij plik .xlsx tutaj lub kliknij, aby wybrać'}
              </p>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                Obsługuje pełny format raportów XTB (Open Positions, Cash Operations, Closed
                Positions)
              </p>
              <div className="mt-5">
                <span className="inline-flex items-center px-4 py-2 rounded-md bg-slate-900 text-white text-xs font-semibold">
                  Wybierz plik z dysku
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

            <div className="flex items-start gap-2.5 pt-1 text-xs text-slate-600 leading-relaxed">
              <Lock aria-hidden="true" className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
              <span>
                Dane z pliku XLSX są przetwarzane wyłącznie lokalnie w Twojej przeglądarce — nic
                nie jest wysyłane na serwer.
              </span>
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
                  Zaloguj się do platformy webowej <strong className="font-medium text-slate-800">xStation</strong> i wybierz konto (np. USD, EUR, PLN).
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
                  Przejdź do zakładki <strong className="font-medium text-slate-800">Historia</strong> i kliknij <strong className="font-medium text-slate-800">Eksportuj</strong> / <strong className="font-medium text-slate-800">Nowy raport</strong>.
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
                  Ustaw pełny zakres dat (od pierwszej wpłaty do dziś), wybierz format <strong className="font-medium text-slate-800">Excel (.xlsx)</strong> i pobierz plik.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className="w-5 h-5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5"
                >
                  4
                </span>
                <span>
                  Przeciągnij pobrany plik <code className="font-mono text-xs bg-slate-100 px-1 py-0.5 rounded text-slate-800">.xlsx</code> w pole powyżej lub wybierz go z dysku.
                </span>
              </li>
            </ol>
          </section>
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span className="font-medium text-slate-700">kiermana.pl</span>
          <span>Przetwarzanie lokalne w przeglądarce • Dane wyłącznie informacyjne</span>
        </div>
      </footer>
    </div>
  );
}
