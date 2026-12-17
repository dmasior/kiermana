/**
 * Compact, strictly percentage-only portfolio summary codec for social preview
 * cards (`?og=...` query parameter and `/og.png?d=...` dynamic image endpoint).
 *
 * PRIVACY GUARANTEE:
 * This payload NEVER encodes monetary amounts, asset quantities/volumes,
 * account numbers, filenames, comments, or individual trades.
 * It only contains percentage returns, date range, counts, a downsampled
 * percentage curve, and top ticker weights.
 */

export const OG_QUERY_PARAM = 'og';
export const OG_TOKEN_PREFIX = '1.';
const MAX_OG_TOKEN_CHARS = 1024;
const MAX_CURVE_POINTS = 36;
const MAX_HOLDINGS = 4;

export interface OgHoldingItem {
  ticker: string;
  sharePct: number;
  pnlPct: number | null;
}

export interface OgPortfolioSummary {
  totalReturnPct: number;
  unrealizedReturnPct: number | null;
  currency: string;
  startDate: string;
  endDate: string;
  tradeCount: number;
  activeAssetsCount: number;
  /** Downsampled cumulative return % points */
  curve: number[];
  /** Top holdings by portfolio weight (%), max 4 */
  holdings: OgHoldingItem[];
}

export interface OgSummarySourceInput {
  displayCurrency: string;
  totalPnlPct: number;
  unrealizedPnlPct: number;
  cashBalanceDisplay: number;
  tradeCount: number;
  timeline: readonly { date: string; totalPnlPct: number }[];
  assets: readonly {
    ticker: string;
    currentVolume: number;
    marketValueDisplay: number;
    unrealizedPnlPct: number;
  }[];
}

export interface DynamicOgMeta {
  title: string;
  description: string;
  imageUrl: string;
  imageAlt: string;
}

/**
 * Correct Polish pluralization helper (1 -> one, 2-4 / 22-24 / ... -> few, else -> many).
 */
export function pluralizePl(
  count: number,
  one: string,
  few: string,
  many: string
): string {
  const n = Math.abs(Math.trunc(count));
  if (n === 1) return one;
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) {
    return few;
  }
  return many;
}

function finiteOr(n: number, fallback = 0): number {
  return Number.isFinite(n) ? n : fallback;
}

function clamp(n: number, min: number, max: number): number {
  const safe = finiteOr(n, 0);
  return Math.max(min, Math.min(max, safe));
}

function round1(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const r = Math.round(n * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
}

function sanitizeCurrency(raw: unknown): string {
  if (typeof raw !== 'string') return 'PLN';
  const trimmed = raw.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(trimmed) ? trimmed : 'PLN';
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function sanitizeDateKey(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!m) return '';
  return isValidCalendarDate(Number(m[1]), Number(m[2]), Number(m[3])) ? trimmed : '';
}

function sanitizeTicker(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/[^A-Za-z0-9._-]/g, '').slice(0, 14);
}

/**
 * Downsamples a curve to at most `maxPoints` while strictly preserving the
 * first point, last point, global minimum, and global maximum.
 */
function downsampleCurveValues(values: readonly number[], maxPoints = MAX_CURVE_POINTS): number[] {
  const clean = values.filter((v) => Number.isFinite(v));
  if (clean.length <= maxPoints) {
    return clean.map(round1);
  }

  const lastIdx = clean.length - 1;
  let minIdx = 0;
  let maxIdx = 0;
  for (let i = 1; i < clean.length; i++) {
    if (clean[i] < clean[minIdx]) minIdx = i;
    if (clean[i] > clean[maxIdx]) maxIdx = i;
  }

  // Mandatory landmarks that must never be dropped
  const keep = new Set<number>([0, lastIdx, minIdx, maxIdx]);
  const remainingSlots = Math.max(0, maxPoints - keep.size);

  if (remainingSlots > 0) {
    const step = lastIdx / (remainingSlots + 1);
    for (let i = 1; i <= remainingSlots && keep.size < maxPoints; i++) {
      let candidate = Math.round(i * step);
      if (candidate <= 0) candidate = 1;
      if (candidate >= lastIdx) candidate = lastIdx - 1;
      // Nudge to nearest unused interior index if a landmark already took this slot
      if (keep.has(candidate)) {
        for (let delta = 1; delta < lastIdx; delta++) {
          if (candidate + delta < lastIdx && !keep.has(candidate + delta)) {
            candidate = candidate + delta;
            break;
          }
          if (candidate - delta > 0 && !keep.has(candidate - delta)) {
            candidate = candidate - delta;
            break;
          }
        }
      }
      if (candidate > 0 && candidate < lastIdx) {
        keep.add(candidate);
      }
    }
  }

  return Array.from(keep)
    .sort((a, b) => a - b)
    .map((idx) => round1(clean[idx]));
}

/**
 * Extracts a strictly percentage-only summary from computed portfolio analytics.
 */
export function buildOgPortfolioSummary(source: OgSummarySourceInput): OgPortfolioSummary {
  const openAssets = source.assets
    .filter(
      (a) =>
        Number.isFinite(a.currentVolume) &&
        a.currentVolume > 1e-8 &&
        Number.isFinite(a.marketValueDisplay) &&
        a.marketValueDisplay > 0
    )
    .sort((a, b) => b.marketValueDisplay - a.marketValueDisplay);

  const positiveCash = Math.max(0, finiteOr(source.cashBalanceDisplay, 0));
  const allocationTotal =
    openAssets.reduce((sum, a) => sum + a.marketValueDisplay, 0) + positiveCash;

  const holdings: OgHoldingItem[] = [];
  if (allocationTotal > 0 && openAssets.length > 0) {
    for (const asset of openAssets.slice(0, MAX_HOLDINGS)) {
      const ticker = sanitizeTicker(asset.ticker);
      if (!ticker) continue;
      holdings.push({
        ticker,
        sharePct: round1(clamp((asset.marketValueDisplay / allocationTotal) * 100, 0, 100)),
        pnlPct: Number.isFinite(asset.unrealizedPnlPct)
          ? round1(clamp(asset.unrealizedPnlPct, -100, 100_000))
          : null,
      });
    }
  }

  let startDate = sanitizeDateKey(source.timeline[0]?.date ?? '');
  let endDate = sanitizeDateKey(source.timeline[source.timeline.length - 1]?.date ?? '');
  if (startDate && endDate && startDate > endDate) {
    startDate = '';
    endDate = '';
  }

  const curve = downsampleCurveValues(
    source.timeline
      .filter((pt) => Number.isFinite(pt.totalPnlPct))
      .map((pt) => clamp(pt.totalPnlPct, -100, 100_000)),
    MAX_CURVE_POINTS
  );

  return {
    totalReturnPct: round1(clamp(source.totalPnlPct, -100, 100_000)),
    unrealizedReturnPct:
      openAssets.length > 0 && Number.isFinite(source.unrealizedPnlPct)
        ? round1(clamp(source.unrealizedPnlPct, -100, 100_000))
        : null,
    currency: sanitizeCurrency(source.displayCurrency),
    startDate,
    endDate,
    tradeCount: Math.max(0, Math.min(999_999, Math.round(finiteOr(source.tradeCount, 0)))),
    activeAssetsCount: Math.max(0, Math.min(999, openAssets.length)),
    curve,
    holdings,
  };
}

function encodeBase64UrlUtf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBase64UrlUtf8(str: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(str)) return null;
  try {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function packDateCompact(dateKey: string): string {
  return dateKey ? dateKey.replace(/-/g, '') : '';
}

function unpackDateCompact(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  if (/^\d{8}$/.test(raw)) {
    const y = Number(raw.slice(0, 4));
    const m = Number(raw.slice(4, 6));
    const d = Number(raw.slice(6, 8));
    return isValidCalendarDate(y, m, d)
      ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`
      : '';
  }
  return sanitizeDateKey(raw);
}

/**
 * Encodes an OgPortfolioSummary into a compact canonical URL-safe token (`1.<base64url>`).
 * Numbers are stored in tenths of a percent (integers) to minimize URL length.
 */
export function encodeOgSummary(summary: OgPortfolioSummary): string {
  let startDate = sanitizeDateKey(summary.startDate);
  let endDate = sanitizeDateKey(summary.endDate);
  if (startDate && endDate && startDate > endDate) {
    startDate = '';
    endDate = '';
  }

  const tuple = [
    Math.round(clamp(summary.totalReturnPct, -100, 100_000) * 10),
    summary.unrealizedReturnPct !== null && Number.isFinite(summary.unrealizedReturnPct)
      ? Math.round(clamp(summary.unrealizedReturnPct, -100, 100_000) * 10)
      : null,
    sanitizeCurrency(summary.currency),
    packDateCompact(startDate),
    packDateCompact(endDate),
    Math.max(0, Math.min(999_999, Math.round(finiteOr(summary.tradeCount, 0)))),
    Math.max(0, Math.min(999, Math.round(finiteOr(summary.activeAssetsCount, 0)))),
    summary.curve
      .filter((v) => Number.isFinite(v))
      .slice(0, MAX_CURVE_POINTS)
      .map((v) => Math.round(clamp(v, -100, 100_000) * 10)),
    summary.holdings
      .slice(0, MAX_HOLDINGS)
      .map((h) => {
        const t = sanitizeTicker(h.ticker);
        if (!t) return null;
        const s = Math.round(clamp(h.sharePct, 0, 100) * 10);
        return h.pnlPct !== null && Number.isFinite(h.pnlPct)
          ? [t, s, Math.round(clamp(h.pnlPct, -100, 100_000) * 10)]
          : [t, s];
      })
      .filter((item): item is (string | number)[] => item !== null),
  ];

  const encoded = `${OG_TOKEN_PREFIX}${encodeBase64UrlUtf8(JSON.stringify(tuple))}`;
  return encoded.length <= MAX_OG_TOKEN_CHARS ? encoded : '';
}

/**
 * Safely decodes and validates an `?og=...` / `/og.png?d=...` token.
 * Rejects oversized or whitespace-padded tokens before decoding.
 * Returns `null` on any malformed, truncated, or out-of-bounds input.
 */
export function decodeOgSummary(token: string | null | undefined): OgPortfolioSummary | null {
  if (!token || typeof token !== 'string') return null;
  if (
    token.length > MAX_OG_TOKEN_CHARS ||
    !token.startsWith(OG_TOKEN_PREFIX) ||
    /\s/.test(token)
  ) {
    return null;
  }

  const jsonStr = decodeBase64UrlUtf8(token.slice(OG_TOKEN_PREFIX.length));
  if (!jsonStr) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    return null;
  }

  if (!Array.isArray(parsed) || parsed.length !== 9) return null;

  const [
    totalTenths,
    unrealizedTenths,
    currencyRaw,
    startRaw,
    endRaw,
    tradeCountRaw,
    activeAssetsRaw,
    curveRaw,
    holdingsRaw,
  ] = parsed;

  if (typeof totalTenths !== 'number' || !Number.isFinite(totalTenths)) return null;
  const totalReturnPct = round1(clamp(totalTenths / 10, -100, 100_000));

  const unrealizedReturnPct =
    typeof unrealizedTenths === 'number' && Number.isFinite(unrealizedTenths)
      ? round1(clamp(unrealizedTenths / 10, -100, 100_000))
      : null;

  const currency = sanitizeCurrency(currencyRaw);
  let startDate = unpackDateCompact(startRaw);
  let endDate = unpackDateCompact(endRaw);
  if (startDate && endDate && startDate > endDate) {
    startDate = '';
    endDate = '';
  }

  const tradeCount =
    typeof tradeCountRaw === 'number' && Number.isFinite(tradeCountRaw)
      ? Math.max(0, Math.min(999_999, Math.round(tradeCountRaw)))
      : 0;
  const activeAssetsCount =
    typeof activeAssetsRaw === 'number' && Number.isFinite(activeAssetsRaw)
      ? Math.max(0, Math.min(999, Math.round(activeAssetsRaw)))
      : 0;

  const curve: number[] = [];
  if (Array.isArray(curveRaw)) {
    for (const item of curveRaw.slice(0, MAX_CURVE_POINTS)) {
      if (typeof item === 'number' && Number.isFinite(item)) {
        curve.push(round1(clamp(item / 10, -100, 100_000)));
      }
    }
  }

  const holdings: OgHoldingItem[] = [];
  if (Array.isArray(holdingsRaw)) {
    for (const row of holdingsRaw.slice(0, MAX_HOLDINGS)) {
      if (!Array.isArray(row) || row.length < 2) continue;
      const ticker = sanitizeTicker(row[0]);
      if (!ticker) continue;
      if (typeof row[1] !== 'number' || !Number.isFinite(row[1])) continue;
      const sharePct = round1(clamp(row[1] / 10, 0, 100));
      const pnlPct =
        row.length >= 3 && typeof row[2] === 'number' && Number.isFinite(row[2])
          ? round1(clamp(row[2] / 10, -100, 100_000))
          : null;
      holdings.push({ ticker, sharePct, pnlPct });
    }
  }

  return {
    totalReturnPct,
    unrealizedReturnPct,
    currency,
    startDate,
    endDate,
    tradeCount,
    activeAssetsCount,
    curve,
    holdings,
  };
}

export function formatOgPercentPl(value: number, decimals = 1): string {
  if (!Number.isFinite(value)) return '0%';
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  const normalized = Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
  const sign = normalized > 0 ? '+' : normalized < 0 ? '-' : '';
  const absFixed = Math.abs(normalized).toFixed(decimals).replace('.', ',');
  return `${sign}${absFixed}%`;
}

export function formatOgDatePl(dateKey: string): string {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return '';
  const [y, m, d] = dateKey.split('-');
  return `${d}.${m}.${y}`;
}

export function formatOgDurationPl(startKey: string, endKey: string): string {
  if (!startKey || !endKey || startKey >= endKey) return '';
  const t0 = Date.parse(`${startKey}T00:00:00Z`);
  const t1 = Date.parse(`${endKey}T00:00:00Z`);
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0) return '';

  const days = Math.max(1, Math.round((t1 - t0) / 86_400_000));
  if (days < 45) {
    return days === 1 ? '1 dzień' : `${days} dni`;
  }
  const months = Math.round(days / 30.4375);
  if (months < 24) {
    return `${months} mies.`;
  }
  const years = Math.floor(months / 12);
  const remMonths = months % 12;
  const yearsWord = pluralizePl(years, 'rok', 'lata', 'lat');
  if (remMonths === 0) return `${years} ${yearsWord}`;
  return `${years} ${yearsWord} ${remMonths} mies.`;
}

export function buildDynamicOgMeta(
  summary: OgPortfolioSummary,
  origin: string,
  canonicalToken: string
): DynamicOgMeta {
  const retText = formatOgPercentPl(summary.totalReturnPct, 1);
  const title = `Portfel ${retText} (${summary.currency}) • kiermana.pl`;

  const descParts: string[] = [];
  const duration = formatOgDurationPl(summary.startDate, summary.endDate);
  if (duration) {
    descParts.push(duration);
  } else if (summary.endDate) {
    descParts.push(`Stan na ${formatOgDatePl(summary.endDate)}`);
  }

  if (summary.holdings.length > 0) {
    const topStr = summary.holdings
      .slice(0, 3)
      .map((h) => `${h.ticker} ${Math.round(h.sharePct)}%`)
      .join(', ');
    descParts.push(`Top: ${topStr}`);
  }

  const description =
    descParts.length > 0
      ? `${descParts.join(' • ')} • Zobacz interaktywny wykres portfela XTB w kiermana.pl.`
      : 'Zobacz interaktywny wykres i analizę portfela XTB w kiermana.pl.';

  const cleanOrigin = origin.replace(/\/+$/, '');
  const imageUrl = `${cleanOrigin}/og.png?d=${encodeURIComponent(canonicalToken)}`;
  const imageAlt = `Wykres portfela ${retText} (${summary.currency}) — kiermana.pl`;

  return { title, description, imageUrl, imageAlt };
}
