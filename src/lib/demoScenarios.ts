import type {
  CashOperation,
  ClosedPosition,
  CurrencyCode,
  DailyPricePoint,
  FxRateData,
  MarketPriceSeries,
  OpenInstrumentSummary,
  OpenPositionLot,
  ParsedXtbReport,
  TradeExecution,
} from '../types/portfolio';
import { mapXtbTickerToYahoo } from './tickerMapping';
import { formatDateKey } from './xtbParser';

export type DemoScenarioId = 'etf-usd' | 'stocks-pln' | 'global-eur';

export const DEFAULT_DEMO_SCENARIO_ID: DemoScenarioId = 'etf-usd';
export const DEMO_QUERY_PARAM = 'demo';

export interface DemoScenarioMeta {
  id: DemoScenarioId;
  label: string;
  currency: CurrencyCode;
  description: string;
}

export interface DemoBundle {
  meta: DemoScenarioMeta;
  report: ParsedXtbReport;
  marketPrices: Record<string, MarketPriceSeries>;
  fxData: FxRateData | null;
}

export const DEMO_SCENARIOS: readonly DemoScenarioMeta[] = [
  {
    id: 'etf-usd',
    label: 'ETF DCA (USD)',
    currency: 'USD',
    description: 'CNDX, CSPX, AAPL • regularny DCA, dywidendy i kursy NBP',
  },
  {
    id: 'stocks-pln',
    label: 'Akcje GPW (PLN)',
    currency: 'PLN',
    description: 'XTB, PKO, CDR + zamknięty DNP • dywidendy i realizacja zysku',
  },
  {
    id: 'global-eur',
    label: 'Globalny ETF (EUR)',
    currency: 'EUR',
    description: 'VWCE + EUNA • 18 mies. pasywnego DCA i przelicznik EUR/PLN',
  },
] as const;

function isDemoScenarioId(value: string): value is DemoScenarioId {
  return DEMO_SCENARIOS.some((s) => s.id === value);
}

export function isDemoHash(hash: string): boolean {
  const normalized = hash.trim().toLowerCase();
  return (
    normalized === '#demo' ||
    normalized.startsWith('#demo=') ||
    normalized.startsWith('#demo/')
  );
}

/**
 * Parses ?demo, ?demo=<id>, #demo, #demo=<id>, or #demo/<id> from location.
 * Returns null if no demo parameter is present.
 */
export function getDemoScenarioFromLocation(
  search: string,
  hash: string
): DemoScenarioId | null {
  const params = new URLSearchParams(search);
  if (params.has(DEMO_QUERY_PARAM)) {
    const raw = (params.get(DEMO_QUERY_PARAM) || '').trim().toLowerCase();
    return isDemoScenarioId(raw) ? raw : DEFAULT_DEMO_SCENARIO_ID;
  }

  if (isDemoHash(hash)) {
    const normalized = hash.trim().toLowerCase();
    const raw = normalized.length > 6 ? normalized.slice(6).trim() : '';
    return isDemoScenarioId(raw) ? raw : DEFAULT_DEMO_SCENARIO_ID;
  }

  return null;
}

function roundTo(n: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

function parseUtcDate(dateKey: string, time = '15:00:00'): Date {
  return new Date(`${dateKey}T${time}Z`);
}

function listBusinessDates(
  startKey: string,
  endKey: string,
  forceDates: ReadonlyMap<string, number>
): string[] {
  const out: string[] = [];
  const [sy, sm, sd] = startKey.split('-').map(Number);
  const cursor = new Date(Date.UTC(sy, sm - 1, sd));
  let guard = 0;
  while (guard < 4_000) {
    const key = formatDateKey(cursor);
    if (key > endKey) break;
    const dow = cursor.getUTCDay();
    if ((dow !== 0 && dow !== 6) || forceDates.has(key)) {
      out.push(key);
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    guard++;
  }
  return out;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic PRNG (Mulberry32) */
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function nextGaussian(rng: () => number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * Generates deterministic daily business-day series pinned exactly to every anchor point
 * using a log-space Brownian bridge so charts look organic while matching every trade & report price.
 */
function buildPinnedDailySeries(params: {
  seedKey: string;
  anchors: Array<[string, number]>;
  dailyVol: number;
  decimals: number;
}): DailyPricePoint[] {
  const { seedKey, anchors, dailyVol, decimals } = params;
  const dedup = new Map<string, number>();
  for (const [d, v] of anchors) {
    dedup.set(d, v);
  }
  const sortedAnchors = Array.from(dedup.entries()).sort((a, b) =>
    a[0].localeCompare(b[0])
  );
  if (sortedAnchors.length === 0) return [];

  const startDate = sortedAnchors[0][0];
  const endDate = sortedAnchors[sortedAnchors.length - 1][0];
  const allDates = listBusinessDates(startDate, endDate, dedup);
  const dateIndex = new Map(allDates.map((d, idx) => [d, idx]));

  const closes = new Array<number>(allDates.length);
  const rng = createRng(hashSeed(seedKey));

  for (let seg = 0; seg < sortedAnchors.length - 1; seg++) {
    const [d0, p0] = sortedAnchors[seg];
    const [d1, p1] = sortedAnchors[seg + 1];
    const i0 = dateIndex.get(d0)!;
    const i1 = dateIndex.get(d1)!;
    const steps = i1 - i0;

    closes[i0] = p0;
    closes[i1] = p1;

    if (steps <= 1) continue;

    const log0 = Math.log(Math.max(1e-6, p0));
    const log1 = Math.log(Math.max(1e-6, p1));

    // Random walk in log space
    const walk = new Array<number>(steps + 1);
    walk[0] = 0;
    for (let k = 1; k <= steps; k++) {
      walk[k] = walk[k - 1] + nextGaussian(rng) * dailyVol;
    }
    const endWalk = walk[steps];

    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      const bridgeNoise = walk[k] - t * endWalk;
      const logVal = log0 + (log1 - log0) * t + bridgeNoise;
      closes[i0 + k] = roundTo(Math.exp(logVal), decimals);
    }
  }

  if (sortedAnchors.length === 1) {
    closes[0] = sortedAnchors[0][1];
  }

  return allDates.map((date, idx) => {
    const close = closes[idx];
    const open = roundTo(idx > 0 ? closes[idx - 1] : close, decimals);
    const spread = Math.max(close * dailyVol * 0.65, Math.abs(close - open) * 0.35);
    const high = roundTo(Math.max(close, open) + spread * (0.25 + rng() * 0.45), decimals);
    const low = roundTo(
      Math.max(0.01, Math.min(close, open) - spread * (0.25 + rng() * 0.45)),
      decimals
    );
    return { date, open, high, low, close };
  });
}

interface ScenarioAssetSpec {
  ticker: string;
  instrument: string;
  category: 'ETF' | 'Akcje';
  reportPrice: number;
  dailyVol: number;
  /** Extra intermediate price anchors (date, price) for realistic peaks/corrections */
  priceAnchors: Array<[string, number]>;
}

interface ScenarioTradeSpec {
  date: string;
  time?: string;
  ticker: string;
  side: 'BUY' | 'SELL';
  volume: number;
  price: number;
}

interface ScenarioCashSpec {
  date: string;
  time?: string;
  kind: 'deposit' | 'withdrawal' | 'dividend' | 'interest' | 'tax';
  rawType: string;
  amount: number;
  ticker?: string;
  comment: string;
  transferExchangeRate?: number;
}

interface ScenarioSpec {
  meta: DemoScenarioMeta;
  fileName: string;
  dateFrom: string;
  reportDate: string;
  assets: ScenarioAssetSpec[];
  trades: ScenarioTradeSpec[];
  cashEvents: ScenarioCashSpec[];
  fxAnchors?: Array<[string, number]>;
}

function buildScenarioBundle(spec: ScenarioSpec): DemoBundle {
  const { meta, fileName, dateFrom, reportDate, assets, trades, cashEvents, fxAnchors } = spec;
  const assetByTicker = new Map(assets.map((a) => [a.ticker, a]));

  const tickers = assets.map((a) => a.ticker);
  const instrumentNames: Record<string, string> = {};
  const instrumentCategories: Record<string, string> = {};
  const reportPrices: Record<string, number> = {};

  for (const a of assets) {
    instrumentNames[a.ticker] = a.instrument;
    instrumentCategories[a.ticker] = a.category;
    reportPrices[a.ticker] = a.reportPrice;
  }

  // Chronological trade & cash assembly
  const sortedTrades = [...trades].sort((a, b) =>
    `${a.date}T${a.time || '14:30:00'}`.localeCompare(`${b.date}T${b.time || '14:30:00'}`)
  );

  interface InternalLot {
    positionId: string;
    remainingVolume: number;
    openPrice: number;
    openTime: Date;
    openDateKey: string;
  }

  const openQueueByTicker = new Map<string, InternalLot[]>();
  const closedPositions: ClosedPosition[] = [];
  const tradeExecutions: TradeExecution[] = [];
  const rawCashOps: CashOperation[] = [];

  let nextPosId = 1001;
  let nextCashId = 1;

  for (const ev of cashEvents) {
    const t = parseUtcDate(ev.date, ev.time || '09:00:00');
    const asset = ev.ticker ? assetByTicker.get(ev.ticker) : undefined;
    rawCashOps.push({
      id: `demo-c-${nextCashId++}`,
      rawType: ev.rawType,
      kind: ev.kind,
      instrument: asset?.instrument || '',
      ticker: ev.ticker || '',
      category: asset?.category || '',
      time: t,
      dateKey: ev.date,
      amount: roundTo(ev.amount, 2),
      comment: ev.comment,
      product: asset?.category || '',
      positionId: '',
      transferExchangeRate: ev.transferExchangeRate,
    });
  }

  for (let i = 0; i < sortedTrades.length; i++) {
    const tr = sortedTrades[i];
    const asset = assetByTicker.get(tr.ticker);
    if (!asset) continue;

    const timeStr = tr.time || '14:30:00';
    const time = parseUtcDate(tr.date, timeStr);
    const grossValue = roundTo(tr.volume * tr.price, 2);
    const signedCash = tr.side === 'BUY' ? -grossValue : grossValue;

    let positionId = '';
    if (tr.side === 'BUY') {
      positionId = `D${nextPosId++}`;
      const queue = openQueueByTicker.get(tr.ticker) || [];
      queue.push({
        positionId,
        remainingVolume: tr.volume,
        openPrice: tr.price,
        openTime: time,
        openDateKey: tr.date,
      });
      openQueueByTicker.set(tr.ticker, queue);
    } else {
      // Close oldest BUY lots (FIFO)
      const queue = openQueueByTicker.get(tr.ticker) || [];
      let toClose = tr.volume;
      while (toClose > 1e-8 && queue.length > 0) {
        const lot = queue[0];
        const consumed = Math.min(lot.remainingVolume, toClose);
        const purchaseValue = roundTo(consumed * lot.openPrice, 2);
        const saleValue = roundTo(consumed * tr.price, 2);
        const profitLoss = roundTo(saleValue - purchaseValue, 2);
        if (!positionId) positionId = lot.positionId;

        closedPositions.push({
          positionId: lot.positionId,
          instrument: asset.instrument,
          ticker: tr.ticker,
          category: asset.category,
          type: 'BUY',
          volume: roundTo(consumed, 6),
          openPrice: lot.openPrice,
          openTime: lot.openTime,
          closePrice: tr.price,
          closeTime: time,
          profitLoss,
          grossProfit: profitLoss,
          purchaseValue,
          saleValue,
          commission: 0,
          swap: 0,
          rollover: 0,
          comment: `CLOSE BUY ${tr.ticker} ${roundTo(consumed, 6)} @ ${tr.price.toFixed(2)}`,
        });

        lot.remainingVolume = roundTo(lot.remainingVolume - consumed, 6);
        toClose = roundTo(toClose - consumed, 6);
        if (lot.remainingVolume <= 1e-8) {
          queue.shift();
        }
      }
      if (!positionId) positionId = `D${nextPosId++}`;
    }

    const comment =
      tr.side === 'BUY'
        ? `OPEN BUY ${tr.ticker} ${tr.volume} @ ${tr.price.toFixed(2)}`
        : `CLOSE BUY ${tr.ticker} ${tr.volume} @ ${tr.price.toFixed(2)}`;

    tradeExecutions.push({
      id: `demo-t-${i + 1}`,
      positionId,
      side: tr.side,
      ticker: tr.ticker,
      instrument: asset.instrument,
      category: asset.category,
      time,
      dateKey: tr.date,
      volume: tr.volume,
      price: tr.price,
      amount: signedCash,
      value: grossValue,
      comment,
    });

    rawCashOps.push({
      id: `demo-c-${nextCashId++}`,
      rawType: tr.side === 'BUY' ? 'Stock purchase' : 'Stock sale',
      kind: tr.side === 'BUY' ? 'buy' : 'sell',
      instrument: asset.instrument,
      ticker: tr.ticker,
      category: asset.category,
      time,
      dateKey: tr.date,
      amount: signedCash,
      comment,
      product: asset.category,
      positionId,
      parsedVolume: tr.volume,
      parsedPrice: tr.price,
    });
  }

  rawCashOps.sort((a, b) => a.time.getTime() - b.time.getTime());

  // Build openLots & openSummaries from remaining open FIFO lots
  const openLots: OpenPositionLot[] = [];
  const openSummaries: OpenInstrumentSummary[] = [];

  for (const asset of assets) {
    const lots = openQueueByTicker.get(asset.ticker) || [];
    if (lots.length === 0) continue;

    let sumVol = 0;
    let sumCost = 0;
    let sumValue = 0;
    let sumProfit = 0;

    for (const lot of lots) {
      const value = roundTo(lot.remainingVolume * asset.reportPrice, 2);
      const cost = roundTo(lot.remainingVolume * lot.openPrice, 2);
      const netProfit = roundTo(value - cost, 2);
      const netProfitPct = cost > 0 ? roundTo((netProfit / cost) * 100, 2) : 0;

      openLots.push({
        positionId: lot.positionId,
        product: asset.category,
        ticker: asset.ticker,
        instrument: asset.instrument,
        category: asset.category,
        type: 'BUY',
        volume: roundTo(lot.remainingVolume, 6),
        value,
        currentPrice: asset.reportPrice,
        openPrice: lot.openPrice,
        openTime: lot.openTime,
        dateKey: lot.openDateKey,
        netProfitPct,
        netProfit,
        grossProfit: netProfit,
        commission: 0,
        swap: 0,
        rollover: 0,
      });

      sumVol += lot.remainingVolume;
      sumCost += cost;
      sumValue += value;
      sumProfit += netProfit;
    }

    openSummaries.push({
      ticker: asset.ticker,
      instrument: asset.instrument,
      category: asset.category,
      volume: roundTo(sumVol, 6),
      value: roundTo(sumValue, 2),
      currentPrice: asset.reportPrice,
      avgOpenPrice: sumVol > 0 ? roundTo(sumCost / sumVol, 4) : 0,
      netProfitPct: sumCost > 0 ? roundTo((sumProfit / sumCost) * 100, 2) : 0,
      netProfit: roundTo(sumProfit, 2),
      grossProfit: roundTo(sumProfit, 2),
    });
  }

  openLots.sort((a, b) => a.openTime.getTime() - b.openTime.getTime());
  closedPositions.sort((a, b) => a.closeTime.getTime() - b.closeTime.getTime());

  const reportedOpenValue = roundTo(openLots.reduce((acc, l) => acc + l.value, 0), 2);
  const reportedOpenProfit = roundTo(openLots.reduce((acc, l) => acc + l.netProfit, 0), 2);

  const report: ParsedXtbReport = {
    fileName,
    accountNumber: '',
    accountCurrency: meta.currency,
    dateFrom: parseUtcDate(dateFrom, '00:00:00'),
    dateTo: parseUtcDate(reportDate, '16:00:00'),
    reportGeneratedAt: parseUtcDate(reportDate, '16:00:00'),
    reportedOpenValue,
    reportedOpenProfit,
    cashOperations: rawCashOps,
    trades: tradeExecutions,
    openSummaries,
    openLots,
    closedPositions,
    tickers,
    instrumentNames,
    instrumentCategories,
    reportPrices,
  };

  // Build embedded daily market price series for every asset
  const marketPrices: Record<string, MarketPriceSeries> = {};
  for (const asset of assets) {
    const anchors: Array<[string, number]> = [...asset.priceAnchors];
    for (const tr of sortedTrades) {
      if (tr.ticker === asset.ticker) {
        anchors.push([tr.date, tr.price]);
      }
    }
    anchors.push([reportDate, asset.reportPrice]);

    const points = buildPinnedDailySeries({
      seedKey: `${meta.id}:${asset.ticker}`,
      anchors,
      dailyVol: asset.dailyVol,
      decimals: 2,
    });

    const yahooSym = mapXtbTickerToYahoo(asset.ticker);
    marketPrices[asset.ticker] = {
      xtbTicker: asset.ticker,
      yahooSymbol: `Demo (${yahooSym})`,
      currency: meta.currency,
      source: 'yahoo',
      points,
    };
  }

  // Build embedded NBP daily FX rates for foreign currency scenarios
  let fxData: FxRateData | null = null;
  if (meta.currency !== 'PLN' && fxAnchors && fxAnchors.length >= 2) {
    const fxSeries = buildPinnedDailySeries({
      seedKey: `${meta.id}:FX:${meta.currency}PLN`,
      anchors: fxAnchors,
      dailyVol: 0.0038,
      decimals: 4,
    });
    const dailyRates: Record<string, number> = {};
    for (const pt of fxSeries) {
      dailyRates[pt.date] = pt.close;
    }
    const lastFx = fxSeries[fxSeries.length - 1];
    fxData = {
      baseCurrency: meta.currency,
      quoteCurrency: 'PLN',
      spotRate: lastFx.close,
      spotDate: lastFx.date,
      dailyRates,
      source: 'nbp',
    };
  }

  return { meta, report, marketPrices, fxData };
}

// ============================================================================
// Scenario 1: Multi-asset ETF DCA + Apple satellite in USD (showcases FX/NBP,
// multi-asset allocation, DCA highs & dips, partial sell, dividends & interest)
// ============================================================================
const SCENARIO_ETF_USD: ScenarioSpec = {
  meta: DEMO_SCENARIOS[0],
  fileName: 'Demo — Portfel ETF DCA (USD)',
  dateFrom: '2025-01-01',
  reportDate: '2026-03-27',
  assets: [
    {
      ticker: 'CNDX.UK',
      instrument: 'iShares NASDAQ 100 UCITS ETF',
      category: 'ETF',
      reportPrice: 1384.0,
      dailyVol: 0.011,
      priceAnchors: [
        ['2025-01-08', 1175.0],
        ['2025-02-19', 1242.0],
        ['2025-04-08', 1058.0],
        ['2025-06-18', 1218.0],
        ['2025-08-20', 1295.0],
        ['2025-10-15', 1358.0],
        ['2025-11-26', 1426.0],
        ['2026-01-21', 1412.0],
        ['2026-02-25', 1345.0],
        ['2026-03-27', 1384.0],
      ],
    },
    {
      ticker: 'CSPX.UK',
      instrument: 'iShares Core S&P 500 UCITS ETF',
      category: 'ETF',
      reportPrice: 678.5,
      dailyVol: 0.0085,
      priceAnchors: [
        ['2025-01-08', 598.0],
        ['2025-02-19', 626.0],
        ['2025-04-08', 548.0],
        ['2025-06-18', 612.0],
        ['2025-09-10', 648.0],
        ['2025-11-26', 694.0],
        ['2026-02-11', 662.0],
        ['2026-03-27', 678.5],
      ],
    },
    {
      ticker: 'AAPL.US',
      instrument: 'Apple Inc.',
      category: 'Akcje',
      reportPrice: 244.0,
      dailyVol: 0.0135,
      priceAnchors: [
        ['2025-01-15', 228.0],
        ['2025-04-08', 196.0],
        ['2025-07-16', 221.0],
        ['2025-10-29', 256.0],
        ['2025-12-10', 262.0],
        ['2026-02-18', 236.0],
        ['2026-03-27', 244.0],
      ],
    },
  ],
  cashEvents: [
    {
      date: '2025-01-08',
      time: '08:30:00',
      kind: 'deposit',
      rawType: 'Transfer',
      amount: 4500.0,
      comment: 'Przelew wewnętrzny PLN → USD (kurs: 0.2425)',
      transferExchangeRate: 0.2425,
    },
    {
      date: '2025-03-05',
      time: '08:30:00',
      kind: 'deposit',
      rawType: 'Deposit',
      amount: 2500.0,
      comment: 'Wpłata na rachunek USD',
    },
    {
      date: '2025-04-08',
      time: '08:30:00',
      kind: 'deposit',
      rawType: 'Deposit',
      amount: 1000.0,
      comment: 'Wpłata na rachunek USD (dokupienie korekty)',
    },
    {
      date: '2025-05-07',
      time: '08:30:00',
      kind: 'deposit',
      rawType: 'Transfer',
      amount: 2500.0,
      comment: 'Przelew wewnętrzny PLN → USD (kurs: 0.2645)',
      transferExchangeRate: 0.2645,
    },
    {
      date: '2025-05-15',
      time: '12:00:00',
      kind: 'dividend',
      rawType: 'DIVIDENT',
      amount: 2.5,
      ticker: 'AAPL.US',
      comment: 'AAPL.US USD 0.2500/ SHR',
    },
    {
      date: '2025-05-15',
      time: '12:00:05',
      kind: 'tax',
      rawType: 'Withholding tax',
      amount: -0.38,
      ticker: 'AAPL.US',
      comment: 'AAPL.US WHT 15%',
    },
    {
      date: '2025-07-09',
      time: '08:30:00',
      kind: 'deposit',
      rawType: 'Deposit',
      amount: 3000.0,
      comment: 'Wpłata na rachunek USD',
    },
    {
      date: '2025-08-14',
      time: '12:00:00',
      kind: 'dividend',
      rawType: 'DIVIDENT',
      amount: 4.68,
      ticker: 'AAPL.US',
      comment: 'AAPL.US USD 0.2600/ SHR',
    },
    {
      date: '2025-08-14',
      time: '12:00:05',
      kind: 'tax',
      rawType: 'Withholding tax',
      amount: -0.7,
      ticker: 'AAPL.US',
      comment: 'AAPL.US WHT 15%',
    },
    {
      date: '2025-09-10',
      time: '08:30:00',
      kind: 'deposit',
      rawType: 'Deposit',
      amount: 2500.0,
      comment: 'Wpłata na rachunek USD',
    },
    {
      date: '2025-11-12',
      time: '08:30:00',
      kind: 'deposit',
      rawType: 'Transfer',
      amount: 2500.0,
      comment: 'Przelew wewnętrzny PLN → USD (kurs: 0.2545)',
      transferExchangeRate: 0.2545,
    },
    {
      date: '2025-11-14',
      time: '12:00:00',
      kind: 'dividend',
      rawType: 'DIVIDENT',
      amount: 4.68,
      ticker: 'AAPL.US',
      comment: 'AAPL.US USD 0.2600/ SHR',
    },
    {
      date: '2025-11-14',
      time: '12:00:05',
      kind: 'tax',
      rawType: 'Withholding tax',
      amount: -0.7,
      ticker: 'AAPL.US',
      comment: 'AAPL.US WHT 15%',
    },
    {
      date: '2025-12-31',
      time: '20:00:00',
      kind: 'interest',
      rawType: 'Free-funds Interest',
      amount: 24.8,
      comment: 'Odsetki od wolnych środków',
    },
    {
      date: '2025-12-31',
      time: '20:00:05',
      kind: 'tax',
      rawType: 'Free-funds Interest Tax',
      amount: -4.71,
      comment: 'Podatek Belki od odsetek (19%)',
    },
    {
      date: '2026-01-14',
      time: '08:30:00',
      kind: 'deposit',
      rawType: 'Deposit',
      amount: 2500.0,
      comment: 'Wpłata na rachunek USD',
    },
    {
      date: '2026-02-13',
      time: '12:00:00',
      kind: 'dividend',
      rawType: 'DIVIDENT',
      amount: 2.6,
      ticker: 'AAPL.US',
      comment: 'AAPL.US USD 0.2600/ SHR',
    },
    {
      date: '2026-02-13',
      time: '12:00:05',
      kind: 'tax',
      rawType: 'Withholding tax',
      amount: -0.39,
      ticker: 'AAPL.US',
      comment: 'AAPL.US WHT 15%',
    },
    {
      date: '2026-03-04',
      time: '08:30:00',
      kind: 'deposit',
      rawType: 'Deposit',
      amount: 1500.0,
      comment: 'Wpłata na rachunek USD',
    },
  ],
  trades: [
    // Jan 2025
    { date: '2025-01-08', time: '14:35:00', ticker: 'CNDX.UK', side: 'BUY', volume: 1.5, price: 1175.0 },
    { date: '2025-01-08', time: '14:40:00', ticker: 'CSPX.UK', side: 'BUY', volume: 2.5, price: 598.0 },
    { date: '2025-01-15', time: '15:10:00', ticker: 'AAPL.US', side: 'BUY', volume: 5.0, price: 228.0 },
    // Mar 2025
    { date: '2025-03-05', time: '14:45:00', ticker: 'CNDX.UK', side: 'BUY', volume: 1.0, price: 1192.0 },
    { date: '2025-03-05', time: '14:50:00', ticker: 'CSPX.UK', side: 'BUY', volume: 2.0, price: 604.0 },
    // Apr 2025 dip buy
    { date: '2025-04-08', time: '15:05:00', ticker: 'AAPL.US', side: 'BUY', volume: 5.0, price: 196.0 },
    // May 2025
    { date: '2025-05-07', time: '14:30:00', ticker: 'CNDX.UK', side: 'BUY', volume: 1.2, price: 1148.0 },
    { date: '2025-05-07', time: '14:35:00', ticker: 'CSPX.UK', side: 'BUY', volume: 1.5, price: 585.0 },
    // Jul 2025
    { date: '2025-07-09', time: '14:30:00', ticker: 'CNDX.UK', side: 'BUY', volume: 1.0, price: 1254.0 },
    { date: '2025-07-16', time: '15:20:00', ticker: 'AAPL.US', side: 'BUY', volume: 8.0, price: 221.0 },
    // Sep 2025
    { date: '2025-09-10', time: '14:40:00', ticker: 'CSPX.UK', side: 'BUY', volume: 3.5, price: 648.0 },
    // Nov 2025 (near local peak — shows a red DCA lot!)
    { date: '2025-11-12', time: '14:30:00', ticker: 'CNDX.UK', side: 'BUY', volume: 1.5, price: 1418.0 },
    // Dec 2025 partial profit-taking on AAPL
    { date: '2025-12-10', time: '15:40:00', ticker: 'AAPL.US', side: 'SELL', volume: 8.0, price: 262.0 },
    // Jan 2026
    { date: '2026-01-14', time: '14:35:00', ticker: 'CSPX.UK', side: 'BUY', volume: 3.0, price: 682.0 },
    { date: '2026-01-21', time: '14:40:00', ticker: 'CNDX.UK', side: 'BUY', volume: 1.0, price: 1412.0 },
    // Mar 2026
    { date: '2026-03-04', time: '14:50:00', ticker: 'CNDX.UK', side: 'BUY', volume: 1.0, price: 1352.0 },
  ],
  fxAnchors: [
    ['2025-01-02', 4.125],
    ['2025-02-19', 4.028],
    ['2025-04-08', 3.872],
    ['2025-05-07', 3.781],
    ['2025-07-09', 3.745],
    ['2025-09-10', 3.835],
    ['2025-11-12', 3.929],
    ['2026-01-14', 3.892],
    ['2026-03-27', 3.864],
  ],
};

// ============================================================================
// Scenario 2: Polish GPW stocks in PLN (clean native PLN view, dividends,
// partial & full closed positions)
// ============================================================================
const SCENARIO_STOCKS_PLN: ScenarioSpec = {
  meta: DEMO_SCENARIOS[1],
  fileName: 'Demo — Akcje GPW (PLN)',
  dateFrom: '2025-01-01',
  reportDate: '2026-03-27',
  assets: [
    {
      ticker: 'XTB.PL',
      instrument: 'XTB S.A.',
      category: 'Akcje',
      reportPrice: 84.6,
      dailyVol: 0.015,
      priceAnchors: [
        ['2025-01-14', 69.2],
        ['2025-03-19', 76.5],
        ['2025-05-21', 81.4],
        ['2025-07-23', 74.8],
        ['2025-10-15', 79.2],
        ['2026-01-14', 86.9],
        ['2026-03-27', 84.6],
      ],
    },
    {
      ticker: 'PKO.PL',
      instrument: 'PKO Bank Polski S.A.',
      category: 'Akcje',
      reportPrice: 74.2,
      dailyVol: 0.012,
      priceAnchors: [
        ['2025-01-14', 60.4],
        ['2025-04-09', 67.8],
        ['2025-06-18', 71.2],
        ['2025-09-10', 65.5],
        ['2025-12-10', 70.8],
        ['2026-03-27', 74.2],
      ],
    },
    {
      ticker: 'CDR.PL',
      instrument: 'CD PROJEKT S.A.',
      category: 'Akcje',
      reportPrice: 232.0,
      dailyVol: 0.018,
      priceAnchors: [
        ['2025-02-12', 196.0],
        ['2025-05-14', 228.0],
        ['2025-08-13', 248.0],
        ['2025-11-19', 214.0],
        ['2026-02-11', 239.0],
        ['2026-03-27', 232.0],
      ],
    },
    {
      ticker: 'DNP.PL',
      instrument: 'Dino Polska S.A.',
      category: 'Akcje',
      reportPrice: 468.0,
      dailyVol: 0.014,
      priceAnchors: [
        ['2025-02-12', 418.0],
        ['2025-06-11', 462.0],
        ['2025-10-08', 494.0],
        ['2026-01-21', 456.0],
        ['2026-03-27', 468.0],
      ],
    },
  ],
  cashEvents: [
    {
      date: '2025-01-14',
      time: '08:15:00',
      kind: 'deposit',
      rawType: 'Deposit',
      amount: 16000.0,
      comment: 'Wpłata BLIK',
    },
    {
      date: '2025-04-09',
      time: '08:15:00',
      kind: 'deposit',
      rawType: 'Deposit',
      amount: 10000.0,
      comment: 'Przelew bankowy PLN',
    },
    {
      date: '2025-06-25',
      time: '11:00:00',
      kind: 'dividend',
      rawType: 'DIVIDENT',
      amount: 545.0,
      ticker: 'XTB.PL',
      comment: 'XTB.PL PLN 5.4500/ SHR',
    },
    {
      date: '2025-06-25',
      time: '11:00:05',
      kind: 'tax',
      rawType: 'Withholding tax',
      amount: -103.55,
      ticker: 'XTB.PL',
      comment: 'XTB.PL Podatek od dywidendy 19%',
    },
    {
      date: '2025-07-23',
      time: '08:15:00',
      kind: 'deposit',
      rawType: 'Deposit',
      amount: 8000.0,
      comment: 'Wpłata BLIK',
    },
    {
      date: '2025-08-22',
      time: '11:00:00',
      kind: 'dividend',
      rawType: 'DIVIDENT',
      amount: 697.0,
      ticker: 'PKO.PL',
      comment: 'PKO.PL PLN 4.1000/ SHR',
    },
    {
      date: '2025-08-22',
      time: '11:00:05',
      kind: 'tax',
      rawType: 'Withholding tax',
      amount: -132.43,
      ticker: 'PKO.PL',
      comment: 'PKO.PL Podatek od dywidendy 19%',
    },
    {
      date: '2025-11-19',
      time: '08:15:00',
      kind: 'deposit',
      rawType: 'Deposit',
      amount: 8000.0,
      comment: 'Przelew bankowy PLN',
    },
    {
      date: '2025-12-31',
      time: '20:00:00',
      kind: 'interest',
      rawType: 'Free-funds Interest',
      amount: 142.5,
      comment: 'Odsetki od wolnych środków PLN',
    },
    {
      date: '2025-12-31',
      time: '20:00:05',
      kind: 'tax',
      rawType: 'Free-funds Interest Tax',
      amount: -27.08,
      comment: 'Podatek Belki od odsetek (19%)',
    },
    {
      date: '2026-01-14',
      time: '08:15:00',
      kind: 'deposit',
      rawType: 'Deposit',
      amount: 6000.0,
      comment: 'Wpłata BLIK',
    },
  ],
  trades: [
    // Jan 2025
    { date: '2025-01-14', time: '10:15:00', ticker: 'XTB.PL', side: 'BUY', volume: 100, price: 69.2 },
    { date: '2025-01-14', time: '10:25:00', ticker: 'PKO.PL', side: 'BUY', volume: 120, price: 60.4 },
    // Feb 2025
    { date: '2025-02-12', time: '10:30:00', ticker: 'DNP.PL', side: 'BUY', volume: 4, price: 418.0 },
    // Apr 2025
    { date: '2025-04-09', time: '11:00:00', ticker: 'CDR.PL', side: 'BUY', volume: 25, price: 212.0 },
    { date: '2025-04-09', time: '11:10:00', ticker: 'DNP.PL', side: 'BUY', volume: 8, price: 438.0 },
    // Jul 2025
    { date: '2025-07-23', time: '10:40:00', ticker: 'XTB.PL', side: 'BUY', volume: 80, price: 74.8 },
    { date: '2025-07-23', time: '10:45:00', ticker: 'PKO.PL', side: 'BUY', volume: 50, price: 69.5 },
    // Aug 2025 partial sell CDR
    { date: '2025-08-13', time: '13:15:00', ticker: 'CDR.PL', side: 'SELL', volume: 10, price: 248.0 },
    // Oct 2025 full exit DNP (closed position)
    { date: '2025-10-08', time: '12:00:00', ticker: 'DNP.PL', side: 'SELL', volume: 12, price: 494.0 },
    // Nov 2025
    { date: '2025-11-19', time: '10:20:00', ticker: 'CDR.PL', side: 'BUY', volume: 30, price: 214.0 },
    { date: '2025-11-19', time: '10:25:00', ticker: 'PKO.PL', side: 'BUY', volume: 90, price: 68.4 },
    // Jan 2026 (slightly above current price on XTB -> shows a red lot!)
    { date: '2026-01-14', time: '10:15:00', ticker: 'XTB.PL', side: 'BUY', volume: 65, price: 86.9 },
    { date: '2026-02-11', time: '11:20:00', ticker: 'CDR.PL', side: 'BUY', volume: 15, price: 239.0 },
  ],
};

// ============================================================================
// Scenario 3: Passive global 80/20 ETF retirement portfolio in EUR (18m DCA + EUR/PLN NBP)
// ============================================================================
const SCENARIO_GLOBAL_EUR: ScenarioSpec = {
  meta: DEMO_SCENARIOS[2],
  fileName: 'Demo — Globalny ETF (EUR)',
  dateFrom: '2024-10-01',
  reportDate: '2026-03-27',
  assets: [
    {
      ticker: 'VWCE.DE',
      instrument: 'Vanguard FTSE All-World UCITS ETF',
      category: 'ETF',
      reportPrice: 141.8,
      dailyVol: 0.0085,
      priceAnchors: [
        ['2024-10-09', 124.2],
        ['2024-12-11', 132.4],
        ['2025-02-12', 136.8],
        ['2025-04-09', 118.6],
        ['2025-07-09', 131.5],
        ['2025-10-08', 137.4],
        ['2025-12-10', 143.9],
        ['2026-02-11', 138.7],
        ['2026-03-27', 141.8],
      ],
    },
    {
      ticker: 'EUNA.DE',
      instrument: 'iShares Core Global Aggregate Bond UCITS ETF',
      category: 'ETF',
      reportPrice: 4.98,
      dailyVol: 0.003,
      priceAnchors: [
        ['2024-10-09', 4.79],
        ['2025-01-08', 4.74],
        ['2025-04-09', 4.82],
        ['2025-07-09', 4.86],
        ['2025-10-08', 4.91],
        ['2026-01-14', 4.95],
        ['2026-03-27', 4.98],
      ],
    },
  ],
  cashEvents: [
    { date: '2024-10-09', kind: 'deposit', rawType: 'Transfer', amount: 1500.0, comment: 'Przelew PLN → EUR (kurs: 0.2320)', transferExchangeRate: 0.232 },
    { date: '2024-11-13', kind: 'deposit', rawType: 'Deposit', amount: 1000.0, comment: 'Wpłata SEPA EUR' },
    { date: '2024-12-11', kind: 'deposit', rawType: 'Deposit', amount: 1000.0, comment: 'Wpłata SEPA EUR' },
    { date: '2025-01-08', kind: 'deposit', rawType: 'Deposit', amount: 1000.0, comment: 'Wpłata SEPA EUR' },
    { date: '2025-02-12', kind: 'deposit', rawType: 'Deposit', amount: 1000.0, comment: 'Wpłata SEPA EUR' },
    { date: '2025-03-12', kind: 'deposit', rawType: 'Deposit', amount: 1000.0, comment: 'Wpłata SEPA EUR' },
    { date: '2025-04-09', kind: 'deposit', rawType: 'Deposit', amount: 1500.0, comment: 'Wpłata SEPA EUR (dokupienie korekty)' },
    { date: '2025-06-11', kind: 'deposit', rawType: 'Deposit', amount: 1000.0, comment: 'Wpłata SEPA EUR' },
    { date: '2025-08-13', kind: 'deposit', rawType: 'Deposit', amount: 1000.0, comment: 'Wpłata SEPA EUR' },
    { date: '2025-10-08', kind: 'deposit', rawType: 'Deposit', amount: 1000.0, comment: 'Wpłata SEPA EUR' },
    { date: '2025-12-10', kind: 'deposit', rawType: 'Deposit', amount: 1200.0, comment: 'Wpłata SEPA EUR' },
    { date: '2025-12-31', time: '20:00:00', kind: 'interest', rawType: 'Free-funds Interest', amount: 14.4, comment: 'Odsetki od wolnych środków EUR' },
    { date: '2025-12-31', time: '20:00:05', kind: 'tax', rawType: 'Free-funds Interest Tax', amount: -2.74, comment: 'Podatek Belki od odsetek (19%)' },
    { date: '2026-01-14', kind: 'deposit', rawType: 'Deposit', amount: 1000.0, comment: 'Wpłata SEPA EUR' },
    { date: '2026-03-11', kind: 'deposit', rawType: 'Deposit', amount: 1000.0, comment: 'Wpłata SEPA EUR' },
  ],
  trades: [
    { date: '2024-10-09', time: '10:30:00', ticker: 'VWCE.DE', side: 'BUY', volume: 9.0, price: 124.2 },
    { date: '2024-10-09', time: '10:35:00', ticker: 'EUNA.DE', side: 'BUY', volume: 70.0, price: 4.79 },
    { date: '2024-11-13', time: '10:30:00', ticker: 'VWCE.DE', side: 'BUY', volume: 6.5, price: 129.6 },
    { date: '2024-12-11', time: '10:30:00', ticker: 'VWCE.DE', side: 'BUY', volume: 6.0, price: 132.4 },
    { date: '2024-12-11', time: '10:35:00', ticker: 'EUNA.DE', side: 'BUY', volume: 45.0, price: 4.76 },
    { date: '2025-01-08', time: '10:30:00', ticker: 'VWCE.DE', side: 'BUY', volume: 6.0, price: 133.5 },
    { date: '2025-02-12', time: '10:30:00', ticker: 'VWCE.DE', side: 'BUY', volume: 6.0, price: 136.8 },
    { date: '2025-03-12', time: '10:30:00', ticker: 'VWCE.DE', side: 'BUY', volume: 6.5, price: 129.2 },
    { date: '2025-03-12', time: '10:35:00', ticker: 'EUNA.DE', side: 'BUY', volume: 60.0, price: 4.78 },
    { date: '2025-04-09', time: '10:30:00', ticker: 'VWCE.DE', side: 'BUY', volume: 12.0, price: 118.6 },
    { date: '2025-06-11', time: '10:30:00', ticker: 'VWCE.DE', side: 'BUY', volume: 6.5, price: 128.4 },
    { date: '2025-08-13', time: '10:30:00', ticker: 'VWCE.DE', side: 'BUY', volume: 6.0, price: 134.8 },
    { date: '2025-08-13', time: '10:35:00', ticker: 'EUNA.DE', side: 'BUY', volume: 65.0, price: 4.88 },
    { date: '2025-10-08', time: '10:30:00', ticker: 'VWCE.DE', side: 'BUY', volume: 6.5, price: 137.4 },
    { date: '2025-12-10', time: '10:30:00', ticker: 'VWCE.DE', side: 'BUY', volume: 6.5, price: 143.9 },
    { date: '2025-12-10', time: '10:35:00', ticker: 'EUNA.DE', side: 'BUY', volume: 70.0, price: 4.93 },
    { date: '2026-01-14', time: '10:30:00', ticker: 'VWCE.DE', side: 'BUY', volume: 6.0, price: 142.2 },
    { date: '2026-03-11', time: '10:30:00', ticker: 'VWCE.DE', side: 'BUY', volume: 5.5, price: 139.8 },
    { date: '2026-03-11', time: '10:35:00', ticker: 'EUNA.DE', side: 'BUY', volume: 90.0, price: 4.97 },
  ],
  fxAnchors: [
    ['2024-10-01', 4.302],
    ['2024-12-11', 4.268],
    ['2025-02-12', 4.185],
    ['2025-04-09', 4.274],
    ['2025-07-09', 4.248],
    ['2025-10-08', 4.261],
    ['2026-01-14', 4.219],
    ['2026-03-27', 4.238],
  ],
};

const SCENARIO_SPECS: Record<DemoScenarioId, ScenarioSpec> = {
  'etf-usd': SCENARIO_ETF_USD,
  'stocks-pln': SCENARIO_STOCKS_PLN,
  'global-eur': SCENARIO_GLOBAL_EUR,
};

const bundleCache = new Map<DemoScenarioId, DemoBundle>();

export function getDemoBundle(scenarioId: DemoScenarioId = DEFAULT_DEMO_SCENARIO_ID): DemoBundle {
  const existing = bundleCache.get(scenarioId);
  if (existing) return existing;
  const built = buildScenarioBundle(SCENARIO_SPECS[scenarioId]);
  bundleCache.set(scenarioId, built);
  return built;
}
