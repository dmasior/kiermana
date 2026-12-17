import { expect, test, type Page } from '@playwright/test';
import {
  buildSyntheticXtbReportBuffer,
  SYNTHETIC_ACCOUNT_NUMBER,
  SYNTHETIC_DEPOSIT_COMMENT,
  SYNTHETIC_FIRST_POSITION_ID,
  SYNTHETIC_REPORT_FILENAME,
} from '../src/lib/__tests__/syntheticXtbFixture';

const SAMPLE_XLSX_FILE = {
  name: SYNTHETIC_REPORT_FILENAME,
  mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  buffer: Buffer.from(buildSyntheticXtbReportBuffer()),
};

async function stubBasicExternalApis(p: Page) {
  await p.route('https://api.nbp.pl/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        table: 'A',
        currency: 'dolar amerykański',
        code: 'USD',
        rates: [{ no: '245/A/NBP/2026', effectiveDate: '2026-12-17', mid: 3.92 }],
      }),
    });
  });
  await p.route('https://api.allorigins.win/**', async (route) => {
    const yahooPayload = {
      chart: {
        result: [
          {
            meta: { currency: 'USD', symbol: 'CNDX.L' },
            timestamp: [Date.parse('2026-12-17T16:00:00Z') / 1000],
            indicators: { quote: [{ close: [1580.0] }] },
          },
        ],
      },
    };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ contents: JSON.stringify(yahooPayload) }),
    });
  });
}

test.describe('kiermana.pl E2E', () => {
  test('imports synthetic XLSX, verifies kiermana.pl branding, a11y roles, charts, FX modes, CSV import, and tabs without errors', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];

    page.on('pageerror', (err) => {
      pageErrors.push(`${err.name}: ${err.message}`);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    // Stub NBP API with realistic Table A responses
    await page.route('https://api.nbp.pl/**', async (route) => {
      const url = route.request().url();
      if (url.includes('/last/1/')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            table: 'A',
            currency: 'dolar amerykański',
            code: 'USD',
            rates: [{ no: '245/A/NBP/2026', effectiveDate: '2026-12-17', mid: 3.92 }],
          }),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            table: 'A',
            currency: 'dolar amerykański',
            code: 'USD',
            rates: [
              { effectiveDate: '2026-02-09', mid: 4.08 },
              { effectiveDate: '2026-03-04', mid: 4.04 },
              { effectiveDate: '2026-05-06', mid: 3.98 },
              { effectiveDate: '2026-07-06', mid: 3.95 },
              { effectiveDate: '2026-10-05', mid: 4.01 },
              { effectiveDate: '2026-12-07', mid: 3.94 },
              { effectiveDate: '2026-12-17', mid: 3.92 },
            ],
          }),
        });
      }
    });

    // Stub Yahoo relay cleanly
    await page.route('https://api.allorigins.win/**', async (route) => {
      const yahooPayload = {
        chart: {
          result: [
            {
              meta: { currency: 'USD', symbol: 'CNDX.L' },
              timestamp: [
                Date.parse('2026-02-09T16:00:00Z') / 1000,
                Date.parse('2026-03-19T16:00:00Z') / 1000,
                Date.parse('2026-05-06T16:00:00Z') / 1000,
                Date.parse('2026-07-06T16:00:00Z') / 1000,
                Date.parse('2026-10-05T16:00:00Z') / 1000,
                Date.parse('2026-12-07T16:00:00Z') / 1000,
                Date.parse('2026-12-17T16:00:00Z') / 1000,
              ],
              indicators: {
                quote: [
                  {
                    close: [1450, 1400, 1600, 1650, 1700, 1550, 1580.0],
                  },
                ],
              },
            },
          ],
        },
      };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ contents: JSON.stringify(yahooPayload) }),
      });
    });

    await page.goto('/');
    await expect(page).toHaveTitle(/kiermana\.pl/i);
    await expect(page.getByText('kiermana.pl').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Analiza portfela XTB' })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Jak wygenerować raport w XTB?' })
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: /Aplikacja jest Open Source/i })
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: /Zobacz na GitHubie/i })
    ).toHaveAttribute('href', 'https://github.com/dmasior/kiermana');
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      'content',
      'https://kiermana.pl/og-image.png'
    );
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
      'content',
      'summary_large_image'
    );

    // 1. Upload the synthetic XTB XLSX report
    await page.locator('input[type="file"]').setInputFiles(SAMPLE_XLSX_FILE);

    // Verify header, branding, and KPI cards appear
    await expect(page.getByText('kiermana.pl').first()).toBeVisible();
    await expect(page.getByText(`Konto ${SYNTHETIC_ACCOUNT_NUMBER} (USD)`)).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'NASDAQ 100 (CNDX.UK)' })
    ).toBeVisible();
    await expect(page.getByText('Wartość portfela', { exact: true })).toBeVisible();

    // Verify all 3 ECharts canvases rendered with non-zero dimensions
    const canvases = page.locator('canvas');
    await expect(canvases).toHaveCount(3);
    for (let i = 0; i < 3; i++) {
      const box = await canvases.nth(i).boundingBox();
      expect(box && box.width > 200 && box.height > 200).toBeTruthy();
    }

    // 2. Click "Zysk (USD)" tab — verify aria-selected and zero crashes
    const zyskUsdTab = page.getByRole('tab', { name: 'Zysk (USD)' });
    await zyskUsdTab.click();
    await expect(zyskUsdTab).toHaveAttribute('aria-selected', 'true');
    await page.waitForTimeout(200);
    await expect(page.getByText('Nie udało się wyrenderować wykresu')).toHaveCount(0);

    // 3. Click "Zysk (%)" and back to "Wartość vs Wpłaty"
    await page.getByRole('tab', { name: 'Zysk (%)' }).click();
    await page.waitForTimeout(150);
    await page.getByRole('tab', { name: 'Wartość vs Wpłaty' }).click();
    await page.waitForTimeout(150);

    // 4. Switch currency to PLN and test all 3 FX modes + P&L charts in PLN
    const plnBtn = page.getByRole('button', { name: 'PLN', exact: true });
    await plnBtn.click();
    await expect(plnBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Rozbicie wyniku w PLN')).toBeVisible();

    await page.getByRole('tab', { name: 'Zysk (PLN)' }).click();
    await page.waitForTimeout(150);
    await page.getByRole('tab', { name: 'Zysk (%)' }).click();
    await page.waitForTimeout(150);

    await page.getByRole('tab', { name: 'Bieżący kurs NBP' }).click();
    await page.waitForTimeout(150);

    await page.getByRole('tab', { name: 'Własny kurs' }).click();
    const rateInput = page.locator('#manual-fx-rate-input');
    await rateInput.fill('4.1500');
    await page.waitForTimeout(150);

    await page.getByRole('tab', { name: 'Historyczny NBP (dzienny)' }).click();
    await page.waitForTimeout(150);

    // 5. Test AssetPriceChart controls (range presets, DCA toggle, CSV import)
    for (const preset of ['1M', '3M', '6M', 'YTD', 'Wszystko']) {
      await page.getByRole('tab', { name: preset, exact: true }).click();
    }
    const dcaBtn = page.getByRole('button', { name: 'Linia DCA' });
    await expect(dcaBtn).toHaveAttribute('aria-pressed', 'true');
    await dcaBtn.click();
    await expect(dcaBtn).toHaveAttribute('aria-pressed', 'false');
    await dcaBtn.click();

    // Test CSV price history import (Stooq format)
    const csvInput = page.locator('input[accept=".csv,text/csv"]');
    await csvInput.setInputFiles({
      name: 'cndx_uk.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        'Date,Open,High,Low,Close,Volume\n2026-02-09,1440,1455,1435,1450,1000\n2026-06-08,1620,1640,1610,1630,1200\n2026-12-17,1570,1585,1565,1580.0,1500\n'
      ),
    });
    await expect(page.getByText('Notowania: CSV (cndx_uk.csv)')).toBeVisible();

    // 6. Click through all 4 accessible table tabs
    await page.getByRole('tab', { name: /Otwarte pozycje/ }).click();
    await expect(page.getByText(SYNTHETIC_FIRST_POSITION_ID)).toBeVisible();

    await page.getByRole('tab', { name: /Operacje gotówkowe/ }).click();
    await expect(page.getByText(SYNTHETIC_DEPOSIT_COMMENT).first()).toBeVisible();

    await page.getByRole('tab', { name: /Zamknięte/ }).click();
    await expect(
      page.getByText('Ten raport nie zawiera żadnych zamkniętych pozycji.')
    ).toBeVisible();

    await page.getByRole('tab', { name: /Transakcje/ }).click();

    // 7. Switch back to USD and click Zysk (USD) again
    await page.getByRole('button', { name: 'USD', exact: true }).click();
    await page.getByRole('tab', { name: 'Zysk (USD)' }).click();
    await page.waitForTimeout(150);

    // Assert ZERO uncaught page errors and ZERO console errors!
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('works cleanly in 100% offline mode (all external requests fail)', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => {
      pageErrors.push(`${err.name}: ${err.message}`);
    });

    await page.route('https://api.nbp.pl/**', (r) => r.abort('failed'));
    await page.route('https://api.allorigins.win/**', (r) => r.abort('failed'));

    await page.goto('/');
    await page.locator('input[type="file"]').setInputFiles(SAMPLE_XLSX_FILE);

    await expect(page.getByText(`Konto ${SYNTHETIC_ACCOUNT_NUMBER} (USD)`)).toBeVisible();
    await expect(page.getByText('Tryb offline (XLSX)')).toBeVisible();

    // Click through P&L modes in offline mode too
    await page.getByRole('tab', { name: 'Zysk (USD)' }).click();
    await page.getByRole('tab', { name: 'Zysk (%)' }).click();
    await page.getByRole('button', { name: 'PLN', exact: true }).click();
    await page.getByRole('tab', { name: 'Zysk (PLN)' }).click();
    await page.waitForTimeout(150);

    expect(pageErrors).toEqual([]);
  });

  test('shares anonymized report via URL hash, restores view state, supports hiding amounts, and handles invalid links', async ({
    page,
    context,
  }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(`${err.name}: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await stubBasicExternalApis(page);

    await page.goto('/');
    await page.locator('input[type="file"]').setInputFiles(SAMPLE_XLSX_FILE);
    await expect(page.getByText(`Konto ${SYNTHETIC_ACCOUNT_NUMBER} (USD)`)).toBeVisible();

    // Customize view state: PLN + manual FX 4.1500
    await page.getByRole('button', { name: 'PLN', exact: true }).click();
    await page.getByRole('tab', { name: 'Własny kurs' }).click();
    await page.locator('#manual-fx-rate-input').fill('4.1500');

    // Open Share modal
    await page.getByRole('button', { name: 'Udostępnij' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText('Anonimizacja danych konta aktywna automatycznie')
    ).toBeVisible();

    const urlInput = dialog.locator('#share-link-url');
    await expect(urlInput).toHaveValue(/\?og=1\.[A-Za-z0-9_-]+#r1\.[A-Za-z0-9_-]+$/);
    const anonymizedUrl = await urlInput.inputValue();

    // Verify ?og= payload never leaks account number or monetary amounts
    const ogToken = new URL(anonymizedUrl).searchParams.get('og') || '';
    const ogRawJson = Buffer.from(
      ogToken.slice(2).replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    ).toString('utf8');
    expect(ogRawJson).not.toContain(SYNTHETIC_ACCOUNT_NUMBER);
    expect(ogRawJson).not.toContain(SYNTHETIC_FIRST_POSITION_ID);

    // Toggling off dynamic social preview removes ?og= while keeping #r1...
    const socialOgCheckbox = dialog.getByLabel(/Podgląd wykresu na X, Wykopie i Discordzie/);
    await socialOgCheckbox.uncheck();
    await expect(urlInput).not.toHaveValue(/\?og=/);
    await expect(urlInput).toHaveValue(/#r1\.[A-Za-z0-9_-]+$/);
    await socialOgCheckbox.check();
    await expect(urlInput).toHaveValue(/\?og=1\.[A-Za-z0-9_-]+#r1\.[A-Za-z0-9_-]+$/);

    // Also generate normalized (hidden amounts) link
    await dialog.getByLabel(/Ukryj dokładne kwoty/).check();
    await expect(urlInput).not.toHaveValue(anonymizedUrl);
    const normalizedUrl = await urlInput.inputValue();

    // 1. Open anonymized link in a fresh page
    const sharedPage = await context.newPage();
    sharedPage.on('pageerror', (err) => pageErrors.push(`${err.name}: ${err.message}`));
    sharedPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    await stubBasicExternalApis(sharedPage);

    await sharedPage.goto(anonymizedUrl);
    await expect(sharedPage.getByText('Oglądasz udostępniony raport.')).toBeVisible();
    await expect(sharedPage.getByText('Konto anonimowe (USD)')).toBeVisible();
    await expect(sharedPage.getByText(SYNTHETIC_ACCOUNT_NUMBER)).toHaveCount(0);

    // View state restored
    await expect(sharedPage.getByRole('button', { name: 'PLN', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(sharedPage.getByRole('tab', { name: 'Własny kurs' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    await expect(sharedPage.locator('#manual-fx-rate-input')).toHaveValue('4.1500');

    // Verify PII stripped in tables
    await sharedPage.getByRole('tab', { name: /Otwarte pozycje/ }).click();
    await expect(sharedPage.getByText(SYNTHETIC_FIRST_POSITION_ID)).toHaveCount(0);
    await sharedPage.getByRole('tab', { name: /Operacje gotówkowe/ }).click();
    await expect(sharedPage.getByText(SYNTHETIC_DEPOSIT_COMMENT)).toHaveCount(0);

    // 2. Open normalized link in fresh page
    await sharedPage.goto(normalizedUrl);
    await expect(sharedPage.getByText(/Kwoty i wolumeny zostały przeskalowane/)).toBeVisible();

    // Uploading a local XLSX on a shared ?og=...#r1... page strips ?og= and restores default title
    await sharedPage.locator('input[accept=".xlsx,.xls"]').setInputFiles(SAMPLE_XLSX_FILE);
    await expect(sharedPage.getByText(`Konto ${SYNTHETIC_ACCOUNT_NUMBER} (USD)`)).toBeVisible();
    expect(new URL(sharedPage.url()).searchParams.has('og')).toBe(false);
    expect(new URL(sharedPage.url()).hash).toBe('');
    await expect(sharedPage).toHaveTitle(/Analiza portfela XTB/);

    // 3. Corrupted share link displays error cleanly
    const brokenPage = await context.newPage();
    brokenPage.on('pageerror', (err) => pageErrors.push(`${err.name}: ${err.message}`));
    await brokenPage.goto('/#r1.corrupted!!!');
    await expect(brokenPage.getByRole('alert')).toBeVisible();

    await sharedPage.close();
    await brokenPage.close();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('generates portfolio brag image across formats/themes and downloads valid PNG', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(`${err.name}: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.route('https://api.nbp.pl/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          table: 'A',
          currency: 'dolar amerykański',
          code: 'USD',
          rates: [{ no: '245/A/NBP/2026', effectiveDate: '2026-12-17', mid: 3.92 }],
        }),
      });
    });
    await page.route('https://api.allorigins.win/**', async (route) => {
      const yahooPayload = {
        chart: {
          result: [
            {
              meta: { currency: 'USD', symbol: 'CNDX.L' },
              timestamp: [
                Date.parse('2026-02-09T16:00:00Z') / 1000,
                Date.parse('2026-05-06T16:00:00Z') / 1000,
                Date.parse('2026-10-05T16:00:00Z') / 1000,
                Date.parse('2026-12-17T16:00:00Z') / 1000,
              ],
              indicators: { quote: [{ close: [1450, 1600, 1700, 1580.0] }] },
            },
          ],
        },
      };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ contents: JSON.stringify(yahooPayload) }),
      });
    });

    await page.goto('/');
    await page.locator('input[type="file"]').setInputFiles(SAMPLE_XLSX_FILE);
    await expect(page.getByText(`Konto ${SYNTHETIC_ACCOUNT_NUMBER} (USD)`)).toBeVisible();

    // Open brag image generator modal
    await page.getByRole('button', { name: 'Obrazek' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole('heading', { name: 'Obrazek podsumowujący portfel' })
    ).toBeVisible();

    const previewCanvas = dialog.locator('canvas');
    await expect(previewCanvas).toBeVisible();

    // Verify default 16:9 canvas dimensions (1200x675)
    let dims = await previewCanvas.evaluate((c: HTMLCanvasElement) => ({
      width: c.width,
      height: c.height,
    }));
    expect(dims).toEqual({ width: 1200, height: 675 });

    // Customize title, toggle theme, toggle chart mode, switch formats
    await dialog.getByLabel('Nagłówek (opcjonalnie)').fill('Portfel #gielda 2026');
    await dialog.getByRole('button', { name: 'Granat' }).click();
    await dialog.getByRole('button', { name: 'Wartość vs Wpłaty' }).click();
    await dialog.getByRole('button', { name: /Kwadrat/ }).click();

    dims = await previewCanvas.evaluate((c: HTMLCanvasElement) => ({
      width: c.width,
      height: c.height,
    }));
    expect(dims).toEqual({ width: 1080, height: 1080 });

    await dialog.getByRole('button', { name: /Stories/ }).click();
    dims = await previewCanvas.evaluate((c: HTMLCanvasElement) => ({
      width: c.width,
      height: c.height,
    }));
    expect(dims).toEqual({ width: 1080, height: 1920 });

    // Switch back to 16:9, toggle hide amounts (verify Value vs Deposits disables)
    await dialog.getByRole('button', { name: /Wykop/ }).click();
    await dialog.getByLabel(/Ukryj dokładne kwoty/).check();
    await expect(
      dialog.getByRole('button', { name: 'Wartość vs Wpłaty' })
    ).toBeDisabled();

    // Trigger PNG download and verify valid PNG signature
    const downloadPromise = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Pobierz PNG' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(
      'kiermana-portfel-2026-12-17-landscape.png'
    );

    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    if (stream) {
      for await (const chunk of stream) {
        chunks.push(Buffer.from(chunk));
      }
    }
    const pngBuffer = Buffer.concat(chunks);
    expect(pngBuffer.length).toBeGreaterThan(5000);
    // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
    expect(pngBuffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');

    // Close modal with Escape
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('opens demo mode 100% offline, switches scenarios, supports URL deep-links, modals, back navigation, and XLSX replacement', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    let externalRequests = 0;

    page.on('pageerror', (err) => pageErrors.push(`${err.name}: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    // Block all external APIs to guarantee demo runs 100% offline with zero network calls
    await page.route('https://api.nbp.pl/**', (r) => {
      externalRequests += 1;
      return r.abort('failed');
    });
    await page.route('https://api.allorigins.win/**', (r) => {
      externalRequests += 1;
      return r.abort('failed');
    });

    await page.goto('/');
    const demoBtn = page.getByRole('button', { name: 'Zobacz demo' });
    await expect(demoBtn).toBeVisible();
    await demoBtn.click();

    // Default scenario (etf-usd) loads immediately and updates URL + title
    await expect(page).toHaveURL(/\?demo=etf-usd$/);
    await expect(page).toHaveTitle(/Demo: ETF DCA \(USD\)/);
    await expect(page.getByText('Portfel demo (USD)')).toBeVisible();
    await expect(page.getByText('Dane demo', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Odśwież dane' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Symbol Yahoo' })).toHaveCount(0);
    await expect(page.getByText(/Notowania: Demo \(CNDX\.L\)/)).toBeVisible();

    // Multi-asset demo renders 4 ECharts canvases (price + portfolio + lots + allocation pie)
    const canvases = page.locator('canvas');
    await expect(canvases).toHaveCount(4);

    // Switch to PLN using embedded NBP demo rates & verify FX attribution strip
    const plnBtn = page.getByRole('button', { name: 'PLN', exact: true });
    await plnBtn.click();
    await expect(plnBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Rozbicie wyniku w PLN')).toBeVisible();
    await expect(page.getByText(/Kursy NBP \(demo\):/)).toBeVisible();

    // Activating skip-to-content (#main-content) or clicking active scenario does NOT reset PLN state
    const skipLink = page.locator('a[href="#main-content"]');
    await skipLink.focus();
    await skipLink.press('Enter');
    await expect(page).toHaveURL(/\?demo=etf-usd#main-content$/);
    await expect(plnBtn).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'ETF DCA (USD)' }).click();
    await expect(plnBtn).toHaveAttribute('aria-pressed', 'true');

    // Switch scenario to Akcje GPW (PLN)
    await page.getByRole('button', { name: 'Akcje GPW (PLN)' }).click();
    await expect(page).toHaveURL(/\?demo=stocks-pln$/);
    await expect(page).toHaveTitle(/Demo: Akcje GPW \(PLN\)/);
    await expect(page.getByText('Portfel demo (PLN)')).toBeVisible();
    await page.getByRole('tab', { name: /Zamknięte/ }).click();
    await expect(page.getByText('DNP.PL').first()).toBeVisible();

    // Switch scenario to Globalny ETF (EUR)
    await page.getByRole('button', { name: 'Globalny ETF (EUR)' }).click();
    await expect(page).toHaveURL(/\?demo=global-eur$/);
    await expect(page.getByText('Portfel demo (EUR)')).toBeVisible();
    await expect(page.getByText(/Notowania: Demo \(VWCE\.DE\)/)).toBeVisible();

    // Modals (Obrazek & Udostępnij) work in demo mode
    await page.getByRole('button', { name: 'Obrazek' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.getByRole('button', { name: 'Udostępnij' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.locator('#share-link-url')).toHaveValue(/#r1\.[A-Za-z0-9_-]+$/);
    await page.keyboard.press('Escape');

    // Zero external network requests and zero console errors in demo mode
    expect(externalRequests).toBe(0);
    expect(consoleErrors).toEqual([]);

    // Exit demo via "Wróć" button returns to landing page, cleans URL & resets title
    await page.getByRole('button', { name: 'Wróć' }).click();
    await expect(page.getByRole('heading', { name: 'Analiza portfela XTB' })).toBeVisible();
    await expect(page).toHaveTitle(/Analiza portfela XTB/);
    expect(new URL(page.url()).searchParams.has('demo')).toBe(false);

    // Browser Back/Forward (popstate) restores demo and returns to landing page
    await page.goBack();
    await expect(page.getByText('Portfel demo (EUR)')).toBeVisible();
    await page.goForward();
    await expect(page.getByRole('heading', { name: 'Analiza portfela XTB' })).toBeVisible();

    // Hash deep-link (#demo=global-eur) normalizes to ?demo=global-eur
    await page.goto('/#demo=global-eur');
    await expect(page).toHaveURL(/\?demo=global-eur$/);
    await expect(page.getByText('Portfel demo (EUR)')).toBeVisible();

    // Direct URL deep-link (?demo=stocks-pln) opens selected scenario immediately
    await page.goto('/?demo=stocks-pln');
    await expect(page.getByText('Portfel demo (PLN)')).toBeVisible();
    expect(externalRequests).toBe(0);

    // Re-stub external APIs before replacing demo with a real XLSX report
    await page.unroute('https://api.nbp.pl/**');
    await page.unroute('https://api.allorigins.win/**');
    await stubBasicExternalApis(page);

    // Uploading a real XLSX cleanly exits demo mode, removes ?demo, and restores default title
    await page.locator('input[accept=".xlsx,.xls"]').setInputFiles(SAMPLE_XLSX_FILE);
    await expect(page.getByText(`Konto ${SYNTHETIC_ACCOUNT_NUMBER} (USD)`)).toBeVisible();
    await expect(page).toHaveTitle(/Analiza portfela XTB/);
    expect(new URL(page.url()).searchParams.has('demo')).toBe(false);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
