# kiermana.pl

Analiza portfela inwestycyjnego na podstawie raportu z XTB (`.xlsx`). Wszystkie dane przetwarzane są wyłącznie lokalnie w przeglądarce.

## Jak wygenerować raport w XTB i go zaimportować

1. Zaloguj się do platformy webowej **xStation** (XTB) i wybierz właściwe konto (np. USD, EUR, PLN).
2. Wejdź w zakładkę **Historia** (lub **Historia konta**) i kliknij **Eksportuj** / **Nowy raport**.
3. Ustaw pełny **zakres dat** (od pierwszej wpłaty do dziś), wybierz format **Excel (`.xlsx`)** i wygeneruj plik.
4. Pobierz raport `.xlsx` na dysk, a następnie przeciągnij go do okna **kiermana.pl** (lub wybierz przyciskiem **Wybierz plik z dysku**).

## Uruchomienie lokalne

```bash
npm install
npm run dev
```

## Licencja

[MIT](./LICENSE)
