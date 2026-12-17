import type {
  AssetDayPoint,
  AssetTimeline,
  CurrencyCode,
  FxMode,
  FxRateData,
  MarketPriceSeries,
  ParsedXtbReport,
  PortfolioAnalytics,
  PortfolioDayPoint,
  TradeDayMarker,
  TradeExecution,
} from '../types/portfolio';
import { formatDateKey } from './xtbParser';

function addDays(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return formatDateKey(dt);
}

export function buildDateRange(startKey: string, endKey: string): string[] {
  const dates: string[] = [];
  if (!startKey || !endKey || startKey > endKey) return dates;
  let cur = startKey;
  let guard = 0;
  while (cur <= endKey && guard < 10_000) {
    dates.push(cur);
    cur = addDays(cur, 1);
    guard++;
  }
  return dates;
}

export function resolveFxRateForDate(
  dateKey: string,
  accountCurrency: CurrencyCode,
  displayCurrency: CurrencyCode,
  fxMode: FxMode,
  fxData: FxRateData | null,
  manualRate: number
): number {
  if (accountCurrency === displayCurrency) return 1;
  if (fxMode === 'manual') {
    return manualRate > 0 ? manualRate : fxData?.spotRate || 1;
  }
  if (fxMode === 'spot') {
    const validSpot =
      fxData &&
      fxData.baseCurrency.toUpperCase() === accountCurrency.toUpperCase() &&
      fxData.spotRate > 0
        ? fxData.spotRate
        : 0;
    return validSpot > 0 ? validSpot : manualRate || 1;
  }
  // Historical mode: exact date or most recent prior business day (NBP publishes Mon-Fri)
  const validFx =
    fxData && fxData.baseCurrency.toUpperCase() === accountCurrency.toUpperCase()
      ? fxData
      : null;

  if (validFx && Object.keys(validFx.dailyRates).length > 0) {
    if (validFx.dailyRates[dateKey] !== undefined) {
      return validFx.dailyRates[dateKey];
    }
    // Look backwards up to 14 days for weekend/holiday
    let probe = dateKey;
    for (let i = 0; i < 14; i++) {
      probe = addDays(probe, -1);
      if (validFx.dailyRates[probe] !== undefined) {
        return validFx.dailyRates[probe];
      }
    }
    // If dateKey is before earliest available rate, use earliest available; if after latest, use spot
    const sortedKeys = Object.keys(validFx.dailyRates).sort();
    if (dateKey < sortedKeys[0]) return validFx.dailyRates[sortedKeys[0]];
    return validFx.spotRate || validFx.dailyRates[sortedKeys[sortedKeys.length - 1]];
  }
  return validFx?.spotRate || manualRate || 1;
}

/**
 * Builds a daily price map for a ticker using Yahoo Finance series when available,
 * falling back smoothly to trade execution prices + report closing price.
 */
function buildDailyPriceLookup(
  dates: string[],
  trades: TradeExecution[],
  reportDateKey: string,
  reportPrice: number | undefined,
  accountCurrency: CurrencyCode,
  marketSeries: MarketPriceSeries | undefined
): {
  priceByDate: Record<string, number>;
  interpolatedDates: Set<string>;
  source: 'yahoo' | 'xlsx-fallback';
  yahooSymbol?: string;
} {
  const priceByDate: Record<string, number> = {};
  const interpolatedDates = new Set<string>();

  // Prevent silently mixing cross-currency Yahoo quotes (e.g. USD quotes on a PLN account)
  const currencyMatches =
    !marketSeries?.currency ||
    marketSeries.currency.toUpperCase() === accountCurrency.toUpperCase();

  if (
    marketSeries &&
    marketSeries.source === 'yahoo' &&
    marketSeries.points.length > 0 &&
    currencyMatches
  ) {
    const rawMap: Record<string, number> = {};
    for (const p of marketSeries.points) {
      if (Number.isFinite(p.close) && p.close > 0) {
        rawMap[p.date] = p.close;
      }
    }
    const sortedMarketDates = Object.keys(rawMap).sort();
    let lastKnown: number | undefined = undefined;
    // Seed with nearest prior market price if available
    if (sortedMarketDates.length > 0 && sortedMarketDates[0] <= dates[0]) {
      for (const md of sortedMarketDates) {
        if (md <= dates[0]) lastKnown = rawMap[md];
        else break;
      }
    }

    // Volume-weighted trade prices on trade days as backup when market price hasn't started yet
    const tradeDayBuckets: Record<string, { val: number; vol: number }> = {};
    for (const t of trades) {
      const b = tradeDayBuckets[t.dateKey] || { val: 0, vol: 0 };
      b.val += t.price * t.volume;
      b.vol += t.volume;
      tradeDayBuckets[t.dateKey] = b;
    }
    const tradeDayAvg: Record<string, number> = {};
    for (const [d, b] of Object.entries(tradeDayBuckets)) {
      if (b.vol > 0) tradeDayAvg[d] = b.val / b.vol;
    }

    for (const d of dates) {
      if (rawMap[d] !== undefined) {
        lastKnown = rawMap[d];
        priceByDate[d] = lastKnown;
      } else if (lastKnown !== undefined) {
        priceByDate[d] = lastKnown;
        interpolatedDates.add(d);
      } else if (tradeDayAvg[d] !== undefined) {
        lastKnown = tradeDayAvg[d];
        priceByDate[d] = lastKnown;
        interpolatedDates.add(d);
      } else if (sortedMarketDates.length > 0) {
        priceByDate[d] = rawMap[sortedMarketDates[0]];
        interpolatedDates.add(d);
      } else if (reportPrice) {
        priceByDate[d] = reportPrice;
        interpolatedDates.add(d);
      }
    }

    // If the report date is after the latest Yahoo quote and we have a reportPrice, anchor reportDateKey
    const lastYahooDate = sortedMarketDates[sortedMarketDates.length - 1];
    if (reportPrice && reportDateKey > lastYahooDate) {
      for (const d of dates) {
        if (d >= reportDateKey) {
          priceByDate[d] = reportPrice;
          interpolatedDates.add(d);
        }
      }
    }

    return {
      priceByDate,
      interpolatedDates,
      source: 'yahoo',
      yahooSymbol: marketSeries.yahooSymbol,
    };
  }

  // Offline / fallback mode: construct anchor points from trade days + report date
  const anchorMap = new Map<string, number>();
  const dayBuckets: Record<string, { val: number; vol: number }> = {};
  for (const t of trades) {
    const b = dayBuckets[t.dateKey] || { val: 0, vol: 0 };
    b.val += t.price * t.volume;
    b.vol += t.volume;
    dayBuckets[t.dateKey] = b;
  }
  for (const [d, b] of Object.entries(dayBuckets)) {
    if (b.vol > 0) anchorMap.set(d, b.val / b.vol);
  }
  if (reportPrice && reportPrice > 0) {
    anchorMap.set(reportDateKey, reportPrice);
  }

  const anchors = Array.from(anchorMap.entries()).sort((a, b) =>
    a[0].localeCompare(b[0])
  );

  if (anchors.length === 0) {
    for (const d of dates) {
      priceByDate[d] = 0;
      interpolatedDates.add(d);
    }
    return { priceByDate, interpolatedDates, source: 'xlsx-fallback' };
  }

  let idx = 0;
  for (const d of dates) {
    if (anchorMap.has(d)) {
      priceByDate[d] = anchorMap.get(d)!;
      continue;
    }
    interpolatedDates.add(d);
    while (idx + 1 < anchors.length && anchors[idx + 1][0] < d) {
      idx++;
    }
    if (d <= anchors[0][0]) {
      priceByDate[d] = anchors[0][1];
    } else if (idx + 1 >= anchors.length) {
      priceByDate[d] = anchors[anchors.length - 1][1];
    } else {
      // Linear interpolation between known trade/report price anchors
      const [d0, p0] = anchors[idx];
      const [d1, p1] = anchors[idx + 1];
      const t0 = Date.parse(d0);
      const t1 = Date.parse(d1);
      const t = Date.parse(d);
      const frac = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
      priceByDate[d] = p0 + (p1 - p0) * frac;
    }
  }

  return { priceByDate, interpolatedDates, source: 'xlsx-fallback' };
}

export function computePortfolioAnalytics(params: {
  report: ParsedXtbReport;
  displayCurrency: CurrencyCode;
  fxMode: FxMode;
  fxData: FxRateData | null;
  manualFxRate: number;
  marketPrices: Record<string, MarketPriceSeries>;
}): PortfolioAnalytics {
  const { report, displayCurrency, fxMode, fxData, manualFxRate, marketPrices } =
    params;

  const accountCurrency = report.accountCurrency;
  const reportDateKey = formatDateKey(report.reportGeneratedAt);

  // Determine global start & end date
  const allEventDates: string[] = [];
  report.cashOperations.forEach((op) => allEventDates.push(op.dateKey));
  report.trades.forEach((t) => allEventDates.push(t.dateKey));

  const sortedEventDates = allEventDates.sort();
  const startDateKey =
    sortedEventDates.length > 0 ? sortedEventDates[0] : reportDateKey;

  let endDateKey = reportDateKey;
  if (
    sortedEventDates.length > 0 &&
    sortedEventDates[sortedEventDates.length - 1] > endDateKey
  ) {
    endDateKey = sortedEventDates[sortedEventDates.length - 1];
  }
  for (const series of Object.values(marketPrices)) {
    if (series.source === 'yahoo' && series.points.length > 0) {
      const last = series.points[series.points.length - 1].date;
      if (last > endDateKey) endDateKey = last;
    }
  }

  const dates = buildDateRange(startDateKey, endDateKey);
  const fxByDate: Record<string, number> = {};
  for (const d of dates) {
    fxByDate[d] = resolveFxRateForDate(
      d,
      accountCurrency,
      displayCurrency,
      fxMode,
      fxData,
      manualFxRate
    );
  }

  const effectiveSpotFx =
    dates.length > 0
      ? fxByDate[dates[dates.length - 1]]
      : resolveFxRateForDate(
          reportDateKey,
          accountCurrency,
          displayCurrency,
          fxMode,
          fxData,
          manualFxRate
        );

  // Build per-asset timelines
  const assets: Record<string, AssetTimeline> = {};

  for (const ticker of report.tickers) {
    const tickerTrades = report.trades.filter((t) => t.ticker === ticker);
    const tradesByDate: Record<string, TradeExecution[]> = {};
    for (const t of tickerTrades) {
      (tradesByDate[t.dateKey] ||= []).push(t);
    }

    const firstTradeDate =
      tickerTrades.length > 0 ? tickerTrades[0].dateKey : startDateKey;
    const assetDates = buildDateRange(firstTradeDate, endDateKey);

    const { priceByDate, interpolatedDates, source, yahooSymbol } =
      buildDailyPriceLookup(
        assetDates,
        tickerTrades,
        reportDateKey,
        report.reportPrices[ticker],
        accountCurrency,
        marketPrices[ticker]
      );

    let volume = 0;
    let costBasisAccount = 0;
    let costBasisDisplay = 0;
    let realizedPnlAccount = 0;

    const points: AssetDayPoint[] = [];

    for (const d of assetDates) {
      const fx = fxByDate[d] ?? effectiveSpotFx;
      const dayTrades = tradesByDate[d] || [];

      for (const tr of dayTrades) {
        if (tr.side === 'BUY') {
          volume += tr.volume;
          costBasisAccount += tr.value;
          costBasisDisplay += tr.value * fx;
        } else {
          // Average cost reduction on SELL
          const sellFraction = volume > 0 ? Math.min(1, tr.volume / volume) : 0;
          const removedCostAcc = costBasisAccount * sellFraction;
          const removedCostDisp = costBasisDisplay * sellFraction;
          realizedPnlAccount += tr.value - removedCostAcc;
          volume = Math.max(0, volume - tr.volume);
          costBasisAccount = Math.max(0, costBasisAccount - removedCostAcc);
          costBasisDisplay = Math.max(0, costBasisDisplay - removedCostDisp);
          if (volume < 1e-8) {
            volume = 0;
            costBasisAccount = 0;
            costBasisDisplay = 0;
          }
        }
      }

      const priceAccount = priceByDate[d] || 0;
      const priceDisplay = priceAccount * fx;
      const marketValueAccount = volume * priceAccount;
      const marketValueDisplay = volume * priceDisplay;
      const unrealizedPnlAccount = marketValueAccount - costBasisAccount;
      const unrealizedPnlDisplay = marketValueDisplay - costBasisDisplay;
      const unrealizedPnlPct =
        costBasisDisplay > 0 ? (unrealizedPnlDisplay / costBasisDisplay) * 100 : 0;

      points.push({
        date: d,
        priceAccount,
        priceDisplay,
        avgCostAccount: volume > 1e-8 ? costBasisAccount / volume : null,
        avgCostDisplay: volume > 1e-8 ? costBasisDisplay / volume : null,
        volume,
        costBasisAccount,
        costBasisDisplay,
        marketValueAccount,
        marketValueDisplay,
        unrealizedPnlAccount,
        unrealizedPnlDisplay,
        unrealizedPnlPct,
        fxRate: fx,
        isInterpolated: interpolatedDates.has(d),
      });
    }

    const lastPt = points[points.length - 1];
    const latestPriceAccount =
      lastPt?.priceAccount || report.reportPrices[ticker] || 0;
    const latestFx = lastPt?.fxRate || effectiveSpotFx;
    const latestPriceDisplay = latestPriceAccount * latestFx;

    // Build buy & sell markers grouped per day
    const buyMarkers: TradeDayMarker[] = [];
    const sellMarkers: TradeDayMarker[] = [];

    for (const [date, dayTrades] of Object.entries(tradesByDate).sort((a, b) =>
      a[0].localeCompare(b[0])
    )) {
      const fx = fxByDate[date] ?? effectiveSpotFx;
      for (const side of ['BUY', 'SELL'] as const) {
        const subset = dayTrades.filter((t) => t.side === side);
        if (subset.length === 0) continue;
        const totalVolume = subset.reduce((acc, t) => acc + t.volume, 0);
        const totalValueAccount = subset.reduce((acc, t) => acc + t.value, 0);
        const weightedPriceAccount =
          totalVolume > 0 ? totalValueAccount / totalVolume : 0;
        const totalValueDisplay = totalValueAccount * fx;
        const weightedPriceDisplay = weightedPriceAccount * fx;

        const currentValueAccount = totalVolume * latestPriceAccount;
        const currentValueDisplay = totalVolume * latestPriceDisplay;
        const pnlAccount =
          side === 'BUY'
            ? currentValueAccount - totalValueAccount
            : totalValueAccount - currentValueAccount;
        const pnlDisplay =
          side === 'BUY'
            ? currentValueDisplay - totalValueDisplay
            : totalValueDisplay - currentValueDisplay;
        const pnlPct =
          totalValueDisplay > 0 ? (pnlDisplay / totalValueDisplay) * 100 : 0;

        const marker: TradeDayMarker = {
          date,
          side,
          ticker,
          totalVolume,
          weightedPriceAccount,
          weightedPriceDisplay,
          totalValueAccount,
          totalValueDisplay,
          fxRate: fx,
          currentValueAccount,
          currentValueDisplay,
          pnlAccount,
          pnlDisplay,
          pnlPct,
          trades: subset,
        };
        if (side === 'BUY') buyMarkers.push(marker);
        else sellMarkers.push(marker);
      }
    }

    // Add realized P&L from Closed Positions sheet if present
    const closedForTicker = report.closedPositions.filter(
      (c) => c.ticker === ticker
    );
    const closedRealized = closedForTicker.reduce(
      (sum, c) => sum + c.profitLoss,
      0
    );

    assets[ticker] = {
      ticker,
      instrument: report.instrumentNames[ticker] || ticker,
      category: report.instrumentCategories[ticker] || 'ETF',
      priceSource: source,
      yahooSymbol,
      latestPriceAccount,
      latestPriceDisplay,
      latestDate: lastPt?.date || reportDateKey,
      currentVolume: lastPt?.volume || 0,
      avgCostAccount: lastPt?.avgCostAccount || 0,
      avgCostDisplay: lastPt?.avgCostDisplay || 0,
      costBasisAccount: lastPt?.costBasisAccount || 0,
      costBasisDisplay: lastPt?.costBasisDisplay || 0,
      marketValueAccount: lastPt?.marketValueAccount || 0,
      marketValueDisplay: lastPt?.marketValueDisplay || 0,
      unrealizedPnlAccount: lastPt?.unrealizedPnlAccount || 0,
      unrealizedPnlDisplay: lastPt?.unrealizedPnlDisplay || 0,
      unrealizedPnlPct: lastPt?.unrealizedPnlPct || 0,
      realizedPnlAccount:
        closedForTicker.length > 0 ? closedRealized : realizedPnlAccount,
      points,
      buyMarkers,
      sellMarkers,
    };
  }

  // Index each asset's points by date for fast total portfolio aggregation
  const assetPointLookup: Record<string, Record<string, AssetDayPoint>> = {};
  for (const [ticker, timeline] of Object.entries(assets)) {
    const map: Record<string, AssetDayPoint> = {};
    for (const pt of timeline.points) {
      map[pt.date] = pt;
    }
    assetPointLookup[ticker] = map;
  }

  // Group Cash Operations by date for running cash & net deposits
  const cashByDate: Record<string, typeof report.cashOperations> = {};
  for (const op of report.cashOperations) {
    (cashByDate[op.dateKey] ||= []).push(op);
  }

  let runningCashAccount = 0;
  let runningDepositsAccount = 0;
  let runningDepositsDisplay = 0;
  let dividendsDisplay = 0;
  let interestNetDisplay = 0;
  let feesDisplay = 0;

  const portfolioTimeline: PortfolioDayPoint[] = [];

  for (const d of dates) {
    const fx = fxByDate[d] ?? effectiveSpotFx;
    const ops = cashByDate[d] || [];

    for (const op of ops) {
      runningCashAccount += op.amount;
      if (op.kind === 'deposit' || op.kind === 'withdrawal') {
        runningDepositsAccount += op.amount;
        runningDepositsDisplay += op.amount * fx;
      } else if (op.kind === 'dividend') {
        dividendsDisplay += op.amount * fx;
      } else if (op.kind === 'interest') {
        interestNetDisplay += op.amount * fx;
      } else if (op.kind === 'tax') {
        if (op.rawType.toLowerCase().includes('withholding')) {
          dividendsDisplay += op.amount * fx;
        } else {
          interestNetDisplay += op.amount * fx;
        }
      } else if (op.kind === 'fee') {
        feesDisplay += op.amount * fx;
      }
    }

    let holdingsValueAccount = 0;
    let holdingsValueDisplay = 0;
    let costBasisAccount = 0;
    let costBasisDisplay = 0;

    for (const ticker of report.tickers) {
      const pt = assetPointLookup[ticker]?.[d];
      if (pt) {
        holdingsValueAccount += pt.marketValueAccount;
        holdingsValueDisplay += pt.marketValueDisplay;
        costBasisAccount += pt.costBasisAccount;
        costBasisDisplay += pt.costBasisDisplay;
      }
    }

    const cashBalanceDisplay = runningCashAccount * fx;
    const totalValueAccount = holdingsValueAccount + runningCashAccount;
    const totalValueDisplay = holdingsValueDisplay + cashBalanceDisplay;
    const totalPnlAccount = totalValueAccount - runningDepositsAccount;
    const totalPnlDisplay = totalValueDisplay - runningDepositsDisplay;
    const totalPnlPct =
      runningDepositsDisplay > 0
        ? (totalPnlDisplay / runningDepositsDisplay) * 100
        : 0;

    portfolioTimeline.push({
      date: d,
      investedCapitalAccount: runningDepositsAccount,
      investedCapitalDisplay: runningDepositsDisplay,
      costBasisAccount,
      costBasisDisplay,
      holdingsValueAccount,
      holdingsValueDisplay,
      cashBalanceAccount: runningCashAccount,
      cashBalanceDisplay,
      totalValueAccount,
      totalValueDisplay,
      totalPnlAccount,
      totalPnlDisplay,
      totalPnlPct,
      fxRate: fx,
    });
  }

  const latestPort = portfolioTimeline[portfolioTimeline.length - 1];
  const holdingsValueDisplay = latestPort?.holdingsValueDisplay ?? 0;
  const cashBalanceDisplay = latestPort?.cashBalanceDisplay ?? 0;
  const totalValueDisplay = latestPort?.totalValueDisplay ?? 0;
  const netDepositsDisplay = latestPort?.investedCapitalDisplay ?? 0;
  const costBasisDisplay = latestPort?.costBasisDisplay ?? 0;
  const unrealizedPnlDisplay = holdingsValueDisplay - costBasisDisplay;
  const unrealizedPnlPct =
    costBasisDisplay > 0 ? (unrealizedPnlDisplay / costBasisDisplay) * 100 : 0;
  const realizedPnlDisplay = Object.values(assets).reduce(
    (sum, a) => sum + a.realizedPnlAccount * effectiveSpotFx,
    0
  );
  const totalPnlDisplay = latestPort?.totalPnlDisplay ?? 0;
  const totalPnlPct = latestPort?.totalPnlPct ?? 0;

  // FX Attribution when converting a foreign currency account to PLN using historical rates
  let fxAttribution: PortfolioAnalytics['fxAttribution'] = undefined;
  if (
    accountCurrency !== displayCurrency &&
    fxMode === 'historical' &&
    latestPort &&
    latestPort.investedCapitalAccount > 0
  ) {
    const avgDepositFxRate =
      latestPort.investedCapitalDisplay / latestPort.investedCapitalAccount;
    const currentFxRate = effectiveSpotFx;
    // Asset return measured in account currency, valued at current FX rate
    const assetReturnDisplay = latestPort.totalPnlAccount * currentFxRate;
    // Pure FX translation gain/loss on deposited capital
    const fxReturnDisplay =
      latestPort.investedCapitalAccount * (currentFxRate - avgDepositFxRate);
    const fxChangePct =
      avgDepositFxRate > 0
        ? ((currentFxRate - avgDepositFxRate) / avgDepositFxRate) * 100
        : 0;

    fxAttribution = {
      assetReturnDisplay,
      fxReturnDisplay,
      avgDepositFxRate,
      currentFxRate,
      fxChangePct,
    };
  }

  return {
    displayCurrency,
    accountCurrency,
    fxMode,
    effectiveSpotFx,
    totalValueDisplay,
    holdingsValueDisplay,
    cashBalanceDisplay,
    netDepositsDisplay,
    costBasisDisplay,
    unrealizedPnlDisplay,
    unrealizedPnlPct,
    realizedPnlDisplay,
    dividendsDisplay,
    interestNetDisplay,
    feesDisplay,
    totalPnlDisplay,
    totalPnlPct,
    fxAttribution,
    portfolioTimeline,
    assets,
  };
}
