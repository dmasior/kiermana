import type {
  CashOperation,
  CashOperationKind,
  ClosedPosition,
  CurrencyCode,
  FxMode,
  OpenInstrumentSummary,
  OpenPositionLot,
  ParsedXtbReport,
  TradeExecution,
} from '../types/portfolio';
import { formatDateKey } from './xtbParser';
import { OG_QUERY_PARAM } from '../../shared/ogSummary';

export const SHARE_HASH_PREFIX = '#r1.';
export const SHARE_NORMALIZED_TARGET = 10_000;
/** Soft warning threshold for messaging apps (Slack, Teams, SMS, etc.) */
export const SHARE_URL_WARN_LENGTH = 8_000;
/** Hard safety limit on decompressed payload bytes to protect against zip bombs */
const MAX_DECOMPRESSED_BYTES = 2 * 1024 * 1024; // 2 MiB
/** Hard safety limit on incoming encoded hash length */
const MAX_ENCODED_CHARS = 512_000;

const CASH_KINDS: readonly CashOperationKind[] = [
  'buy',
  'sell',
  'deposit',
  'withdrawal',
  'dividend',
  'interest',
  'tax',
  'fee',
  'other',
];

const FX_MODES: readonly FxMode[] = ['historical', 'spot', 'manual'];

const FLAG_ANONYMIZED = 1;
const FLAG_NORMALIZED = 2;

export interface ShareOptions {
  /** Removes account number, filename, original IDs and cash operation comments */
  anonymizeAccount: boolean;
  /** Scales all monetary amounts & volumes so portfolio size = 10 000 (keeps prices & % returns real) */
  hideAmounts: boolean;
  /** Preserves normalized flag when re-sharing an already normalized report */
  alreadyNormalized?: boolean;
}

export interface ShareViewState {
  displayCurrency: CurrencyCode;
  fxMode: FxMode;
  manualFxRate: string;
  selectedTicker: string;
  customYahooSymbols: Record<string, string>;
}

export interface ShareMetadata {
  anonymized: boolean;
  normalized: boolean;
}

export interface DecodedShareLink {
  report: ParsedXtbReport;
  viewState: ShareViewState;
  meta: ShareMetadata;
}

// Compact JSON structure serialized into deflate-raw -> base64url
interface CompactSharePayloadV1 {
  /** Deduplicated string table */
  s: string[];
  /**
   * Meta tuple:
   * [fileNameIdx, accountNumberIdx, accountCurrencyIdx, dateFromSec|null, dateToSec|null,
   *  reportGeneratedAtSec, reportedOpenValue, reportedOpenProfit, flags]
   */
  m: [number, number, number, number | null, number | null, number, number, number, number];
  /** Tickers: [tickerIdx, instrumentIdx, categoryIdx, reportPrice] */
  t: [number, number, number, number][];
  /**
   * Cash operations:
   * [idStrOrEmpty, rawTypeIdx, kindCode, tickerIdxOrNeg1, timeSec, amount, commentIdxOrNeg1, parsedVol?, parsedPrice?, fxRate?]
   */
  c: (number | string | null)[][];
  /**
   * Trades:
   * [idStrOrEmpty, posIdStrOrEmpty, sideBit(0=BUY,1=SELL), tickerIdx, timeSec, volume, price, amount, value, commentIdxOrNeg1?]
   */
  tr: (number | string)[][];
  /**
   * Open lots:
   * [posId, tickerIdx, typeBit(0=BUY,1=SELL), volume, value, currentPrice, openPrice, openTimeSec,
   *  netProfitPct, netProfit, grossProfit, commission?, swap?, rollover?]
   */
  ol: (number | string)[][];
  /**
   * Closed positions:
   * [posId, tickerIdx, typeBit(0=BUY,1=SELL), volume, openPrice, openTimeSec, closePrice, closeTimeSec,
   *  profitLoss, grossProfit, purchaseValue, saleValue, commission?, swap?, rollover?, commentIdxOrNeg1?]
   */
  cp: (number | string)[][];
  /**
   * View state:
   * [displayCurrencyIdx, fxModeCode, manualFxRateStr, selectedTickerIdxOrNeg1, customYahooPairs?]
   */
  vs: [number, number, string, number, [number, number][]?];
}

function roundClean(n: number, decimals = 6): number {
  if (!Number.isFinite(n) || n === 0) return 0;
  const factor = 10 ** decimals;
  const r = Math.round(n * factor) / factor;
  return Object.is(r, -0) ? 0 : r;
}

function toUnixSec(date: Date): number {
  return Math.round(date.getTime() / 1000);
}

function fromUnixSec(sec: number): Date {
  return new Date(sec * 1000);
}

function computeNormalizationFactor(report: ParsedXtbReport): number {
  // Prefer reported open value + cash balance, fall back to open lots sum or net deposits
  const cashSum = report.cashOperations.reduce((acc, op) => acc + op.amount, 0);
  const openLotsVal = report.openLots.reduce((acc, l) => acc + l.value, 0);
  const holdingsBase = report.reportedOpenValue > 0 ? report.reportedOpenValue : openLotsVal;
  const totalApprox = holdingsBase + cashSum;
  if (totalApprox > 0) {
    return SHARE_NORMALIZED_TARGET / totalApprox;
  }

  const netDeposits = report.cashOperations.reduce(
    (acc, op) =>
      op.kind === 'deposit' || op.kind === 'withdrawal' ? acc + op.amount : acc,
    0
  );
  if (netDeposits > 0) {
    return SHARE_NORMALIZED_TARGET / netDeposits;
  }

  const totalTradeVal = report.trades.reduce((acc, t) => acc + Math.abs(t.value), 0);
  if (totalTradeVal > 0) {
    return SHARE_NORMALIZED_TARGET / totalTradeVal;
  }

  return 1;
}

/**
 * Applies anonymization and/or portfolio normalization to produce a share-safe copy of the report.
 * Does not mutate the original report.
 */
export function prepareReportForShare(
  report: ParsedXtbReport,
  options: ShareOptions
): ParsedXtbReport {
  const anon = options.anonymizeAccount;
  const scale = options.hideAmounts ? computeNormalizationFactor(report) : 1;

  const scaleVal = (v: number, decimals = 4) =>
    scale === 1 ? v : roundClean(v * scale, decimals);
  const scaleVol = (v: number) => (scale === 1 ? v : roundClean(v * scale, 6));

  // Build deterministic anonymized positionId mapping so trades/lots/closed stay consistent
  const posIdMap = new Map<string, string>();
  let nextPosNum = 1;
  const mapPosId = (raw: string): string => {
    if (!anon) return raw;
    if (!raw) return '';
    let mapped = posIdMap.get(raw);
    if (!mapped) {
      mapped = `#${nextPosNum++}`;
      posIdMap.set(raw, mapped);
    }
    return mapped;
  };

  const cashOperations: CashOperation[] = report.cashOperations.map((op, idx) => ({
    ...op,
    id: anon ? `${idx + 1}` : op.id,
    positionId: mapPosId(op.positionId),
    product: anon ? '' : op.product,
    comment: anon ? '' : op.comment,
    amount: scaleVal(op.amount, 4),
    parsedVolume: op.parsedVolume !== undefined ? scaleVol(op.parsedVolume) : undefined,
    // Keep parsedPrice & transferExchangeRate intact so real market prices/FX still match
  }));

  const trades: TradeExecution[] = report.trades.map((tr, idx) => ({
    ...tr,
    id: anon ? `t${idx + 1}` : tr.id,
    positionId: mapPosId(tr.positionId),
    comment: anon ? '' : tr.comment,
    volume: scaleVol(tr.volume),
    amount: scaleVal(tr.amount, 4),
    value: scaleVal(tr.value, 4),
    // Keep price unchanged so Yahoo Finance daily chart aligns with trade markers
  }));

  const openLots: OpenPositionLot[] = report.openLots.map((lot, idx) => ({
    ...lot,
    positionId: anon ? (lot.positionId ? mapPosId(lot.positionId) : `#${idx + 1}`) : lot.positionId,
    product: anon ? '' : lot.product,
    volume: scaleVol(lot.volume),
    value: scaleVal(lot.value, 4),
    netProfit: scaleVal(lot.netProfit, 4),
    grossProfit: scaleVal(lot.grossProfit, 4),
    commission: scaleVal(lot.commission, 4),
    swap: scaleVal(lot.swap, 4),
    rollover: scaleVal(lot.rollover, 4),
    // Keep currentPrice, openPrice, netProfitPct unchanged
  }));

  const openSummaries: OpenInstrumentSummary[] = report.openSummaries.map((s) => ({
    ...s,
    volume: scaleVol(s.volume),
    value: scaleVal(s.value, 4),
    netProfit: scaleVal(s.netProfit, 4),
    grossProfit: scaleVal(s.grossProfit, 4),
  }));

  const closedPositions: ClosedPosition[] = report.closedPositions.map((cp, idx) => ({
    ...cp,
    positionId: anon ? (cp.positionId ? mapPosId(cp.positionId) : `#${idx + 1}`) : cp.positionId,
    comment: anon ? '' : cp.comment,
    volume: scaleVol(cp.volume),
    profitLoss: scaleVal(cp.profitLoss, 4),
    grossProfit: scaleVal(cp.grossProfit, 4),
    purchaseValue: scaleVal(cp.purchaseValue, 4),
    saleValue: scaleVal(cp.saleValue, 4),
    commission: scaleVal(cp.commission, 4),
    swap: scaleVal(cp.swap, 4),
    rollover: scaleVal(cp.rollover, 4),
    // Keep openPrice, closePrice unchanged
  }));

  return {
    ...report,
    fileName: anon ? 'Udostępniony raport' : report.fileName,
    accountNumber: anon ? '' : report.accountNumber,
    reportedOpenValue: scaleVal(report.reportedOpenValue, 4),
    reportedOpenProfit: scaleVal(report.reportedOpenProfit, 4),
    cashOperations,
    trades,
    openLots,
    openSummaries,
    closedPositions,
    tickers: [...report.tickers],
    instrumentNames: { ...report.instrumentNames },
    instrumentCategories: { ...report.instrumentCategories },
    reportPrices: { ...report.reportPrices },
  };
}

function packToCompactPayload(
  report: ParsedXtbReport,
  viewState: ShareViewState,
  options: ShareOptions
): CompactSharePayloadV1 {
  const strings: string[] = [];
  const strIndex = new Map<string, number>();
  const intern = (val: string): number => {
    let idx = strIndex.get(val);
    if (idx === undefined) {
      idx = strings.length;
      strings.push(val);
      strIndex.set(val, idx);
    }
    return idx;
  };

  const tickerIndexMap = new Map<string, number>();
  const tickersTuple: [number, number, number, number][] = report.tickers.map((ticker, idx) => {
    tickerIndexMap.set(ticker, idx);
    return [
      intern(ticker),
      intern(report.instrumentNames[ticker] || ticker),
      intern(report.instrumentCategories[ticker] || 'ETF'),
      roundClean(report.reportPrices[ticker] ?? 0, 6),
    ];
  });

  const getTickerIdx = (ticker: string): number => {
    if (!ticker) return -1;
    const existing = tickerIndexMap.get(ticker);
    if (existing !== undefined) return existing;
    const nextIdx = tickersTuple.length;
    tickerIndexMap.set(ticker, nextIdx);
    tickersTuple.push([
      intern(ticker),
      intern(report.instrumentNames[ticker] || ticker),
      intern(report.instrumentCategories[ticker] || 'ETF'),
      roundClean(report.reportPrices[ticker] ?? 0, 6),
    ]);
    return nextIdx;
  };

  const flags =
    (options.anonymizeAccount ? FLAG_ANONYMIZED : 0) |
    (options.hideAmounts || options.alreadyNormalized ? FLAG_NORMALIZED : 0);

  const meta: CompactSharePayloadV1['m'] = [
    intern(report.fileName),
    intern(report.accountNumber),
    intern(report.accountCurrency),
    report.dateFrom ? toUnixSec(report.dateFrom) : null,
    report.dateTo ? toUnixSec(report.dateTo) : null,
    toUnixSec(report.reportGeneratedAt),
    roundClean(report.reportedOpenValue, 4),
    roundClean(report.reportedOpenProfit, 4),
    flags,
  ];

  const cashTuples = report.cashOperations.map((op) => {
    const kindCode = Math.max(0, CASH_KINDS.indexOf(op.kind));
    const row: (number | string | null)[] = [
      options.anonymizeAccount ? '' : op.id,
      intern(op.rawType),
      kindCode,
      getTickerIdx(op.ticker),
      toUnixSec(op.time),
      roundClean(op.amount, 4),
      op.comment ? intern(op.comment) : -1,
    ];
    if (
      op.parsedVolume !== undefined ||
      op.parsedPrice !== undefined ||
      op.transferExchangeRate !== undefined
    ) {
      row.push(op.parsedVolume !== undefined ? roundClean(op.parsedVolume, 6) : null);
      if (op.parsedPrice !== undefined || op.transferExchangeRate !== undefined) {
        row.push(op.parsedPrice !== undefined ? roundClean(op.parsedPrice, 6) : null);
        if (op.transferExchangeRate !== undefined) {
          row.push(roundClean(op.transferExchangeRate, 6));
        }
      }
    }
    return row;
  });

  const tradeTuples = report.trades.map((tr) => {
    const row: (number | string)[] = [
      options.anonymizeAccount ? '' : tr.id,
      tr.positionId,
      tr.side === 'SELL' ? 1 : 0,
      getTickerIdx(tr.ticker),
      toUnixSec(tr.time),
      roundClean(tr.volume, 6),
      roundClean(tr.price, 6),
      roundClean(tr.amount, 4),
      roundClean(tr.value, 4),
    ];
    if (tr.comment) {
      row.push(intern(tr.comment));
    }
    return row;
  });

  const openLotTuples = report.openLots.map((lot) => {
    const row: (number | string)[] = [
      lot.positionId,
      getTickerIdx(lot.ticker),
      lot.type === 'SELL' ? 1 : 0,
      roundClean(lot.volume, 6),
      roundClean(lot.value, 4),
      roundClean(lot.currentPrice, 6),
      roundClean(lot.openPrice, 6),
      toUnixSec(lot.openTime),
      roundClean(lot.netProfitPct, 4),
      roundClean(lot.netProfit, 4),
      roundClean(lot.grossProfit, 4),
    ];
    const comm = roundClean(lot.commission, 4);
    const swap = roundClean(lot.swap, 4);
    const roll = roundClean(lot.rollover, 4);
    if (comm !== 0 || swap !== 0 || roll !== 0) {
      row.push(comm);
      if (swap !== 0 || roll !== 0) {
        row.push(swap);
        if (roll !== 0) row.push(roll);
      }
    }
    return row;
  });

  const closedTuples = report.closedPositions.map((cp) => {
    const row: (number | string)[] = [
      cp.positionId,
      getTickerIdx(cp.ticker),
      cp.type === 'SELL' ? 1 : 0,
      roundClean(cp.volume, 6),
      roundClean(cp.openPrice, 6),
      toUnixSec(cp.openTime),
      roundClean(cp.closePrice, 6),
      toUnixSec(cp.closeTime),
      roundClean(cp.profitLoss, 4),
      roundClean(cp.grossProfit, 4),
      roundClean(cp.purchaseValue, 4),
      roundClean(cp.saleValue, 4),
    ];
    const comm = roundClean(cp.commission, 4);
    const swap = roundClean(cp.swap, 4);
    const roll = roundClean(cp.rollover, 4);
    const cmtIdx = cp.comment ? intern(cp.comment) : -1;
    if (comm !== 0 || swap !== 0 || roll !== 0 || cmtIdx !== -1) {
      row.push(comm);
      if (swap !== 0 || roll !== 0 || cmtIdx !== -1) {
        row.push(swap);
        if (roll !== 0 || cmtIdx !== -1) {
          row.push(roll);
          if (cmtIdx !== -1) row.push(cmtIdx);
        }
      }
    }
    return row;
  });

  const customYahooPairs: [number, number][] = [];
  for (const [ticker, sym] of Object.entries(viewState.customYahooSymbols)) {
    const trimmed = sym.trim();
    if (!trimmed) continue;
    const tIdx = tickerIndexMap.get(ticker);
    if (tIdx !== undefined) {
      customYahooPairs.push([tIdx, intern(trimmed)]);
    }
  }

  const fxModeCode = Math.max(0, FX_MODES.indexOf(viewState.fxMode));
  const selectedTickerIdx = viewState.selectedTicker
    ? (tickerIndexMap.get(viewState.selectedTicker) ?? -1)
    : -1;

  const vs: CompactSharePayloadV1['vs'] = [
    intern(viewState.displayCurrency || report.accountCurrency),
    fxModeCode,
    viewState.manualFxRate || '',
    selectedTickerIdx,
  ];
  if (customYahooPairs.length > 0) {
    vs.push(customYahooPairs);
  }

  return {
    s: strings,
    m: meta,
    t: tickersTuple,
    c: cashTuples,
    tr: tradeTuples,
    ol: openLotTuples,
    cp: closedTuples,
    vs,
  };
}

function asFiniteNumber(val: unknown, fallback = 0): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function asString(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

function unpackCompactPayload(raw: unknown): DecodedShareLink {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Uszkodzony format danych w linku.');
  }
  const obj = raw as Partial<CompactSharePayloadV1>;
  if (
    !Array.isArray(obj.s) ||
    !Array.isArray(obj.m) ||
    !Array.isArray(obj.t) ||
    !Array.isArray(obj.c) ||
    !Array.isArray(obj.tr) ||
    !Array.isArray(obj.ol) ||
    !Array.isArray(obj.cp) ||
    !Array.isArray(obj.vs)
  ) {
    throw new Error('Link nie zawiera prawidłowej struktury raportu.');
  }

  const strings = obj.s.map((item) => (typeof item === 'string' ? item : ''));
  const strAt = (idx: unknown): string => {
    if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= strings.length) {
      return '';
    }
    return strings[idx];
  };

  if (obj.m.length < 9) {
    throw new Error('Brak metadanych raportu w linku.');
  }
  const [
    fileNameIdx,
    accountNumberIdx,
    accountCurrencyIdx,
    dateFromSec,
    dateToSec,
    reportGenSec,
    reportedOpenValue,
    reportedOpenProfit,
    flagsRaw,
  ] = obj.m;

  const accountCurrency = strAt(accountCurrencyIdx) || 'USD';
  const flags = asFiniteNumber(flagsRaw, 0);
  const anonymized = Boolean(flags & FLAG_ANONYMIZED);
  const normalized = Boolean(flags & FLAG_NORMALIZED);

  const tickers: string[] = [];
  const instrumentNames: Record<string, string> = {};
  const instrumentCategories: Record<string, string> = {};
  const reportPrices: Record<string, number> = {};

  for (const tuple of obj.t) {
    if (!Array.isArray(tuple) || tuple.length < 4) continue;
    const ticker = strAt(tuple[0]);
    if (!ticker) continue;
    tickers.push(ticker);
    instrumentNames[ticker] = strAt(tuple[1]) || ticker;
    instrumentCategories[ticker] = strAt(tuple[2]) || 'ETF';
    const price = asFiniteNumber(tuple[3], 0);
    if (price > 0) {
      reportPrices[ticker] = price;
    }
  }

  const tickerAt = (idx: unknown): string => {
    if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= tickers.length) {
      return '';
    }
    return tickers[idx];
  };

  const cashOperations: CashOperation[] = [];
  for (let i = 0; i < obj.c.length; i++) {
    const row = obj.c[i];
    if (!Array.isArray(row) || row.length < 6) continue;
    const idRaw = asString(row[0]);
    const rawType = strAt(row[1]);
    const kindIdx = asFiniteNumber(row[2], CASH_KINDS.length - 1);
    const kind = CASH_KINDS[kindIdx] ?? 'other';
    const ticker = tickerAt(row[3]);
    const time = fromUnixSec(asFiniteNumber(row[4], 0));
    const amount = asFiniteNumber(row[5], 0);
    const comment = row.length > 6 ? strAt(row[6]) : '';
    const parsedVolume =
      row.length > 7 && typeof row[7] === 'number' && Number.isFinite(row[7])
        ? row[7]
        : undefined;
    const parsedPrice =
      row.length > 8 && typeof row[8] === 'number' && Number.isFinite(row[8])
        ? row[8]
        : undefined;
    const transferExchangeRate =
      row.length > 9 && typeof row[9] === 'number' && Number.isFinite(row[9])
        ? row[9]
        : undefined;

    cashOperations.push({
      id: idRaw || `${i + 1}`,
      rawType,
      kind,
      instrument: ticker ? instrumentNames[ticker] || ticker : '',
      ticker,
      category: ticker ? instrumentCategories[ticker] || '' : '',
      time,
      dateKey: formatDateKey(time),
      amount,
      comment,
      product: '',
      positionId: '',
      parsedVolume,
      parsedPrice,
      transferExchangeRate,
    });
  }

  const trades: TradeExecution[] = [];
  for (let i = 0; i < obj.tr.length; i++) {
    const row = obj.tr[i];
    if (!Array.isArray(row) || row.length < 9) continue;
    const idRaw = asString(row[0]);
    const positionId = asString(row[1]);
    const side: 'BUY' | 'SELL' = row[2] === 1 ? 'SELL' : 'BUY';
    const ticker = tickerAt(row[3]);
    if (!ticker) continue;
    const time = fromUnixSec(asFiniteNumber(row[4], 0));
    const volume = asFiniteNumber(row[5], 0);
    const price = asFiniteNumber(row[6], 0);
    const amount = asFiniteNumber(row[7], 0);
    const value = asFiniteNumber(row[8], 0);
    const comment = row.length > 9 ? strAt(row[9]) : '';

    trades.push({
      id: idRaw || `t${i + 1}`,
      positionId,
      side,
      ticker,
      instrument: instrumentNames[ticker] || ticker,
      category: instrumentCategories[ticker] || 'ETF',
      time,
      dateKey: formatDateKey(time),
      volume,
      price,
      amount,
      value,
      comment,
    });
  }

  const openLots: OpenPositionLot[] = [];
  for (let i = 0; i < obj.ol.length; i++) {
    const row = obj.ol[i];
    if (!Array.isArray(row) || row.length < 11) continue;
    const positionId = asString(row[0]) || `#${i + 1}`;
    const ticker = tickerAt(row[1]);
    if (!ticker) continue;
    const type: 'BUY' | 'SELL' = row[2] === 1 ? 'SELL' : 'BUY';
    const volume = asFiniteNumber(row[3], 0);
    const value = asFiniteNumber(row[4], 0);
    const currentPrice = asFiniteNumber(row[5], 0);
    const openPrice = asFiniteNumber(row[6], 0);
    const openTime = fromUnixSec(asFiniteNumber(row[7], 0));
    const netProfitPct = asFiniteNumber(row[8], 0);
    const netProfit = asFiniteNumber(row[9], 0);
    const grossProfit = asFiniteNumber(row[10], 0);
    const commission = row.length > 11 ? asFiniteNumber(row[11], 0) : 0;
    const swap = row.length > 12 ? asFiniteNumber(row[12], 0) : 0;
    const rollover = row.length > 13 ? asFiniteNumber(row[13], 0) : 0;

    openLots.push({
      positionId,
      product: '',
      ticker,
      instrument: instrumentNames[ticker] || ticker,
      category: instrumentCategories[ticker] || 'ETF',
      type,
      volume,
      value,
      currentPrice,
      openPrice,
      openTime,
      dateKey: formatDateKey(openTime),
      netProfitPct,
      netProfit,
      grossProfit,
      commission,
      swap,
      rollover,
    });
  }

  // Reconstruct openSummaries cleanly from openLots
  const summaryMap = new Map<string, OpenInstrumentSummary>();
  for (const lot of openLots) {
    const existing = summaryMap.get(lot.ticker);
    if (!existing) {
      summaryMap.set(lot.ticker, {
        ticker: lot.ticker,
        instrument: lot.instrument,
        category: lot.category,
        volume: lot.volume,
        value: lot.value,
        currentPrice: lot.currentPrice,
        avgOpenPrice: lot.openPrice,
        netProfitPct: lot.netProfitPct,
        netProfit: lot.netProfit,
        grossProfit: lot.grossProfit,
      });
    } else {
      const prevCost = existing.volume * existing.avgOpenPrice;
      const nextVol = existing.volume + lot.volume;
      existing.volume = nextVol;
      existing.value += lot.value;
      existing.netProfit += lot.netProfit;
      existing.grossProfit += lot.grossProfit;
      existing.avgOpenPrice =
        nextVol > 0 ? (prevCost + lot.volume * lot.openPrice) / nextVol : existing.avgOpenPrice;
      const totalCost = nextVol * existing.avgOpenPrice;
      existing.netProfitPct = totalCost > 0 ? (existing.netProfit / totalCost) * 100 : 0;
    }
  }
  const openSummaries = Array.from(summaryMap.values());

  const closedPositions: ClosedPosition[] = [];
  for (let i = 0; i < obj.cp.length; i++) {
    const row = obj.cp[i];
    if (!Array.isArray(row) || row.length < 12) continue;
    const positionId = asString(row[0]) || `#${i + 1}`;
    const ticker = tickerAt(row[1]);
    if (!ticker) continue;
    const type: 'BUY' | 'SELL' = row[2] === 1 ? 'SELL' : 'BUY';
    const volume = asFiniteNumber(row[3], 0);
    const openPrice = asFiniteNumber(row[4], 0);
    const openTime = fromUnixSec(asFiniteNumber(row[5], 0));
    const closePrice = asFiniteNumber(row[6], 0);
    const closeTime = fromUnixSec(asFiniteNumber(row[7], 0));
    const profitLoss = asFiniteNumber(row[8], 0);
    const grossProfit = asFiniteNumber(row[9], 0);
    const purchaseValue = asFiniteNumber(row[10], 0);
    const saleValue = asFiniteNumber(row[11], 0);
    const commission = row.length > 12 ? asFiniteNumber(row[12], 0) : 0;
    const swap = row.length > 13 ? asFiniteNumber(row[13], 0) : 0;
    const rollover = row.length > 14 ? asFiniteNumber(row[14], 0) : 0;
    const comment = row.length > 15 ? strAt(row[15]) : '';

    closedPositions.push({
      positionId,
      instrument: instrumentNames[ticker] || ticker,
      ticker,
      category: instrumentCategories[ticker] || 'ETF',
      type,
      volume,
      openPrice,
      openTime,
      closePrice,
      closeTime,
      profitLoss,
      grossProfit,
      purchaseValue,
      saleValue,
      commission,
      swap,
      rollover,
      comment,
    });
  }

  if (
    cashOperations.length === 0 &&
    trades.length === 0 &&
    openLots.length === 0 &&
    closedPositions.length === 0
  ) {
    throw new Error('Udostępniony link nie zawiera żadnych operacji ani pozycji.');
  }

  const [dispCurIdx, fxModeCode, manualFxRaw, selectedTickerIdx, customYahooRaw] = obj.vs;
  const displayCurrency = strAt(dispCurIdx) || accountCurrency;
  const fxMode = FX_MODES[asFiniteNumber(fxModeCode, 0)] ?? 'historical';
  const manualFxRate = typeof manualFxRaw === 'string' && manualFxRaw ? manualFxRaw : '4.0000';
  const selectedTicker = tickerAt(selectedTickerIdx) || tickers[0] || '';
  const customYahooSymbols: Record<string, string> = {};
  if (Array.isArray(customYahooRaw)) {
    for (const pair of customYahooRaw) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const t = tickerAt(pair[0]);
      const sym = strAt(pair[1]);
      if (t && sym) customYahooSymbols[t] = sym;
    }
  }

  const report: ParsedXtbReport = {
    fileName: strAt(fileNameIdx) || 'Udostępniony raport',
    accountNumber: strAt(accountNumberIdx),
    accountCurrency,
    dateFrom: typeof dateFromSec === 'number' ? fromUnixSec(dateFromSec) : null,
    dateTo: typeof dateToSec === 'number' ? fromUnixSec(dateToSec) : null,
    reportGeneratedAt: fromUnixSec(asFiniteNumber(reportGenSec, Math.floor(Date.now() / 1000))),
    reportedOpenValue: asFiniteNumber(reportedOpenValue, 0),
    reportedOpenProfit: asFiniteNumber(reportedOpenProfit, 0),
    cashOperations,
    trades,
    openSummaries,
    openLots,
    closedPositions,
    tickers,
    instrumentNames,
    instrumentCategories,
    reportPrices,
  };

  return {
    report,
    viewState: {
      displayCurrency,
      fxMode,
      manualFxRate,
      selectedTicker,
      customYahooSymbols,
    },
    meta: {
      anonymized,
      normalized,
    },
  };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(str: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(str)) {
    throw new Error('Link zawiera nieprawidłowe znaki.');
  }
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function compressDeflateRaw(input: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') {
    throw new Error('Twoja przeglądarka nie obsługuje natywnej kompresji (CompressionStream).');
  }
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  const writePromise = writer
    .write(input as unknown as BufferSource)
    .then(() => writer.close());

  const reader = cs.readable.getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    totalLength += value.byteLength;
  }
  await writePromise;

  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function decompressDeflateRaw(input: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Twoja przeglądarka nie obsługuje natywnej dekompresji (DecompressionStream).');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const writePromise = writer
    .write(input as unknown as BufferSource)
    .then(() => writer.close())
    .catch(() => {
      // Reader will observe stream error
    });

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalLength += value.byteLength;
    if (totalLength > MAX_DECOMPRESSED_BYTES) {
      await reader.cancel();
      throw new Error('Link przekracza bezpieczny limit rozmiaru danych.');
    }
    chunks.push(value);
  }
  await writePromise;

  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function isShareHash(hash: string): boolean {
  return hash.startsWith(SHARE_HASH_PREFIX);
}

/**
 * Encodes a report + view state into a URL fragment (`#r1.<base64url>`).
 */
export async function encodeReportToShareHash(params: {
  report: ParsedXtbReport;
  viewState: ShareViewState;
  options: ShareOptions;
}): Promise<string> {
  const prepared = prepareReportForShare(params.report, params.options);
  const compact = packToCompactPayload(prepared, params.viewState, params.options);
  const jsonBytes = new TextEncoder().encode(JSON.stringify(compact));
  const compressed = await compressDeflateRaw(jsonBytes);
  return `${SHARE_HASH_PREFIX}${bytesToBase64Url(compressed)}`;
}

/**
 * Builds a complete shareable URL using the given base URL (defaults to current origin + pathname).
 * Optionally attaches a percentage-only `?og=<token>` query parameter before `#r1...`
 * so social media crawlers can render a dynamic preview card without seeing the full report.
 */
export async function buildShareUrl(params: {
  report: ParsedXtbReport;
  viewState: ShareViewState;
  options: ShareOptions;
  baseUrl?: string;
  ogToken?: string;
}): Promise<{ url: string; hash: string; length: number }> {
  const hash = await encodeReportToShareHash(params);
  const base = params.baseUrl ?? `${window.location.origin}/`;
  const cleanBase = base.split('#')[0].split('?')[0];
  const query = params.ogToken
    ? `?${OG_QUERY_PARAM}=${encodeURIComponent(params.ogToken)}`
    : '';
  const url = `${cleanBase}${query}${hash}`;
  return { url, hash, length: url.length };
}

/**
 * Decodes a `#r1.<base64url>` hash back into a `ParsedXtbReport`, view state, and share metadata.
 */
export async function decodeShareHash(hash: string): Promise<DecodedShareLink> {
  const trimmed = hash.trim();
  if (!trimmed.startsWith(SHARE_HASH_PREFIX)) {
    throw new Error('Nieobsługiwany format linku udostępniania.');
  }
  const encoded = trimmed.slice(SHARE_HASH_PREFIX.length);
  if (!encoded || encoded.length > MAX_ENCODED_CHARS) {
    throw new Error('Link jest pusty lub zbyt długi.');
  }

  let compressed: Uint8Array;
  try {
    compressed = base64UrlToBytes(encoded);
  } catch {
    throw new Error('Link jest uszkodzony lub ucięty — nie udało się go odczytać.');
  }

  let decompressed: Uint8Array;
  try {
    decompressed = await decompressDeflateRaw(compressed);
  } catch (err) {
    if (err instanceof Error && err.message.includes('limit')) {
      throw err;
    }
    throw new Error('Link jest uszkodzony lub ucięty — dekompresja danych nie powiodła się.');
  }

  let parsed: unknown;
  try {
    const text = new TextDecoder().decode(decompressed);
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Nie udało się odczytać zawartości udostępnionego raportu.');
  }

  return unpackCompactPayload(parsed);
}
