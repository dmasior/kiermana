# kiermana.pl

Darmowa aplikacja open source do analizy portfela XTB z pliku `.xlsx` — 100% lokalnie w przeglądarce.

## Co potrafi

- **Wykres portfela i stopy zwrotu** — wartość w czasie vs wpłaty netto oraz krzywa `%`.
- **Punkty zakupów i średnia DCA** — wszystkie transakcje naniesione na notowania aktywa.
- **Kursy NBP i wpływ FX** — przeliczenie na PLN po kursach historycznych lub bieżących NBP.
- **Udostępnianie** — zanonimizowany link (z dynamiczną kartą OG `%` bez bazy danych) oraz generator gotowych grafik PNG.

## Jak wygenerować raport w XTB?

1. Zaloguj się do **xStation** (web) i wybierz konto (PLN, USD, EUR).
2. Wejdź w **Historia** → **Eksportuj / Nowy raport**.
3. Wybierz pełny zakres dat i format **Excel (`.xlsx`)**.
4. Wrzuć plik na **kiermana.pl**.

## Uruchomienie lokalne

```bash
npm install
npm run dev
```

## Licencja

[MIT](./LICENSE)
