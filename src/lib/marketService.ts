import type {
  CurrencyCode,
  DailyPricePoint,
  FxRateData,
  MarketPriceSeries,
} from '../types/portfolio';
import { mapXtbTickerToYahoo } from './tickerMapping';

const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour client-side cache
const CACHE_PREFIX = 'xtb_viewer_v1:';

function readCache<T>(key: string): T | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { expiresAt: number; data: T };
    if (Date.now() > parsed.expiresAt) {
      localStorage.removeItem(CACHE_PREFIX + key);
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

function writeCache<T>(key: string, data: T): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      CACHE_PREFIX + key,
      JSON.stringify({ expiresAt: Date.now() + CACHE_TTL_MS, data })
    );
  } catch {
    // Ignore quota errors
  }
}

export function clearMarketCache(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore
  }
}

function formatDateYmd(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function clampDateToToday(dateStr: string): string {
  const today = formatDateYmd(new Date());
  return dateStr > today ? today : dateStr;
}

interface YahooChartResponse {
  chart?: {
    error?: { description?: string };
    result?: Array<{
      meta?: { currency?: string; symbol?: string };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
  };
}

function parseYahooChartJson(
  json: YahooChartResponse,
  xtbTicker: string,
  yahooSymbol: string
): MarketPriceSeries | null {
  const result = json.chart?.result?.[0];
  if (!result || !result.timestamp || result.timestamp.length === 0) {
    return null;
  }

  const metaCurrency = result.meta?.currency || '';
  const isPence = metaCurrency === 'GBp' || metaCurrency === 'GBX';
  const divisor = isPence ? 100 : 1;
  const quote = result.indicators?.quote?.[0] || {};
  const points: DailyPricePoint[] = [];
  const seenDates = new Set<string>();

  for (let i = 0; i < result.timestamp.length; i++) {
    const closeVal = quote.close?.[i];
    if (closeVal === null || closeVal === undefined || !Number.isFinite(closeVal)) {
      continue;
    }
    const dateStr = formatDateYmd(new Date(result.timestamp[i] * 1000));
    if (seenDates.has(dateStr)) continue;
    seenDates.add(dateStr);

    const openVal = quote.open?.[i];
    const highVal = quote.high?.[i];
    const lowVal = quote.low?.[i];
    const volVal = quote.volume?.[i];

    points.push({
      date: dateStr,
      open: typeof openVal === 'number' ? openVal / divisor : undefined,
      high: typeof highVal === 'number' ? highVal / divisor : undefined,
      low: typeof lowVal === 'number' ? lowVal / divisor : undefined,
      close: closeVal / divisor,
      volume: typeof volVal === 'number' ? volVal : undefined,
    });
  }

  if (points.length === 0) return null;
  points.sort((a, b) => a.date.localeCompare(b.date));

  return {
    xtbTicker,
    yahooSymbol,
    currency: isPence ? 'GBP' : metaCurrency,
    source: 'yahoo',
    points,
  };
}

/**
 * Parses historical daily prices from a Stooq.pl or Yahoo Finance CSV file
 * (100% offline, zero backend, works for any ETF/stock).
 */
export function parsePriceHistoryCsv(
  csvText: string,
  xtbTicker: string,
  sourceLabel = 'CSV'
): MarketPriceSeries {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    throw new Error('Plik CSV jest pusty lub nie zawiera danych historycznych.');
  }

  const delim = lines[0].includes(';') ? ';' : ',';
  const headers = lines[0].split(delim).map((h) => h.trim().toLowerCase());
  const dateIdx = headers.findIndex((h) => h === 'date' || h === 'data');
  const closeIdx = headers.findIndex(
    (h) => h === 'close' || h === 'zamkniecie' || h === 'adj close'
  );
  const openIdx = headers.findIndex((h) => h === 'open' || h === 'otwarcie');
  const highIdx = headers.findIndex((h) => h === 'high' || h === 'najwyzszy');
  const lowIdx = headers.findIndex((h) => h === 'low' || h === 'najnizszy');
  const volIdx = headers.findIndex((h) => h === 'volume' || h === 'wolumen');

  if (dateIdx < 0 || closeIdx < 0) {
    throw new Error(
      'Nie rozpoznano kolumn CSV. Oczekiwano nagłówków Date/Data oraz Close/Zamkniecie (format Stooq lub Yahoo Finance).'
    );
  }

  const points: DailyPricePoint[] = [];
  const seenDates = new Set<string>();

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(delim).map((c) => c.trim());
    const rawDate = cols[dateIdx];
    const close = Number((cols[closeIdx] || '').replace(',', '.'));
    if (!rawDate || !Number.isFinite(close) || close <= 0) continue;

    // Normalize YYYY-MM-DD or DD.MM.YYYY
    let date = rawDate;
    const pl = rawDate.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    if (pl) {
      date = `${pl[3]}-${pl[2]}-${pl[1]}`;
    } else if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      const parsed = new Date(rawDate);
      if (Number.isNaN(parsed.getTime())) continue;
      date = formatDateYmd(parsed);
    }

    if (seenDates.has(date)) continue;
    seenDates.add(date);

    const open = openIdx >= 0 ? Number((cols[openIdx] || '').replace(',', '.')) : NaN;
    const high = highIdx >= 0 ? Number((cols[highIdx] || '').replace(',', '.')) : NaN;
    const low = lowIdx >= 0 ? Number((cols[lowIdx] || '').replace(',', '.')) : NaN;
    const volume = volIdx >= 0 ? Number((cols[volIdx] || '').replace(',', '.')) : NaN;

    points.push({
      date,
      open: Number.isFinite(open) ? open : undefined,
      high: Number.isFinite(high) ? high : undefined,
      low: Number.isFinite(low) ? low : undefined,
      close,
      volume: Number.isFinite(volume) ? volume : undefined,
    });
  }

  points.sort((a, b) => a.date.localeCompare(b.date));
  if (points.length === 0) {
    throw new Error('Nie znaleziono poprawnych wierszy cen w pliku CSV.');
  }

  return {
    xtbTicker,
    yahooSymbol: sourceLabel,
    currency: '',
    source: 'yahoo',
    points,
  };
}

/**
 * Fetches daily historical market prices directly from the browser (zero backend).
 * Only the public ticker symbol and date range are requested — never any XLSX data.
 * Uses AllOrigins CORS-enabled JSON wrapper for Yahoo Finance v8 chart API and falls back cleanly to XLSX points.
 */
export async function fetchMarketHistory(params: {
  xtbTicker: string;
  fromDate: string;
  toDate: string;
  customYahooSymbol?: string;
  bypassCache?: boolean;
}): Promise<MarketPriceSeries> {
  const { xtbTicker, fromDate, toDate, customYahooSymbol, bypassCache } = params;
  const yahooSymbol =
    (customYahooSymbol || '').trim() || mapXtbTickerToYahoo(xtbTicker);
  const clampedTo = clampDateToToday(toDate);
  const clampedFrom = fromDate > clampedTo ? clampedTo : fromDate;

  const cacheKey = `yahoo:${yahooSymbol}:${clampedFrom}:${clampedTo}`;
  if (!bypassCache) {
    const cached = readCache<MarketPriceSeries>(cacheKey);
    if (cached && cached.points.length > 0) {
      return { ...cached, xtbTicker };
    }
  }

  const fromTs = Math.floor(
    (Date.parse(`${clampedFrom}T00:00:00Z`) - 7 * 86400_000) / 1000
  );
  const toTs = Math.floor(
    (Date.parse(`${clampedTo}T23:59:59Z`) + 2 * 86400_000) / 1000
  );

  const yahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    yahooSymbol
  )}?period1=${fromTs}&period2=${toTs}&interval=1d&includeAdjustedClose=true`;

  // AllOrigins /get endpoint reliably returns CORS headers and wraps target body in JSON `{ contents }`
  const relayUrl = `https://api.allorigins.win/get?url=${encodeURIComponent(yahooUrl)}`;

  try {
    const resp = await fetch(relayUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(9_000),
    });
    if (resp.ok) {
      const wrapper = (await resp.json()) as { contents?: string };
      if (wrapper.contents) {
        const json = JSON.parse(wrapper.contents) as YahooChartResponse;
        const parsed = parseYahooChartJson(json, xtbTicker, yahooSymbol);
        if (parsed) {
          writeCache(cacheKey, parsed);
          return parsed;
        }
        return {
          xtbTicker,
          yahooSymbol,
          currency: '',
          source: 'xlsx-fallback',
          points: [],
          error:
            json.chart?.error?.description ||
            'Brak notowań Yahoo Finance dla tego symbolu lub zakresu dat',
        };
      }
    }
    return {
      xtbTicker,
      yahooSymbol,
      currency: '',
      source: 'xlsx-fallback',
      points: [],
      error: `Relay HTTP ${resp.status}`,
    };
  } catch (err) {
    return {
      xtbTicker,
      yahooSymbol,
      currency: '',
      source: 'xlsx-fallback',
      points: [],
      error: err instanceof Error ? err.message : 'Brak połączenia z zewnętrznym źródłem notowań',
    };
  }
}

/**
 * Fetches official NBP Table A historical & latest exchange rates directly from api.nbp.pl
 * (NBP API supports CORS natively — zero backend required).
 */
export async function fetchNbpFxRates(params: {
  currency: CurrencyCode;
  fromDate: string;
  toDate: string;
  bypassCache?: boolean;
}): Promise<FxRateData> {
  const { currency, fromDate, toDate, bypassCache } = params;
  const cur = currency.trim().toUpperCase();

  if (cur === 'PLN') {
    return {
      baseCurrency: 'PLN',
      quoteCurrency: 'PLN',
      spotRate: 1,
      spotDate: formatDateYmd(new Date()),
      dailyRates: {},
      source: 'nbp',
    };
  }

  const clampedTo = clampDateToToday(toDate);
  const clampedFrom = fromDate > clampedTo ? clampedTo : fromDate;
  const cacheKey = `nbp:${cur}:${clampedFrom}:${clampedTo}`;

  if (!bypassCache) {
    const cached = readCache<FxRateData>(cacheKey);
    if (cached && cached.source === 'nbp' && cached.spotRate > 0) return cached;
  }

  const dailyRates: Record<string, number> = {};
  let spotRate = 0;
  let spotDate = '';

  try {
    // 1. Latest official NBP rate
    const spotResp = await fetch(
      `https://api.nbp.pl/api/exchangerates/rates/a/${encodeURIComponent(
        cur.toLowerCase()
      )}/last/1/?format=json`,
      { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8_000) }
    );
    if (spotResp.ok) {
      const spotJson = (await spotResp.json()) as {
        rates?: Array<{ effectiveDate: string; mid: number }>;
      };
      const latest = spotJson.rates?.[0];
      if (latest) {
        spotRate = latest.mid;
        spotDate = latest.effectiveDate;
        dailyRates[latest.effectiveDate] = latest.mid;
      }
    }

    // 2. Historical NBP daily rates in <= 350-day chunks (NBP API limit is 367 days per query)
    const startMs = Date.parse(`${clampedFrom}T00:00:00Z`) - 7 * 86400_000;
    const endMs = Date.parse(`${clampedTo}T00:00:00Z`);
    const chunkMs = 350 * 86400_000;

    let cursor = startMs;
    while (cursor <= endMs) {
      const chunkEnd = Math.min(cursor + chunkMs, endMs);
      const s = formatDateYmd(new Date(cursor));
      const e = formatDateYmd(new Date(chunkEnd));
      const url = `https://api.nbp.pl/api/exchangerates/rates/a/${encodeURIComponent(
        cur.toLowerCase()
      )}/${s}/${e}/?format=json`;

      try {
        const histResp = await fetch(url, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(8_000),
        });
        if (histResp.ok) {
          const histJson = (await histResp.json()) as {
            rates?: Array<{ effectiveDate: string; mid: number }>;
          };
          for (const r of histJson.rates || []) {
            dailyRates[r.effectiveDate] = r.mid;
          }
        }
      } catch {
        // Preserve already-fetched spot rate and other chunks if one window fails
      }
      cursor = chunkEnd + 86400_000;
    }

    const sortedDates = Object.keys(dailyRates).sort();
    if (!spotRate && sortedDates.length > 0) {
      spotDate = sortedDates[sortedDates.length - 1];
      spotRate = dailyRates[spotDate];
    }

    if (spotRate > 0) {
      const result: FxRateData = {
        baseCurrency: cur,
        quoteCurrency: 'PLN',
        spotRate,
        spotDate,
        dailyRates,
        source: 'nbp',
      };
      writeCache(cacheKey, result);
      return result;
    }

    return {
      baseCurrency: cur,
      quoteCurrency: 'PLN',
      spotRate: cur === 'USD' ? 4.0 : cur === 'EUR' ? 4.3 : 1,
      spotDate: '',
      dailyRates: {},
      source: 'fallback',
      error: 'Brak danych w API NBP dla wybranego zakresu',
    };
  } catch (err) {
    return {
      baseCurrency: cur,
      quoteCurrency: 'PLN',
      spotRate: cur === 'USD' ? 4.0 : cur === 'EUR' ? 4.3 : 1,
      spotDate: '',
      dailyRates: {},
      source: 'fallback',
      error: err instanceof Error ? err.message : 'Błąd połączenia z NBP API',
    };
  }
}
