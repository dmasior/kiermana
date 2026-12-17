import { describe, expect, it } from 'vitest';
import { parseXtbArrayBuffer } from '../xtbParser';
import { computePortfolioAnalytics } from '../portfolioAnalytics';
import {
  buildBragCardModel,
  buildBragFilename,
  type BragCardOptions,
} from '../bragCard';
import type { FxRateData, PortfolioAnalytics } from '../../types/portfolio';
import {
  buildSyntheticXtbReportBuffer,
  SYNTHETIC_ACCOUNT_NUMBER,
  SYNTHETIC_REPORT_FILENAME,
} from './syntheticXtbFixture';

const DEFAULT_OPTIONS: BragCardOptions = {
  format: 'landscape',
  theme: 'dark',
  chartMode: 'pnl-pct',
  hideAmounts: false,
  showHoldings: true,
  showFxAttribution: true,
  customTitle: '',
};

describe('bragCard model', () => {
  it('builds a full summary model without leaking PII (account number or filename)', () => {
    const report = parseXtbArrayBuffer(
      buildSyntheticXtbReportBuffer(),
      SYNTHETIC_REPORT_FILENAME
    );
    const analytics = computePortfolioAnalytics({
      report,
      displayCurrency: 'USD',
      fxMode: 'historical',
      fxData: null,
      manualFxRate: 4.0,
      marketPrices: {},
    });

    const model = buildBragCardModel(report, analytics, {
      ...DEFAULT_OPTIONS,
      customTitle: 'Portfel #gielda 2026',
    });

    expect(model.title).toBe('Portfel #gielda 2026');
    expect(model.currency).toBe('USD');
    expect(model.isPositive).toBe(true);
    expect(model.heroReturnPctText).toMatch(/^\+2,70%$/);
    expect(model.heroPnlAmountText).toContain('270,00 USD');
    expect(model.stats).toHaveLength(3);
    expect(model.hasHoldings).toBe(true);
    expect(model.holdings[0].label).toBe('CNDX.UK');
    expect(model.chartPoints.length).toBeGreaterThan(10);

    // Ensure no PII leaks into any string field of the model
    const serialized = JSON.stringify(model);
    expect(serialized).not.toContain(SYNTHETIC_ACCOUNT_NUMBER);
    expect(serialized).not.toContain(SYNTHETIC_REPORT_FILENAME);
  });

  it('hides exact monetary amounts and locks chart mode to percentage when hideAmounts is true', () => {
    const report = parseXtbArrayBuffer(
      buildSyntheticXtbReportBuffer(),
      SYNTHETIC_REPORT_FILENAME
    );
    const analytics = computePortfolioAnalytics({
      report,
      displayCurrency: 'USD',
      fxMode: 'historical',
      fxData: null,
      manualFxRate: 4.0,
      marketPrices: {},
    });

    const model = buildBragCardModel(report, analytics, {
      ...DEFAULT_OPTIONS,
      chartMode: 'value-vs-deposits',
      hideAmounts: true,
    });

    expect(model.heroPnlAmountText).toBeNull();
    expect(model.effectiveChartMode).toBe('pnl-pct');
    expect(model.chartPoints.every((p) => p.secondary === undefined)).toBe(true);

    // None of the stat values or sublabels should leak dollar amounts
    const statsText = model.stats
      .map((s) => `${s.label} ${s.value} ${s.sublabel ?? ''}`)
      .join(' ');
    expect(statsText).not.toContain('10 275');
    expect(statsText).not.toContain('10 005');
    expect(statsText).not.toContain('270,00');
  });

  it('includes FX attribution summary when viewing foreign account in PLN with historical NBP rates', () => {
    const report = parseXtbArrayBuffer(
      buildSyntheticXtbReportBuffer(),
      SYNTHETIC_REPORT_FILENAME
    );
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

    const withAmounts = buildBragCardModel(report, plnAnalytics, DEFAULT_OPTIONS);
    expect(withAmounts.fxSummary).toContain('Aktywa:');
    expect(withAmounts.fxSummary).toContain('Kurs USD/PLN:');

    const withoutAmounts = buildBragCardModel(report, plnAnalytics, {
      ...DEFAULT_OPTIONS,
      hideAmounts: true,
    });
    expect(withoutAmounts.fxSummary).toContain('Kurs USD/PLN:');
    expect(withoutAmounts.fxSummary).not.toContain('Aktywa:');
  });

  it('aggregates overflow holdings into Pozostałe and includes Cash when >= 1.5%', () => {
    const report = parseXtbArrayBuffer(
      buildSyntheticXtbReportBuffer(),
      SYNTHETIC_REPORT_FILENAME
    );
    const baseAnalytics = computePortfolioAnalytics({
      report,
      displayCurrency: 'USD',
      fxMode: 'historical',
      fxData: null,
      manualFxRate: 4.0,
      marketPrices: {},
    });

    const makeAsset = (ticker: string, val: number, pnlPct: number) => ({
      ...baseAnalytics.assets['CNDX.UK'],
      ticker,
      currentVolume: 1,
      marketValueDisplay: val,
      costBasisDisplay: val / (1 + pnlPct / 100),
      unrealizedPnlPct: pnlPct,
    });

    const multiAnalytics: PortfolioAnalytics = {
      ...baseAnalytics,
      cashBalanceDisplay: 500,
      assets: {
        'AAA.US': makeAsset('AAA.US', 3000, 15),
        'BBB.US': makeAsset('BBB.US', 2500, -5),
        'CCC.US': makeAsset('CCC.US', 2000, 8),
        'DDD.US': makeAsset('DDD.US', 1000, 20),
        'EEE.US': makeAsset('EEE.US', 600, 4),
        'FFF.US': makeAsset('FFF.US', 400, -2),
      },
    };

    const model = buildBragCardModel(report, multiAnalytics, {
      ...DEFAULT_OPTIONS,
      format: 'landscape',
    });

    // 4 direct + 1 Pozostałe (2) + 1 Gotówka (5%)
    expect(model.holdings).toHaveLength(6);
    expect(model.holdings.map((h) => h.label)).toEqual([
      'AAA.US',
      'BBB.US',
      'CCC.US',
      'DDD.US',
      'Pozostałe (2)',
      'Gotówka',
    ]);
    const totalPct = model.holdings.reduce((s, h) => s + h.sharePct, 0);
    expect(totalPct).toBeCloseTo(100, 4);
  });

  it('generates clean PNG download filenames', () => {
    expect(buildBragFilename('2026-12-17', 'landscape')).toBe(
      'kiermana-portfel-2026-12-17-landscape.png'
    );
    expect(buildBragFilename('invalid', 'square')).toMatch(
      /^kiermana-portfel-\d{4}-\d{2}-\d{2}-square\.png$/
    );
  });
});
