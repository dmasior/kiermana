import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DEMO_SCENARIO_ID,
  DEMO_SCENARIOS,
  getDemoBundle,
  getDemoScenarioFromLocation,
  isDemoHash,
} from '../demoScenarios';
import { computePortfolioAnalytics } from '../portfolioAnalytics';

describe('demoScenarios', () => {
  it('parses demo URL query and hash formats cleanly', () => {
    expect(isDemoHash('')).toBe(false);
    expect(isDemoHash('#r1.somehash')).toBe(false);
    expect(isDemoHash('#demo-other')).toBe(false);
    expect(isDemoHash('#main-content')).toBe(false);
    expect(isDemoHash('#demo')).toBe(true);
    expect(isDemoHash('#demo=stocks-pln')).toBe(true);
    expect(isDemoHash('#DEMO/GLOBAL-EUR')).toBe(true);

    expect(getDemoScenarioFromLocation('', '')).toBeNull();
    expect(getDemoScenarioFromLocation('?foo=bar', '')).toBeNull();
    expect(getDemoScenarioFromLocation('', '#r1.somehash')).toBeNull();
    expect(getDemoScenarioFromLocation('', '#demo-other')).toBeNull();

    expect(getDemoScenarioFromLocation('?demo', '')).toBe(DEFAULT_DEMO_SCENARIO_ID);
    expect(getDemoScenarioFromLocation('?demo=1', '')).toBe(DEFAULT_DEMO_SCENARIO_ID);
    expect(getDemoScenarioFromLocation('?demo=unknown', '')).toBe(DEFAULT_DEMO_SCENARIO_ID);
    expect(getDemoScenarioFromLocation('?demo=stocks-pln', '')).toBe('stocks-pln');
    expect(getDemoScenarioFromLocation('?demo=STOCKS-PLN', '')).toBe('stocks-pln');
    expect(getDemoScenarioFromLocation('?demo=global-eur', '')).toBe('global-eur');
    // Query param takes precedence over hash
    expect(getDemoScenarioFromLocation('?demo=stocks-pln', '#demo=global-eur')).toBe('stocks-pln');

    expect(getDemoScenarioFromLocation('', '#demo')).toBe(DEFAULT_DEMO_SCENARIO_ID);
    expect(getDemoScenarioFromLocation('', '#demo=stocks-pln')).toBe('stocks-pln');
    expect(getDemoScenarioFromLocation('', '#demo/global-eur')).toBe('global-eur');
    expect(getDemoScenarioFromLocation('', '#DEMO=GLOBAL-EUR')).toBe('global-eur');
  });

  for (const scenarioMeta of DEMO_SCENARIOS) {
    it(`builds mathematically consistent data for "${scenarioMeta.id}"`, () => {
      const bundle = getDemoBundle(scenarioMeta.id);
      const { report, marketPrices, fxData } = bundle;

      expect(report.accountNumber).toBe('');
      expect(report.accountCurrency).toBe(scenarioMeta.currency);
      expect(report.tickers.length).toBeGreaterThanOrEqual(2);
      expect(report.trades.length).toBeGreaterThan(0);
      expect(report.openLots.length).toBeGreaterThan(0);

      // Every ticker has full daily OHLC series matching every trade price & report price
      for (const ticker of report.tickers) {
        const series = marketPrices[ticker];
        expect(series).toBeDefined();
        expect(series.source).toBe('yahoo');
        expect(series.currency).toBe(scenarioMeta.currency);
        expect(series.points.length).toBeGreaterThan(100);

        for (const pt of series.points) {
          expect(pt.open).toBeDefined();
          expect(pt.high).toBeDefined();
          expect(pt.low).toBeDefined();
          expect(pt.low!).toBeLessThanOrEqual(Math.min(pt.open!, pt.close) + 1e-6);
          expect(pt.high!).toBeGreaterThanOrEqual(Math.max(pt.open!, pt.close) - 1e-6);
        }

        const pointByDate = new Map(series.points.map((p) => [p.date, p.close]));
        for (const tr of report.trades.filter((t) => t.ticker === ticker)) {
          expect(pointByDate.get(tr.dateKey)).toBeCloseTo(tr.price, 2);
        }
        const lastPt = series.points[series.points.length - 1];
        expect(lastPt.close).toBeCloseTo(report.reportPrices[ticker], 2);
      }

      const analytics = computePortfolioAnalytics({
        report,
        displayCurrency: report.accountCurrency,
        fxMode: 'historical',
        fxData,
        manualFxRate: fxData?.spotRate || 1,
        marketPrices,
      });

      expect(analytics.portfolioTimeline.length).toBeGreaterThan(200);
      expect(analytics.totalValueDisplay).toBeGreaterThan(0);
      expect(analytics.netDepositsDisplay).toBeGreaterThan(0);
      expect(report.reportedOpenValue).toBeCloseTo(analytics.holdingsValueDisplay, 1);

      // Cash balance should never go negative on any day
      for (const day of analytics.portfolioTimeline) {
        expect(day.cashBalanceAccount).toBeGreaterThanOrEqual(-0.01);
      }

      // Open summaries match computed current volumes
      for (const summary of report.openSummaries) {
        expect(analytics.assets[summary.ticker].currentVolume).toBeCloseTo(summary.volume, 4);
      }

      // Every dividend matches the held share count * per-share rate in its comment
      for (const op of report.cashOperations.filter((c) => c.kind === 'dividend')) {
        const match = op.comment.match(/([0-9]+(?:\.[0-9]+)?)\/\s*SHR/i);
        expect(match).not.toBeNull();
        const perShare = Number(match![1]);
        const heldVolume = report.trades
          .filter((t) => t.ticker === op.ticker && t.time.getTime() <= op.time.getTime())
          .reduce((acc, t) => acc + (t.side === 'BUY' ? t.volume : -t.volume), 0);
        expect(op.amount).toBeCloseTo(heldVolume * perShare, 2);
      }

      // Foreign currency scenarios provide embedded NBP rates & FX attribution in PLN
      if (report.accountCurrency !== 'PLN') {
        expect(fxData).not.toBeNull();
        expect(fxData!.source).toBe('nbp');
        expect(Object.keys(fxData!.dailyRates).length).toBeGreaterThan(200);

        const plnAnalytics = computePortfolioAnalytics({
          report,
          displayCurrency: 'PLN',
          fxMode: 'historical',
          fxData,
          manualFxRate: fxData!.spotRate,
          marketPrices,
        });
        expect(plnAnalytics.fxAttribution).toBeDefined();
        expect(plnAnalytics.fxAttribution!.avgDepositFxRate).toBeGreaterThan(3);
        expect(plnAnalytics.fxAttribution!.currentFxRate).toBeCloseTo(fxData!.spotRate, 4);
      } else {
        expect(fxData).toBeNull();
      }
    });
  }

  it('showcases mixed green/red DCA lots, partial sell, and dividends in etf-usd', () => {
    const bundle = getDemoBundle('etf-usd');
    const analytics = computePortfolioAnalytics({
      report: bundle.report,
      displayCurrency: 'USD',
      fxMode: 'historical',
      fxData: bundle.fxData,
      manualFxRate: bundle.fxData!.spotRate,
      marketPrices: bundle.marketPrices,
    });

    const cndx = analytics.assets['CNDX.UK'];
    expect(cndx.buyMarkers.some((m) => m.pnlDisplay > 0)).toBe(true);
    expect(cndx.buyMarkers.some((m) => m.pnlDisplay < 0)).toBe(true);
    expect(bundle.report.closedPositions.length).toBeGreaterThan(0);
    expect(analytics.dividendsDisplay).toBeGreaterThan(0);
    expect(analytics.interestNetDisplay).toBeGreaterThan(0);
  });

  it('showcases a fully closed position in stocks-pln', () => {
    const bundle = getDemoBundle('stocks-pln');
    const analytics = computePortfolioAnalytics({
      report: bundle.report,
      displayCurrency: 'PLN',
      fxMode: 'historical',
      fxData: null,
      manualFxRate: 1,
      marketPrices: bundle.marketPrices,
    });

    expect(analytics.assets['DNP.PL'].currentVolume).toBe(0);
    expect(analytics.assets['DNP.PL'].realizedPnlAccount).toBeGreaterThan(0);
    expect(bundle.report.closedPositions.some((cp) => cp.ticker === 'DNP.PL')).toBe(true);
  });
});
