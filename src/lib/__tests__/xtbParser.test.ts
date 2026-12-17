import { describe, expect, it } from 'vitest';
import { parseExcelDate, parseTradeComment, parseXtbArrayBuffer } from '../xtbParser';
import { computePortfolioAnalytics, resolveFxRateForDate } from '../portfolioAnalytics';
import { mapXtbTickerToYahoo } from '../tickerMapping';
import { parsePriceHistoryCsv } from '../marketService';
import { escapeHtml } from '../formatters';
import type { FxRateData } from '../../types/portfolio';
import {
  buildSyntheticXtbReportBuffer,
  SYNTHETIC_ACCOUNT_NUMBER,
  SYNTHETIC_REPORT_FILENAME,
} from './syntheticXtbFixture';

describe('tickerMapping', () => {
  it('maps XTB exchange suffixes to Yahoo Finance symbols', () => {
    expect(mapXtbTickerToYahoo('CNDX.UK')).toBe('CNDX.L');
    expect(mapXtbTickerToYahoo('VWCE.DE')).toBe('VWCE.DE');
    expect(mapXtbTickerToYahoo('AAPL.US')).toBe('AAPL');
    expect(mapXtbTickerToYahoo('CDR.PL')).toBe('CDR.WA');
    expect(mapXtbTickerToYahoo('BRK.B.US')).toBe('BRK-B');
  });
});

describe('parseTradeComment', () => {
  it('handles fractional splits with and without ticker', () => {
    expect(parseTradeComment('OPEN BUY CNDX.UK 1/1.5576 @ 1534.20')).toEqual({
      tickerFromComment: 'CNDX.UK',
      volume: 1,
      price: 1534.2,
    });
    expect(parseTradeComment('OPEN BUY CNDX.UK 0.5576/1.5576 @ 1534.20')).toEqual({
      tickerFromComment: 'CNDX.UK',
      volume: 0.5576,
      price: 1534.2,
    });
    expect(parseTradeComment('OPEN BUY 0.047 @ 1662.80')).toEqual({
      tickerFromComment: undefined,
      volume: 0.047,
      price: 1662.8,
    });
    expect(parseTradeComment('OPEN BUY 2/2.3488 @ 1662.60')).toEqual({
      tickerFromComment: undefined,
      volume: 2,
      price: 1662.6,
    });
  });
});

describe('Synthetic XTB report parsing and analytics', () => {
  it('reconciles volumes, values, cash, and P&L with XTB summary', () => {
    const arrayBuffer = buildSyntheticXtbReportBuffer();

    const report = parseXtbArrayBuffer(arrayBuffer, SYNTHETIC_REPORT_FILENAME);

    expect(report.accountNumber).toBe(SYNTHETIC_ACCOUNT_NUMBER);
    expect(report.accountCurrency).toBe('USD');
    expect(report.tickers).toEqual(['CNDX.UK']);
    expect(report.instrumentNames['CNDX.UK']).toBe('NASDAQ 100');
    expect(report.reportPrices['CNDX.UK']).toBeCloseTo(1580.0, 2);
    expect(report.openLots.length).toBe(6);

    // Verify Transfer exchange rate extracted
    const transferOp = report.cashOperations.find((o) =>
      o.rawType.toLowerCase().includes('transfer')
    );
    expect(transferOp?.transferExchangeRate).toBeCloseTo(0.2525, 6);

    // Run analytics in native USD (offline fallback)
    const usdAnalytics = computePortfolioAnalytics({
      report,
      displayCurrency: 'USD',
      fxMode: 'historical',
      fxData: null,
      manualFxRate: 4.0,
      marketPrices: {},
    });

    const cndx = usdAnalytics.assets['CNDX.UK'];
    expect(cndx).toBeDefined();
    expect(cndx.currentVolume).toBeCloseTo(6.5, 4);
    expect(cndx.marketValueAccount).toBeCloseTo(10270.0, 1);
    expect(cndx.unrealizedPnlAccount).toBeCloseTo(270.0, 1);
    expect(cndx.buyMarkers.length).toBeGreaterThanOrEqual(5);
    expect(usdAnalytics.cashBalanceDisplay).toBeCloseTo(5.0, 2);

    // Run analytics in PLN with historical NBP FX rates
    const mockFx: FxRateData = {
      baseCurrency: 'USD',
      quoteCurrency: 'PLN',
      spotRate: 3.9,
      spotDate: '2026-12-17',
      dailyRates: {
        '2026-02-09': 4.1,
        '2026-05-06': 4.0,
        '2026-10-05': 3.95,
        '2026-12-17': 3.9,
      },
      source: 'nbp',
    };

    const plnAnalytics = computePortfolioAnalytics({
      report,
      displayCurrency: 'PLN',
      fxMode: 'historical',
      fxData: mockFx,
      manualFxRate: 4.0,
      marketPrices: {},
    });

    expect(plnAnalytics.displayCurrency).toBe('PLN');
    expect(plnAnalytics.effectiveSpotFx).toBeCloseTo(3.9, 4);
    expect(plnAnalytics.fxAttribution).toBeDefined();
    // Mathematical identity: assetReturnDisplay + fxReturnDisplay == totalPnlDisplay
    const attr = plnAnalytics.fxAttribution!;
    expect(attr.assetReturnDisplay + attr.fxReturnDisplay).toBeCloseTo(
      plnAnalytics.totalPnlDisplay,
      2
    );

    // Weekend FX carry-forward test (2026-02-14 is Saturday -> should pick 2026-02-09)
    expect(
      resolveFxRateForDate('2026-02-14', 'USD', 'PLN', 'historical', mockFx, 4.0)
    ).toBeCloseTo(4.1, 4);

    // Mismatched FX baseCurrency must NOT be applied to EUR account
    expect(
      resolveFxRateForDate('2026-02-14', 'EUR', 'PLN', 'historical', mockFx, 4.3)
    ).toBeCloseTo(4.3, 4);

    // Cross-currency Yahoo quote (e.g. GBP/EUR quote on USD account) must safely fall back
    const mismatchedAnalytics = computePortfolioAnalytics({
      report,
      displayCurrency: 'USD',
      fxMode: 'historical',
      fxData: null,
      manualFxRate: 4.0,
      marketPrices: {
        'CNDX.UK': {
          xtbTicker: 'CNDX.UK',
          yahooSymbol: 'CNDX.L',
          currency: 'EUR',
          source: 'yahoo',
          points: [{ date: '2026-12-17', close: 100 }],
        },
      },
    });
    expect(mismatchedAnalytics.assets['CNDX.UK'].priceSource).toBe('xlsx-fallback');
    expect(mismatchedAnalytics.assets['CNDX.UK'].marketValueAccount).toBeCloseTo(
      10270.0,
      1
    );
  });
});

describe('Security & CSV & edge-case regressions', () => {
  it('escapes HTML special characters for tooltips', () => {
    expect(escapeHtml('<img src=x onerror="alert(1)">')).toBe(
      '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'
    );
  });

  it('does not parse plain 4-digit year string as 1905 Excel serial date', () => {
    expect(parseExcelDate('2026')).toBeNull();
    expect(parseExcelDate(2026)).toBeNull();
  });

  it('parses Stooq English and Polish CSV price histories', () => {
    const csv =
      'Data;Otwarcie;Najwyzszy;Najnizszy;Zamkniecie;Wolumen\n2026-02-10;1440,0;1455,0;1435,0;1450,5;500\n2026-02-09;1430,0;1440,0;1420,0;1435,25;400\n';
    const parsed = parsePriceHistoryCsv(csv, 'CNDX.UK', 'Stooq CSV');
    expect(parsed.points).toHaveLength(2);
    expect(parsed.points[0]).toMatchObject({ date: '2026-02-09', close: 1435.25 });
    expect(parsed.points[1]).toMatchObject({ date: '2026-02-10', close: 1450.5 });
  });
});
