import { expect, test } from '@playwright/test';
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
    await expect(page.getByText('Analiza portfela z pliku XLSX')).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Jak wygenerować raport w XTB?' })
    ).toBeVisible();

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

    const stubExternalApis = async (p: typeof page) => {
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
    };
    await stubExternalApis(page);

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
    await expect(urlInput).toHaveValue(/#r1\.[A-Za-z0-9_-]+$/);
    const anonymizedUrl = await urlInput.inputValue();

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
    await stubExternalApis(sharedPage);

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
});
