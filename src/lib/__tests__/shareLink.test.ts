import { describe, expect, it } from 'vitest';
import { parseXtbArrayBuffer } from '../xtbParser';
import { computePortfolioAnalytics } from '../portfolioAnalytics';
import {
  buildShareUrl,
  decodeShareHash,
  encodeReportToShareHash,
  isShareHash,
  SHARE_HASH_PREFIX,
  SHARE_NORMALIZED_TARGET,
  type ShareViewState,
} from '../shareLink';
import {
  buildSyntheticXtbReportBuffer,
  SYNTHETIC_ACCOUNT_NUMBER,
  SYNTHETIC_DEPOSIT_COMMENT,
  SYNTHETIC_FIRST_POSITION_ID,
  SYNTHETIC_REPORT_FILENAME,
} from './syntheticXtbFixture';

function makeSyntheticReport() {
  return parseXtbArrayBuffer(buildSyntheticXtbReportBuffer(), SYNTHETIC_REPORT_FILENAME);
}

describe('shareLink encoder & decoder', () => {
  it('round-trips anonymized report + viewState with identical analytics and strips PII', async () => {
    const report = makeSyntheticReport();
    const viewState: ShareViewState = {
      displayCurrency: 'PLN',
      fxMode: 'manual',
      manualFxRate: '4.1500',
      selectedTicker: 'CNDX.UK',
      customYahooSymbols: { 'CNDX.UK': 'CNDX.L' },
    };

    const hash = await encodeReportToShareHash({
      report,
      viewState,
      options: { anonymizeAccount: true, hideAmounts: false },
    });

    expect(isShareHash(hash)).toBe(true);
    expect(hash.startsWith(SHARE_HASH_PREFIX)).toBe(true);
    // Compact payload should be very small for a typical report
    expect(hash.length).toBeLessThan(2000);

    const decoded = await decodeShareHash(hash);

    // Anonymization checks: zero PII leakage
    expect(decoded.meta).toEqual({ anonymized: true, normalized: false });
    expect(decoded.report.accountNumber).toBe('');
    expect(decoded.report.fileName).toBe('Udostępniony raport');

    const serializedDecoded = JSON.stringify(decoded.report);
    expect(serializedDecoded).not.toContain(SYNTHETIC_ACCOUNT_NUMBER);
    expect(serializedDecoded).not.toContain(SYNTHETIC_FIRST_POSITION_ID);
    expect(serializedDecoded).not.toContain(SYNTHETIC_DEPOSIT_COMMENT);
    expect(serializedDecoded).not.toContain(SYNTHETIC_REPORT_FILENAME);

    // View state round-trips cleanly
    expect(decoded.viewState).toEqual(viewState);

    // Portfolio analytics must match identically
    const origAnalytics = computePortfolioAnalytics({
      report,
      displayCurrency: 'PLN',
      fxMode: 'manual',
      fxData: null,
      manualFxRate: 4.15,
      marketPrices: {},
    });
    const decodedAnalytics = computePortfolioAnalytics({
      report: decoded.report,
      displayCurrency: 'PLN',
      fxMode: 'manual',
      fxData: null,
      manualFxRate: 4.15,
      marketPrices: {},
    });

    expect(decodedAnalytics.totalValueDisplay).toBeCloseTo(origAnalytics.totalValueDisplay, 2);
    expect(decodedAnalytics.netDepositsDisplay).toBeCloseTo(origAnalytics.netDepositsDisplay, 2);
    expect(decodedAnalytics.cashBalanceDisplay).toBeCloseTo(origAnalytics.cashBalanceDisplay, 2);
    expect(decodedAnalytics.totalPnlDisplay).toBeCloseTo(origAnalytics.totalPnlDisplay, 2);
    expect(decodedAnalytics.totalPnlPct).toBeCloseTo(origAnalytics.totalPnlPct, 4);
    expect(decodedAnalytics.unrealizedPnlPct).toBeCloseTo(origAnalytics.unrealizedPnlPct, 4);

    const origAsset = origAnalytics.assets['CNDX.UK'];
    const decAsset = decodedAnalytics.assets['CNDX.UK'];
    expect(decAsset.currentVolume).toBeCloseTo(origAsset.currentVolume, 4);
    expect(decAsset.avgCostAccount).toBeCloseTo(origAsset.avgCostAccount, 4);
    expect(decAsset.latestPriceAccount).toBeCloseTo(origAsset.latestPriceAccount, 4);
    expect(decAsset.buyMarkers.length).toBe(origAsset.buyMarkers.length);
  });

  it('normalizes amounts to 10 000 while keeping prices and percentage returns identical', async () => {
    const report = makeSyntheticReport();
    const origAnalytics = computePortfolioAnalytics({
      report,
      displayCurrency: 'USD',
      fxMode: 'historical',
      fxData: null,
      manualFxRate: 4.0,
      marketPrices: {},
    });

    const { url, hash } = await buildShareUrl({
      report,
      viewState: {
        displayCurrency: 'USD',
        fxMode: 'historical',
        manualFxRate: '4.0000',
        selectedTicker: 'CNDX.UK',
        customYahooSymbols: {},
      },
      options: { anonymizeAccount: true, hideAmounts: true },
      baseUrl: 'https://kiermana.pl/#old-hash',
    });

    expect(url).toBe(`https://kiermana.pl/${hash}`);

    const decoded = await decodeShareHash(hash);
    expect(decoded.meta).toEqual({ anonymized: true, normalized: true });

    const normAnalytics = computePortfolioAnalytics({
      report: decoded.report,
      displayCurrency: 'USD',
      fxMode: 'historical',
      fxData: null,
      manualFxRate: 4.0,
      marketPrices: {},
    });

    // Portfolio total value normalized to ~10 000 USD
    expect(normAnalytics.totalValueDisplay).toBeCloseTo(SHARE_NORMALIZED_TARGET, 0);

    // Percentage returns & actual asset prices must stay identical
    expect(normAnalytics.totalPnlPct).toBeCloseTo(origAnalytics.totalPnlPct, 2);
    expect(normAnalytics.unrealizedPnlPct).toBeCloseTo(origAnalytics.unrealizedPnlPct, 2);
    expect(normAnalytics.assets['CNDX.UK'].latestPriceAccount).toBeCloseTo(
      origAnalytics.assets['CNDX.UK'].latestPriceAccount,
      4
    );
    expect(normAnalytics.assets['CNDX.UK'].avgCostAccount).toBeCloseTo(
      origAnalytics.assets['CNDX.UK'].avgCostAccount,
      2
    );

    // Re-sharing an already normalized report preserves the normalized flag
    const resharedHash = await encodeReportToShareHash({
      report: decoded.report,
      viewState: decoded.viewState,
      options: { anonymizeAccount: true, hideAmounts: false, alreadyNormalized: true },
    });
    const reshared = await decodeShareHash(resharedHash);
    expect(reshared.meta.normalized).toBe(true);
  });

  it('round-trips closedPositions accurately and anonymizes their IDs and comments', async () => {
    const report = makeSyntheticReport();
    report.closedPositions = [
      {
        positionId: 'POS-SECRET-999',
        instrument: 'NASDAQ 100',
        ticker: 'CNDX.UK',
        category: 'ETF',
        type: 'BUY',
        volume: 1.5,
        openPrice: 1400,
        openTime: new Date('2026-02-10T10:00:00Z'),
        closePrice: 1550,
        closeTime: new Date('2026-05-10T12:00:00Z'),
        profitLoss: 225,
        grossProfit: 225,
        purchaseValue: 2100,
        saleValue: 2325,
        commission: -2,
        swap: 0,
        rollover: 0,
        comment: 'Private note 12345',
      },
    ];

    const hash = await encodeReportToShareHash({
      report,
      viewState: {
        displayCurrency: 'USD',
        fxMode: 'historical',
        manualFxRate: '4.0000',
        selectedTicker: 'CNDX.UK',
        customYahooSymbols: {},
      },
      options: { anonymizeAccount: true, hideAmounts: false },
    });

    const decoded = await decodeShareHash(hash);
    expect(decoded.report.closedPositions).toHaveLength(1);
    const cp = decoded.report.closedPositions[0];
    expect(cp.positionId).not.toBe('POS-SECRET-999');
    expect(cp.comment).toBe('');
    expect(cp.profitLoss).toBeCloseTo(225, 4);
    expect(cp.purchaseValue).toBeCloseTo(2100, 4);
    expect(cp.saleValue).toBeCloseTo(2325, 4);
    expect(cp.commission).toBeCloseTo(-2, 4);
  });

  it('rejects invalid, corrupted, or empty share hashes cleanly', async () => {
    expect(isShareHash('#other')).toBe(false);
    await expect(decodeShareHash('#other')).rejects.toThrow();
    await expect(decodeShareHash('#r1.')).rejects.toThrow();
    await expect(decodeShareHash('#r1.not valid base64!!!')).rejects.toThrow();
    await expect(decodeShareHash('#r1.AAAA')).rejects.toThrow();
  });
});
