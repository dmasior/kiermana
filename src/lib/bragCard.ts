import type {
  CurrencyCode,
  ParsedXtbReport,
  PortfolioAnalytics,
} from '../types/portfolio';
import {
  formatMoney,
  formatPercent,
  formatSignedMoney,
} from './formatters';

export type BragCardFormat = 'landscape' | 'square' | 'story';
export type BragCardTheme = 'dark' | 'light' | 'navy';
export type BragChartMode = 'pnl-pct' | 'value-vs-deposits';

export interface BragCardOptions {
  format: BragCardFormat;
  theme: BragCardTheme;
  chartMode: BragChartMode;
  hideAmounts: boolean;
  showHoldings: boolean;
  showFxAttribution: boolean;
  customTitle: string;
}

export interface BragFormatSpec {
  id: BragCardFormat;
  label: string;
  hint: string;
  width: number;
  height: number;
}

export const BRAG_FORMAT_SPECS: Record<BragCardFormat, BragFormatSpec> = {
  landscape: {
    id: 'landscape',
    label: 'Wykop / X (16:9)',
    hint: '1200 × 675',
    width: 1200,
    height: 675,
  },
  square: {
    id: 'square',
    label: 'Kwadrat (1:1)',
    hint: '1080 × 1080',
    width: 1080,
    height: 1080,
  },
  story: {
    id: 'story',
    label: 'Stories (9:16)',
    hint: '1080 × 1920',
    width: 1080,
    height: 1920,
  },
};

export interface BragStatItem {
  label: string;
  value: string;
  sublabel?: string;
  tone?: 'neutral' | 'positive' | 'negative';
}

export interface BragHoldingSlice {
  label: string;
  sharePct: number;
  pnlPct: number | null;
  color: string;
  isOther?: boolean;
  isCash?: boolean;
}

export interface BragChartPoint {
  date: string;
  primary: number; // totalPnlPct or totalValueDisplay
  secondary?: number; // investedCapitalDisplay (only in value-vs-deposits)
}

export interface BragCardModel {
  title: string;
  currency: CurrencyCode;
  periodLabel: string;
  durationLabel: string;
  startDate: string;
  endDate: string;
  isPositive: boolean;
  heroReturnPctText: string;
  heroPnlAmountText: string | null;
  heroSubtitle: string;
  effectiveChartMode: BragChartMode;
  chartTitle: string;
  chartPoints: BragChartPoint[];
  chartMin: number;
  chartMax: number;
  stats: BragStatItem[];
  holdings: BragHoldingSlice[];
  hasHoldings: boolean;
  fxSummary: string | null;
  tradeCount: number;
  activeAssetsCount: number;
}

const HOLDING_COLORS = [
  '#3b82f6', // blue
  '#10b981', // emerald
  '#f59e0b', // amber
  '#8b5cf6', // violet
  '#06b6d4', // cyan
  '#ec4899', // pink
];

const OTHER_SLICE_COLOR = '#64748b';
const CASH_SLICE_COLOR = '#94a3b8';

function formatShortDatePl(dateKey: string): string {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey || '—';
  const [y, m, d] = dateKey.split('-');
  return `${d}.${m}.${y}`;
}

function formatDurationPl(startKey: string, endKey: string): string {
  if (!startKey || !endKey || startKey >= endKey) return '1 dzień';
  const t0 = Date.parse(`${startKey}T00:00:00Z`);
  const t1 = Date.parse(`${endKey}T00:00:00Z`);
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0) return '1 dzień';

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
  const yearsWord = years === 1 ? 'rok' : years < 5 ? 'lata' : 'lat';
  if (remMonths === 0) return `${years} ${yearsWord}`;
  return `${years} ${yearsWord} ${remMonths} mies.`;
}

function formatCompactMoney(value: number, currency: CurrencyCode): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return `${new Intl.NumberFormat('pl-PL', {
      maximumFractionDigits: 2,
    }).format(value / 1_000_000)} mln ${currency}`;
  }
  if (abs >= 100_000) {
    return formatMoney(value, currency, 0);
  }
  return formatMoney(value, currency, 2);
}

function formatCompactSignedMoney(value: number, currency: CurrencyCode): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 100_000) {
    return formatSignedMoney(value, currency, 0);
  }
  return formatSignedMoney(value, currency, 2);
}

/**
 * Downsample long timelines evenly while preserving the first, last,
 * global min, and global max points so the curve stays visually accurate.
 */
function downsampleChartPoints(
  points: BragChartPoint[],
  maxPoints = 180
): BragChartPoint[] {
  if (points.length <= maxPoints) return points;

  const keepIndices = new Set<number>([0, points.length - 1]);
  let minIdx = 0;
  let maxIdx = 0;
  for (let i = 1; i < points.length; i++) {
    if (points[i].primary < points[minIdx].primary) minIdx = i;
    if (points[i].primary > points[maxIdx].primary) maxIdx = i;
  }
  keepIndices.add(minIdx);
  keepIndices.add(maxIdx);

  const step = (points.length - 1) / (maxPoints - 1);
  for (let i = 1; i < maxPoints - 1; i++) {
    keepIndices.add(Math.round(i * step));
  }

  return Array.from(keepIndices)
    .sort((a, b) => a - b)
    .map((idx) => points[idx]);
}

export function buildBragCardModel(
  report: ParsedXtbReport,
  analytics: PortfolioAnalytics,
  options: BragCardOptions
): BragCardModel {
  const cur = analytics.displayCurrency;
  const timeline = analytics.portfolioTimeline;
  const startDate = timeline[0]?.date || '';
  const endDate = timeline[timeline.length - 1]?.date || '';
  const periodLabel =
    startDate && endDate
      ? startDate === endDate
        ? formatShortDatePl(endDate)
        : `${formatShortDatePl(startDate)} – ${formatShortDatePl(endDate)}`
      : 'Brak zakresu dat';
  const durationLabel = formatDurationPl(startDate, endDate);

  const isPositive = analytics.totalPnlPct >= 0;
  const trimmedTitle = options.customTitle.trim();
  const title = trimmedTitle || 'Podsumowanie portfela';

  // When amounts are hidden, always render the % return curve so no monetary values appear on axes
  const effectiveChartMode: BragChartMode = options.hideAmounts
    ? 'pnl-pct'
    : options.chartMode;

  const rawChartPoints: BragChartPoint[] = timeline.map((pt) =>
    effectiveChartMode === 'pnl-pct'
      ? { date: pt.date, primary: Number(pt.totalPnlPct.toFixed(2)) }
      : {
          date: pt.date,
          primary: Number(pt.totalValueDisplay.toFixed(2)),
          secondary: Number(pt.investedCapitalDisplay.toFixed(2)),
        }
  );
  const chartPoints = downsampleChartPoints(rawChartPoints, 180);

  let chartMin = 0;
  let chartMax = 0;
  if (chartPoints.length > 0) {
    const allVals: number[] = [];
    for (const p of chartPoints) {
      allVals.push(p.primary);
      if (p.secondary !== undefined) allVals.push(p.secondary);
    }
    if (effectiveChartMode === 'pnl-pct') {
      allVals.push(0);
    }
    chartMin = Math.min(...allVals);
    chartMax = Math.max(...allVals);
    if (chartMin === chartMax) {
      chartMin -= 1;
      chartMax += 1;
    }
  } else {
    chartMin = -1;
    chartMax = 1;
  }

  // Open positions ranked by market value
  const openAssets = Object.values(analytics.assets)
    .filter((a) => a.currentVolume > 1e-8 && a.marketValueDisplay > 0)
    .sort((a, b) => b.marketValueDisplay - a.marketValueDisplay);

  const activeAssetsCount = openAssets.length;
  const tradeCount = report.trades.length;

  // Build holdings breakdown (max 4 top tickers + optional "Pozostałe" + optional "Gotówka")
  const positiveCash = Math.max(0, analytics.cashBalanceDisplay);
  const allocationTotal =
    openAssets.reduce((sum, a) => sum + a.marketValueDisplay, 0) + positiveCash;

  const holdings: BragHoldingSlice[] = [];
  if (allocationTotal > 0 && openAssets.length > 0) {
    const maxDirect = options.format === 'landscape' ? 4 : 5;
    const direct = openAssets.slice(0, maxDirect);
    const rest = openAssets.slice(maxDirect);

    direct.forEach((asset, idx) => {
      holdings.push({
        label: asset.ticker,
        sharePct: (asset.marketValueDisplay / allocationTotal) * 100,
        pnlPct: asset.unrealizedPnlPct,
        color: HOLDING_COLORS[idx % HOLDING_COLORS.length],
      });
    });

    if (rest.length > 0) {
      const restValue = rest.reduce((s, a) => s + a.marketValueDisplay, 0);
      const restCost = rest.reduce((s, a) => s + a.costBasisDisplay, 0);
      const restPnlPct =
        restCost > 0 ? ((restValue - restCost) / restCost) * 100 : null;
      holdings.push({
        label: `Pozostałe (${rest.length})`,
        sharePct: (restValue / allocationTotal) * 100,
        pnlPct: restPnlPct,
        color: OTHER_SLICE_COLOR,
        isOther: true,
      });
    }

    const cashShare = (positiveCash / allocationTotal) * 100;
    if (cashShare >= 1.5) {
      holdings.push({
        label: 'Gotówka',
        sharePct: cashShare,
        pnlPct: null,
        color: CASH_SLICE_COLOR,
        isCash: true,
      });
    }
  }

  // Best performing open asset (useful in percentage-only mode)
  const bestAsset =
    openAssets.length > 0
      ? [...openAssets].sort((a, b) => b.unrealizedPnlPct - a.unrealizedPnlPct)[0]
      : null;

  // Build KPI tiles
  const stats: BragStatItem[] = [];
  if (options.hideAmounts) {
    stats.push({
      label: 'Otwarte pozycje',
      value: formatPercent(analytics.unrealizedPnlPct),
      sublabel:
        activeAssetsCount > 0
          ? `${activeAssetsCount} ${activeAssetsCount === 1 ? 'aktywo' : activeAssetsCount < 5 ? 'aktywa' : 'aktywów'}`
          : 'Brak otwartych',
      tone: analytics.unrealizedPnlPct >= 0 ? 'positive' : 'negative',
    });

    stats.push({
      label: 'Horyzont',
      value: durationLabel,
      sublabel: `${tradeCount} ${tradeCount === 1 ? 'transakcja' : tradeCount < 5 ? 'transakcje' : 'transakcji'}`,
      tone: 'neutral',
    });

    if (bestAsset && options.showHoldings) {
      stats.push({
        label: 'Lider portfela',
        value: bestAsset.ticker,
        sublabel: formatPercent(bestAsset.unrealizedPnlPct),
        tone: bestAsset.unrealizedPnlPct >= 0 ? 'positive' : 'negative',
      });
    } else {
      stats.push({
        label: 'Waluta raportu',
        value: cur,
        sublabel:
          analytics.accountCurrency !== cur
            ? `z konta ${analytics.accountCurrency}`
            : 'waluta konta',
        tone: 'neutral',
      });
    }
  } else {
    stats.push({
      label: 'Wartość portfela',
      value: formatCompactMoney(analytics.totalValueDisplay, cur),
      sublabel:
        analytics.cashBalanceDisplay > 1
          ? `Gotówka: ${formatCompactMoney(analytics.cashBalanceDisplay, cur)}`
          : `${activeAssetsCount} ${activeAssetsCount === 1 ? 'pozycja' : activeAssetsCount < 5 ? 'pozycje' : 'pozycji'}`,
      tone: 'neutral',
    });

    stats.push({
      label: 'Wpłaty netto',
      value: formatCompactMoney(analytics.netDepositsDisplay, cur),
      sublabel: `${tradeCount} ${tradeCount === 1 ? 'transakcja' : tradeCount < 5 ? 'transakcje' : 'transakcji'}`,
      tone: 'neutral',
    });

    stats.push({
      label: 'Otwarte pozycje',
      value: formatCompactSignedMoney(analytics.unrealizedPnlDisplay, cur),
      sublabel: formatPercent(analytics.unrealizedPnlPct),
      tone: analytics.unrealizedPnlDisplay >= 0 ? 'positive' : 'negative',
    });
  }

  let fxSummary: string | null = null;
  if (options.showFxAttribution && analytics.fxAttribution) {
    const fx = analytics.fxAttribution;
    if (options.hideAmounts) {
      fxSummary = `Kurs ${analytics.accountCurrency}/PLN: ${formatPercent(fx.fxChangePct)} (śr. ${fx.avgDepositFxRate.toFixed(2)} → ${fx.currentFxRate.toFixed(2)})`;
    } else {
      fxSummary = `Aktywa: ${formatCompactSignedMoney(fx.assetReturnDisplay, 'PLN')}  •  Kurs ${analytics.accountCurrency}/PLN: ${formatCompactSignedMoney(fx.fxReturnDisplay, 'PLN')} (${formatPercent(fx.fxChangePct)})`;
    }
  }

  return {
    title,
    currency: cur,
    periodLabel,
    durationLabel,
    startDate,
    endDate,
    isPositive,
    heroReturnPctText: formatPercent(analytics.totalPnlPct),
    heroPnlAmountText: options.hideAmounts
      ? null
      : formatCompactSignedMoney(analytics.totalPnlDisplay, cur),
    heroSubtitle: options.hideAmounts
      ? `Całkowita stopa zwrotu (${cur})`
      : `Całkowity wynik portfela (${cur})`,
    effectiveChartMode,
    chartTitle:
      effectiveChartMode === 'pnl-pct'
        ? 'Stopa zwrotu w czasie (%)'
        : `Wartość portfela vs wpłaty netto (${cur})`,
    chartPoints,
    chartMin,
    chartMax,
    stats,
    holdings,
    hasHoldings: options.showHoldings && holdings.length > 0,
    fxSummary,
    tradeCount,
    activeAssetsCount,
  };
}

export function buildBragFilename(endDate: string, format: BragCardFormat): string {
  const safeDate =
    endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)
      ? endDate
      : new Date().toISOString().slice(0, 10);
  return `kiermana-portfel-${safeDate}-${format}.png`;
}

// ============================================================================
// Canvas 2D Renderer
// ============================================================================

interface ThemePalette {
  bgStart: string;
  bgEnd: string;
  glowPositive: string;
  glowNegative: string;
  cardBg: string;
  cardBorder: string;
  subtleBg: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  positive: string;
  positiveSoft: string;
  positiveBorder: string;
  negative: string;
  negativeSoft: string;
  negativeBorder: string;
  accentBlue: string;
  accentBlueSoft: string;
  gridLine: string;
  zeroLine: string;
  depositsLine: string;
  brandBadgeBg: string;
  brandBadgeText: string;
  brandDot: string;
}

const THEME_PALETTES: Record<BragCardTheme, ThemePalette> = {
  dark: {
    bgStart: '#0b1120',
    bgEnd: '#0f172a',
    glowPositive: 'rgba(16, 185, 129, 0.16)',
    glowNegative: 'rgba(244, 63, 94, 0.16)',
    cardBg: 'rgba(30, 41, 59, 0.56)',
    cardBorder: 'rgba(148, 163, 184, 0.16)',
    subtleBg: 'rgba(15, 23, 42, 0.55)',
    textPrimary: '#f8fafc',
    textSecondary: '#cbd5e1',
    textMuted: '#94a3b8',
    positive: '#34d399',
    positiveSoft: 'rgba(16, 185, 129, 0.14)',
    positiveBorder: 'rgba(52, 211, 153, 0.30)',
    negative: '#fb7185',
    negativeSoft: 'rgba(244, 63, 94, 0.14)',
    negativeBorder: 'rgba(251, 113, 133, 0.30)',
    accentBlue: '#60a5fa',
    accentBlueSoft: 'rgba(59, 130, 246, 0.18)',
    gridLine: 'rgba(148, 163, 184, 0.12)',
    zeroLine: 'rgba(148, 163, 184, 0.42)',
    depositsLine: '#94a3b8',
    brandBadgeBg: '#f8fafc',
    brandBadgeText: '#0f172a',
    brandDot: '#60a5fa',
  },
  navy: {
    bgStart: '#080d24',
    bgEnd: '#131d47',
    glowPositive: 'rgba(52, 211, 153, 0.17)',
    glowNegative: 'rgba(251, 113, 133, 0.17)',
    cardBg: 'rgba(25, 38, 86, 0.52)',
    cardBorder: 'rgba(165, 180, 252, 0.18)',
    subtleBg: 'rgba(11, 18, 48, 0.55)',
    textPrimary: '#f8fafc',
    textSecondary: '#c7d2fe',
    textMuted: '#94a3b8',
    positive: '#34d399',
    positiveSoft: 'rgba(16, 185, 129, 0.15)',
    positiveBorder: 'rgba(52, 211, 153, 0.32)',
    negative: '#fb7185',
    negativeSoft: 'rgba(244, 63, 94, 0.15)',
    negativeBorder: 'rgba(251, 113, 133, 0.32)',
    accentBlue: '#818cf8',
    accentBlueSoft: 'rgba(129, 140, 248, 0.20)',
    gridLine: 'rgba(165, 180, 252, 0.13)',
    zeroLine: 'rgba(165, 180, 252, 0.42)',
    depositsLine: '#a5b4fc',
    brandBadgeBg: '#e0e7ff',
    brandBadgeText: '#0f172a',
    brandDot: '#818cf8',
  },
  light: {
    bgStart: '#ffffff',
    bgEnd: '#f1f5f9',
    glowPositive: 'rgba(16, 185, 129, 0.10)',
    glowNegative: 'rgba(225, 29, 72, 0.09)',
    cardBg: '#ffffff',
    cardBorder: '#e2e8f0',
    subtleBg: '#f8fafc',
    textPrimary: '#0f172a',
    textSecondary: '#334155',
    textMuted: '#64748b',
    positive: '#047857',
    positiveSoft: 'rgba(4, 120, 87, 0.10)',
    positiveBorder: 'rgba(4, 120, 87, 0.22)',
    negative: '#be123c',
    negativeSoft: 'rgba(190, 18, 60, 0.10)',
    negativeBorder: 'rgba(190, 18, 60, 0.22)',
    accentBlue: '#1d4ed8',
    accentBlueSoft: 'rgba(29, 78, 216, 0.12)',
    gridLine: 'rgba(148, 163, 184, 0.28)',
    zeroLine: 'rgba(100, 116, 139, 0.55)',
    depositsLine: '#64748b',
    brandBadgeBg: '#0f172a',
    brandBadgeText: '#ffffff',
    brandDot: '#1d4ed8',
  },
};

const FONT_STACK =
  'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

function fontStr(weight: number, sizePx: number): string {
  return `${weight} ${sizePx}px ${FONT_STACK}`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (maxWidth <= 0) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = '…';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = text.slice(0, mid) + ellipsis;
    if (ctx.measureText(candidate).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo > 0 ? text.slice(0, lo) + ellipsis : ellipsis;
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: ThemePalette,
  isPositive: boolean
) {
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, palette.bgStart);
  bgGrad.addColorStop(1, palette.bgEnd);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle ambient radial glow in upper-right
  const glowColor = isPositive ? palette.glowPositive : palette.glowNegative;
  const glowRadius = Math.max(width, height) * 0.65;
  const radial = ctx.createRadialGradient(
    width * 0.85,
    height * 0.12,
    0,
    width * 0.85,
    height * 0.12,
    glowRadius
  );
  radial.addColorStop(0, glowColor);
  radial.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, width, height);

  // Subtle secondary accent glow bottom-left
  const radial2 = ctx.createRadialGradient(
    width * 0.1,
    height * 0.92,
    0,
    width * 0.1,
    height * 0.92,
    glowRadius * 0.75
  );
  radial2.addColorStop(0, palette.accentBlueSoft);
  radial2.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = radial2;
  ctx.fillRect(0, 0, width, height);
}

function drawHeader(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  model: BragCardModel,
  palette: ThemePalette,
  compact: boolean
): number {
  const badgeSize = compact ? 34 : 42;
  // Brand icon
  drawRoundedRect(ctx, x, y, badgeSize, badgeSize, compact ? 8 : 10);
  ctx.fillStyle = palette.brandBadgeBg;
  ctx.fill();

  ctx.fillStyle = palette.brandBadgeText;
  ctx.font = fontStr(800, compact ? 20 : 24);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('k', x + badgeSize / 2, y + badgeSize / 2 + 1);

  // Brand name + custom title
  const textX = x + badgeSize + 14;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  const periodText = `${model.periodLabel}  •  ${model.durationLabel}`;
  ctx.font = fontStr(600, compact ? 14 : 16);
  const pillPadX = 14;
  const pillW = Math.min(w * 0.48, ctx.measureText(periodText).width + pillPadX * 2);
  const pillH = compact ? 32 : 36;
  const pillX = x + w - pillW;
  const pillY = y + (badgeSize - pillH) / 2;

  // Period pill on the right
  drawRoundedRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
  ctx.fillStyle = palette.cardBg;
  ctx.fill();
  ctx.strokeStyle = palette.cardBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = palette.textSecondary;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    truncateText(ctx, periodText, pillW - 16),
    pillX + pillW / 2,
    pillY + pillH / 2 + 0.5
  );

  // Left title
  const titleMaxW = Math.max(120, pillX - textX - 18);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = palette.textPrimary;
  ctx.font = fontStr(700, compact ? 22 : 26);
  ctx.fillText(
    truncateText(ctx, model.title, titleMaxW),
    textX,
    y + badgeSize / 2 + 0.5
  );

  return y + badgeSize;
}

function drawHeroReturn(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  model: BragCardModel,
  palette: ThemePalette,
  size: 'compact' | 'medium' | 'large'
): number {
  const accent = model.isPositive ? palette.positive : palette.negative;
  const softBg = model.isPositive ? palette.positiveSoft : palette.negativeSoft;
  const softBorder = model.isPositive
    ? palette.positiveBorder
    : palette.negativeBorder;

  const labelSize = size === 'compact' ? 14 : size === 'medium' ? 16 : 20;
  const pctSize = size === 'compact' ? 56 : size === 'medium' ? 70 : 88;
  const amountSize = size === 'compact' ? 24 : size === 'medium' ? 30 : 36;

  // Subtitle label
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = palette.textMuted;
  ctx.font = fontStr(600, labelSize);
  ctx.fillText(model.heroSubtitle.toUpperCase(), x, y);

  const heroY = y + labelSize + (size === 'compact' ? 8 : 12);

  // Main percentage
  ctx.font = fontStr(800, pctSize);
  ctx.fillStyle = accent;
  ctx.textBaseline = 'top';
  const pctText = model.heroReturnPctText;
  ctx.fillText(pctText, x, heroY);
  const pctWidth = ctx.measureText(pctText).width;

  let bottomY = heroY + pctSize;

  // Optional money gain pill beside or below percentage
  if (model.heroPnlAmountText) {
    ctx.font = fontStr(700, amountSize);
    const pillPadX = size === 'compact' ? 16 : 20;
    const pillH = amountSize + (size === 'compact' ? 16 : 22);
    const textW = ctx.measureText(model.heroPnlAmountText).width;
    const pillW = textW + pillPadX * 2;

    const fitsInline = pctWidth + 18 + pillW <= w;
    const px = fitsInline ? x + pctWidth + 18 : x;
    const py = fitsInline ? heroY + (pctSize - pillH) / 2 + 2 : bottomY + 12;

    drawRoundedRect(ctx, px, py, pillW, pillH, 12);
    ctx.fillStyle = softBg;
    ctx.fill();
    ctx.strokeStyle = softBorder;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(model.heroPnlAmountText, px + pillPadX, py + pillH / 2 + 1);

    if (!fitsInline) {
      bottomY = py + pillH;
    }
  }

  return bottomY;
}

function drawStatCards(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  stats: BragStatItem[],
  palette: ThemePalette,
  compact: boolean
) {
  if (stats.length === 0) return;
  const gap = compact ? 12 : 16;
  const cardW = (w - gap * (stats.length - 1)) / stats.length;

  stats.forEach((stat, idx) => {
    const cx = x + idx * (cardW + gap);
    drawRoundedRect(ctx, cx, y, cardW, h, 14);
    ctx.fillStyle = palette.cardBg;
    ctx.fill();
    ctx.strokeStyle = palette.cardBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    const padX = compact ? 16 : 20;
    const padY = compact ? 14 : 18;
    const innerW = cardW - padX * 2;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = palette.textMuted;
    ctx.font = fontStr(600, compact ? 12 : 14);
    ctx.fillText(truncateText(ctx, stat.label, innerW), cx + padX, y + padY);

    const valColor =
      stat.tone === 'positive'
        ? palette.positive
        : stat.tone === 'negative'
          ? palette.negative
          : palette.textPrimary;

    // Auto-scale value font slightly if long string
    let valFontSize = compact ? 20 : 26;
    ctx.font = fontStr(700, valFontSize);
    while (valFontSize > 14 && ctx.measureText(stat.value).width > innerW) {
      valFontSize -= 1;
      ctx.font = fontStr(700, valFontSize);
    }

    ctx.fillStyle = valColor;
    ctx.fillText(
      truncateText(ctx, stat.value, innerW),
      cx + padX,
      y + padY + (compact ? 22 : 26)
    );

    if (stat.sublabel) {
      ctx.fillStyle =
        stat.tone === 'positive'
          ? palette.positive
          : stat.tone === 'negative'
            ? palette.negative
            : palette.textSecondary;
      ctx.font = fontStr(500, compact ? 12 : 14);
      ctx.textBaseline = 'bottom';
      ctx.fillText(
        truncateText(ctx, stat.sublabel, innerW),
        cx + padX,
        y + h - (compact ? 12 : 16)
      );
    }
  });
}

function drawChartPanel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  model: BragCardModel,
  palette: ThemePalette,
  compact: boolean
) {
  // Container panel
  drawRoundedRect(ctx, x, y, w, h, 16);
  ctx.fillStyle = palette.cardBg;
  ctx.fill();
  ctx.strokeStyle = palette.cardBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  const padX = compact ? 20 : 26;
  const padTop = compact ? 16 : 22;
  const padBottom = compact ? 32 : 40;

  // Chart header title + legend
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = palette.textSecondary;
  ctx.font = fontStr(600, compact ? 13 : 16);
  ctx.fillText(model.chartTitle, x + padX, y + padTop);

  if (model.effectiveChartMode === 'value-vs-deposits') {
    const legendY = y + padTop + (compact ? 7 : 9);
    const legendFont = fontStr(500, compact ? 11 : 13);
    ctx.font = legendFont;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';

    const depLabel = 'Wpłaty netto';
    const valLabel = 'Wartość';
    const depW = ctx.measureText(depLabel).width;

    // Deposits dashed legend
    ctx.fillStyle = palette.textMuted;
    ctx.fillText(depLabel, x + w - padX, legendY);
    const depLineEnd = x + w - padX - depW - 8;
    ctx.save();
    ctx.strokeStyle = palette.depositsLine;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(depLineEnd - 16, legendY);
    ctx.lineTo(depLineEnd, legendY);
    ctx.stroke();
    ctx.restore();

    // Value solid legend
    const valTextEnd = depLineEnd - 30;
    const valW = ctx.measureText(valLabel).width;
    ctx.fillStyle = palette.textSecondary;
    ctx.fillText(valLabel, valTextEnd, legendY);
    ctx.strokeStyle = palette.accentBlue;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(valTextEnd - valW - 24, legendY);
    ctx.lineTo(valTextEnd - valW - 8, legendY);
    ctx.stroke();
  }

  const plotLeft = x + padX;
  const plotRight = x + w - padX;
  const plotTop = y + padTop + (compact ? 30 : 38);
  const plotBottom = y + h - padBottom;
  const plotW = Math.max(10, plotRight - plotLeft);
  const plotH = Math.max(10, plotBottom - plotTop);

  const pts = model.chartPoints;
  if (pts.length === 0) {
    ctx.fillStyle = palette.textMuted;
    ctx.font = fontStr(500, compact ? 13 : 16);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Brak danych do narysowania wykresu', x + w / 2, y + h / 2);
    return;
  }

  // Compute y-axis bounds with gentle vertical padding
  const rawSpan = model.chartMax - model.chartMin || 1;
  const yMin = model.chartMin - rawSpan * 0.08;
  const yMax = model.chartMax + rawSpan * 0.1;
  const ySpan = yMax - yMin || 1;

  const toX = (idx: number) =>
    pts.length === 1
      ? plotLeft + plotW / 2
      : plotLeft + (idx / (pts.length - 1)) * plotW;
  const toY = (val: number) =>
    plotBottom - ((val - yMin) / ySpan) * plotH;

  // Horizontal subtle gridlines (3 lines)
  ctx.save();
  ctx.strokeStyle = palette.gridLine;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  for (let i = 0; i <= 2; i++) {
    const gy = plotTop + (i / 2) * plotH;
    ctx.beginPath();
    ctx.moveTo(plotLeft, gy);
    ctx.lineTo(plotRight, gy);
    ctx.stroke();
  }
  ctx.restore();

  if (model.effectiveChartMode === 'pnl-pct') {
    const zeroY = Math.max(plotTop, Math.min(plotBottom, toY(0)));

    // Zero baseline
    ctx.save();
    ctx.strokeStyle = palette.zeroLine;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(plotLeft, zeroY);
    ctx.lineTo(plotRight, zeroY);
    ctx.stroke();
    ctx.restore();

    // 0% label on left of baseline
    ctx.fillStyle = palette.textMuted;
    ctx.font = fontStr(600, compact ? 11 : 12);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('0%', plotLeft + 2, zeroY - 4);

    if (pts.length > 1) {
      // Zero-split gradient for area & stroke
      const zeroStop = Math.max(0, Math.min(1, (zeroY - plotTop) / plotH));
      const eps = 0.001;

      const areaGrad = ctx.createLinearGradient(0, plotTop, 0, plotBottom);
      areaGrad.addColorStop(0, palette.positiveSoft);
      areaGrad.addColorStop(Math.max(0, zeroStop - eps), palette.positiveSoft);
      areaGrad.addColorStop(Math.min(1, zeroStop + eps), palette.negativeSoft);
      areaGrad.addColorStop(1, palette.negativeSoft);

      // Area fill toward zero line
      ctx.beginPath();
      ctx.moveTo(toX(0), zeroY);
      for (let i = 0; i < pts.length; i++) {
        ctx.lineTo(toX(i), toY(pts[i].primary));
      }
      ctx.lineTo(toX(pts.length - 1), zeroY);
      ctx.closePath();
      ctx.fillStyle = areaGrad;
      ctx.fill();

      // Stroke line with crisp green above 0 / red below 0
      const lineGrad = ctx.createLinearGradient(0, plotTop, 0, plotBottom);
      lineGrad.addColorStop(0, palette.positive);
      lineGrad.addColorStop(Math.max(0, zeroStop - eps), palette.positive);
      lineGrad.addColorStop(Math.min(1, zeroStop + eps), palette.negative);
      lineGrad.addColorStop(1, palette.negative);

      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const px = toX(i);
        const py = toY(pts[i].primary);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = lineGrad;
      ctx.lineWidth = compact ? 3 : 3.5;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // End dot
    const lastPt = pts[pts.length - 1];
    const lx = toX(pts.length - 1);
    const ly = toY(lastPt.primary);
    const dotColor = lastPt.primary >= 0 ? palette.positive : palette.negative;

    ctx.beginPath();
    ctx.arc(lx, ly, compact ? 5 : 6, 0, Math.PI * 2);
    ctx.fillStyle = dotColor;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = palette.bgStart;
    ctx.stroke();
  } else {
    // Value vs Deposits mode
    if (pts.length > 1) {
      // Area under total portfolio value
      const valGrad = ctx.createLinearGradient(0, plotTop, 0, plotBottom);
      valGrad.addColorStop(0, palette.accentBlueSoft);
      valGrad.addColorStop(1, 'rgba(59, 130, 246, 0)');

      ctx.beginPath();
      ctx.moveTo(toX(0), plotBottom);
      for (let i = 0; i < pts.length; i++) {
        ctx.lineTo(toX(i), toY(pts[i].primary));
      }
      ctx.lineTo(toX(pts.length - 1), plotBottom);
      ctx.closePath();
      ctx.fillStyle = valGrad;
      ctx.fill();

      // Deposits dashed step-like line
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const px = toX(i);
        const py = toY(pts[i].secondary ?? 0);
        if (i === 0) {
          ctx.moveTo(px, py);
        } else {
          ctx.lineTo(px, toY(pts[i - 1].secondary ?? 0));
          ctx.lineTo(px, py);
        }
      }
      ctx.strokeStyle = palette.depositsLine;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.restore();

      // Portfolio value solid line
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const px = toX(i);
        const py = toY(pts[i].primary);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = palette.accentBlue;
      ctx.lineWidth = compact ? 3 : 3.5;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // End dot
    const lastPt = pts[pts.length - 1];
    const lx = toX(pts.length - 1);
    const ly = toY(lastPt.primary);
    ctx.beginPath();
    ctx.arc(lx, ly, compact ? 5 : 6, 0, Math.PI * 2);
    ctx.fillStyle = palette.accentBlue;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = palette.bgStart;
    ctx.stroke();
  }

  // Axis min/max subtle indicators (top-right / bottom-right)
  ctx.fillStyle = palette.textMuted;
  ctx.font = fontStr(500, compact ? 11 : 12);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  const topLabel =
    model.effectiveChartMode === 'pnl-pct'
      ? formatPercent(model.chartMax, 1)
      : formatCompactMoney(model.chartMax, model.currency);
  ctx.fillText(topLabel, plotRight, plotTop + 2);

  // Start & end date labels below plot
  ctx.fillStyle = palette.textMuted;
  ctx.font = fontStr(500, compact ? 11 : 13);
  ctx.textBaseline = 'bottom';
  const dateLabelY = y + h - (compact ? 10 : 14);
  ctx.textAlign = 'left';
  ctx.fillText(formatShortDatePl(model.startDate), plotLeft, dateLabelY);
  if (model.endDate && model.endDate !== model.startDate) {
    ctx.textAlign = 'right';
    ctx.fillText(formatShortDatePl(model.endDate), plotRight, dateLabelY);
  }
}

function drawHoldingsSection(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  holdings: BragHoldingSlice[],
  palette: ThemePalette,
  compact: boolean
) {
  if (holdings.length === 0) return;

  drawRoundedRect(ctx, x, y, w, h, 14);
  ctx.fillStyle = palette.cardBg;
  ctx.fill();
  ctx.strokeStyle = palette.cardBorder;
  ctx.lineWidth = 1;
  ctx.stroke();

  const padX = compact ? 18 : 24;
  const padY = compact ? 14 : 20;
  const innerW = w - padX * 2;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = palette.textMuted;
  ctx.font = fontStr(600, compact ? 12 : 15);
  ctx.fillText('SKŁAD PORTFELA', x + padX, y + padY);

  // Stacked allocation bar
  const barY = y + padY + (compact ? 22 : 28);
  const barH = compact ? 10 : 14;

  ctx.save();
  drawRoundedRect(ctx, x + padX, barY, innerW, barH, barH / 2);
  ctx.clip();

  let cursorX = x + padX;
  const totalShare = holdings.reduce((s, item) => s + item.sharePct, 0) || 100;
  holdings.forEach((item, idx) => {
    const segW =
      idx === holdings.length - 1
        ? x + padX + innerW - cursorX
        : (item.sharePct / totalShare) * innerW;
    ctx.fillStyle = item.color;
    ctx.fillRect(cursorX, barY, Math.max(2, segW - 1.5), barH);
    cursorX += segW;
  });
  ctx.restore();

  const listY = barY + barH + (compact ? 14 : 20);

  if (compact) {
    // Single horizontal row of compact chips for 16:9
    let chipX = x + padX;
    const maxRight = x + w - padX;
    const chipFontSize = 13;
    const dotR = 4.5;

    for (const item of holdings) {
      const shareStr = `${item.sharePct.toFixed(1).replace('.', ',')}%`;
      const pnlStr = item.pnlPct !== null ? ` (${formatPercent(item.pnlPct, 1)})` : '';

      ctx.font = fontStr(700, chipFontSize);
      const labelW = ctx.measureText(item.label).width;
      ctx.font = fontStr(500, chipFontSize);
      const shareW = ctx.measureText(` ${shareStr}`).width;
      const pnlW = pnlStr ? ctx.measureText(pnlStr).width : 0;

      const totalItemW = dotR * 2 + 7 + labelW + shareW + pnlW;
      if (chipX + totalItemW > maxRight && chipX > x + padX) {
        break;
      }

      const midY = listY + 10;
      ctx.beginPath();
      ctx.arc(chipX + dotR, midY, dotR, 0, Math.PI * 2);
      ctx.fillStyle = item.color;
      ctx.fill();

      let curX = chipX + dotR * 2 + 7;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';

      ctx.font = fontStr(700, chipFontSize);
      ctx.fillStyle = palette.textPrimary;
      ctx.fillText(item.label, curX, midY);
      curX += labelW;

      ctx.font = fontStr(500, chipFontSize);
      ctx.fillStyle = palette.textMuted;
      ctx.fillText(` ${shareStr}`, curX, midY);
      curX += shareW;

      if (pnlStr && item.pnlPct !== null) {
        ctx.font = fontStr(600, chipFontSize);
        ctx.fillStyle =
          item.pnlPct >= 0 ? palette.positive : palette.negative;
        ctx.fillText(pnlStr, curX, midY);
      }

      chipX += totalItemW + 20;
    }
  } else {
    // Clean multi-row list for 1:1 and 9:16
    const availableH = y + h - padY - listY;
    const rowH = 40;
    const rowCount = Math.min(holdings.length, Math.max(1, Math.floor((availableH + 6) / rowH)));

    for (let i = 0; i < rowCount; i++) {
      const item = holdings[i];
      const rowTop = listY + i * rowH;
      const rowMidY = rowTop + rowH / 2;

      if (i > 0) {
        ctx.strokeStyle = palette.gridLine;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + padX, rowTop);
        ctx.lineTo(x + w - padX, rowTop);
        ctx.stroke();
      }

      // Color dot
      ctx.beginPath();
      ctx.arc(x + padX + 6, rowMidY, 6, 0, Math.PI * 2);
      ctx.fillStyle = item.color;
      ctx.fill();

      // Ticker / name
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = fontStr(700, 17);
      ctx.fillStyle = palette.textPrimary;
      ctx.fillText(
        truncateText(ctx, item.label, innerW * 0.45),
        x + padX + 22,
        rowMidY
      );

      // Right side: P&L % + allocation %
      const shareStr = `${item.sharePct.toFixed(1).replace('.', ',')}%`;
      ctx.textAlign = 'right';
      ctx.font = fontStr(600, 16);
      ctx.fillStyle = palette.textSecondary;
      ctx.fillText(shareStr, x + w - padX, rowMidY);

      if (item.pnlPct !== null) {
        ctx.font = fontStr(700, 16);
        ctx.fillStyle =
          item.pnlPct >= 0 ? palette.positive : palette.negative;
        ctx.fillText(
          formatPercent(item.pnlPct, 2),
          x + w - padX - 84,
          rowMidY
        );
      }
    }
  }
}

function drawFooter(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  model: BragCardModel,
  palette: ThemePalette,
  compact: boolean
) {
  ctx.textBaseline = 'middle';
  const fontSize = compact ? 13 : 15;

  // Left: FX summary if present, otherwise privacy/source note
  ctx.textAlign = 'left';
  ctx.font = fontStr(500, fontSize);
  ctx.fillStyle = palette.textMuted;
  const leftText =
    model.fxSummary ||
    `Analiza portfela z raportu XTB • ${model.currency}`;
  ctx.fillText(truncateText(ctx, leftText, w - 180), x, y);

  // Right: kiermana.pl subtle watermark
  ctx.textAlign = 'right';
  const suffix = '.pl';
  const prefix = 'kiermana';
  ctx.font = fontStr(700, fontSize + 2);
  const suffixW = ctx.measureText(suffix).width;

  ctx.fillStyle = palette.brandDot;
  ctx.fillText(suffix, x + w, y);
  ctx.fillStyle = palette.textPrimary;
  ctx.fillText(prefix, x + w - suffixW, y);
}

export function renderBragCardToCanvas(
  canvas: HTMLCanvasElement,
  model: BragCardModel,
  options: BragCardOptions
): void {
  const spec = BRAG_FORMAT_SPECS[options.format];
  const palette = THEME_PALETTES[options.theme];

  canvas.width = spec.width;
  canvas.height = spec.height;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  drawBackground(ctx, spec.width, spec.height, palette, model.isPositive);

  if (options.format === 'landscape') {
    // 1200 × 675 — Wykop / X / Discord wide layout
    const padX = 48;
    const padY = 38;
    const contentW = spec.width - padX * 2;

    const headerBottom = drawHeader(ctx, padX, padY, contentW, model, palette, true);
    const footerY = spec.height - 30;
    const holdingsH = model.hasHoldings ? 92 : 0;
    const holdingsGap = model.hasHoldings ? 18 : 0;

    // Two-column middle area: Left (Hero + Stats stacked) | Right (Chart)
    const middleTop = headerBottom + 24;
    const middleBottom = footerY - 24 - holdingsH - holdingsGap;
    const middleH = middleBottom - middleTop;

    const leftW = 470;
    const colGap = 28;
    const rightX = padX + leftW + colGap;
    const rightW = contentW - leftW - colGap;

    // Left top: Hero return
    const heroBottom = drawHeroReturn(
      ctx,
      padX,
      middleTop + 4,
      leftW,
      model,
      palette,
      'compact'
    );

    // Left bottom: Stat cards (stacked in a clean 1-col or 3-row mini-grid? Actually 2+1 or 3 vertical rows look crisp!)
    const statsTop = Math.max(heroBottom + 22, middleTop + 132);
    const statsAvailH = middleBottom - statsTop;
    const rowGap = 10;
    const rowCount = model.stats.length;
    const rowH = (statsAvailH - rowGap * (rowCount - 1)) / Math.max(1, rowCount);

    model.stats.forEach((stat, idx) => {
      const ry = statsTop + idx * (rowH + rowGap);
      drawRoundedRect(ctx, padX, ry, leftW, rowH, 12);
      ctx.fillStyle = palette.cardBg;
      ctx.fill();
      ctx.strokeStyle = palette.cardBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      const midY = ry + rowH / 2;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = palette.textMuted;
      ctx.font = fontStr(600, 14);
      ctx.fillText(stat.label, padX + 18, midY);

      const valColor =
        stat.tone === 'positive'
          ? palette.positive
          : stat.tone === 'negative'
            ? palette.negative
            : palette.textPrimary;

      ctx.textAlign = 'right';
      ctx.fillStyle = valColor;
      ctx.font = fontStr(700, 19);
      if (stat.sublabel) {
        ctx.textBaseline = 'bottom';
        ctx.fillText(stat.value, padX + leftW - 18, midY + 1);
        ctx.textBaseline = 'top';
        ctx.font = fontStr(500, 12);
        ctx.fillStyle =
          stat.tone === 'positive'
            ? palette.positive
            : stat.tone === 'negative'
              ? palette.negative
              : palette.textMuted;
        ctx.fillText(stat.sublabel, padX + leftW - 18, midY + 4);
      } else {
        ctx.fillText(stat.value, padX + leftW - 18, midY + 1);
      }
    });

    // Right: Chart panel
    drawChartPanel(ctx, rightX, middleTop, rightW, middleH, model, palette, true);

    // Bottom holdings strip
    if (model.hasHoldings) {
      drawHoldingsSection(
        ctx,
        padX,
        middleBottom + holdingsGap,
        contentW,
        holdingsH,
        model.holdings,
        palette,
        true
      );
    }

    drawFooter(ctx, padX, footerY, contentW, model, palette, true);
  } else if (options.format === 'square') {
    // 1080 × 1080 — Instagram / LinkedIn / Wykop square
    const padX = 56;
    const padY = 50;
    const contentW = spec.width - padX * 2;
    const footerY = spec.height - 38;

    const headerBottom = drawHeader(ctx, padX, padY, contentW, model, palette, false);
    const heroBottom = drawHeroReturn(
      ctx,
      padX,
      headerBottom + 34,
      contentW,
      model,
      palette,
      'medium'
    );

    const statsY = heroBottom + 28;
    const statsH = 114;
    drawStatCards(ctx, padX, statsY, contentW, statsH, model.stats, palette, false);

    const visibleHoldingsCount = Math.min(model.holdings.length, 5);
    const holdingsH = model.hasHoldings ? 98 + visibleHoldingsCount * 40 : 0;
    const holdingsGap = model.hasHoldings ? 22 : 0;

    const chartY = statsY + statsH + 24;
    const chartBottom = footerY - 34 - holdingsH - holdingsGap;
    const chartH = Math.max(200, chartBottom - chartY);

    drawChartPanel(ctx, padX, chartY, contentW, chartH, model, palette, false);

    if (model.hasHoldings) {
      drawHoldingsSection(
        ctx,
        padX,
        chartY + chartH + holdingsGap,
        contentW,
        holdingsH,
        model.holdings,
        palette,
        false
      );
    }

    drawFooter(ctx, padX, footerY, contentW, model, palette, false);
  } else {
    // 1080 × 1920 — Stories / Reels / Mobile portrait
    const padX = 64;
    const padY = 84;
    const contentW = spec.width - padX * 2;
    const footerY = spec.height - 64;

    const headerBottom = drawHeader(ctx, padX, padY, contentW, model, palette, false);
    const heroBottom = drawHeroReturn(
      ctx,
      padX,
      headerBottom + 56,
      contentW,
      model,
      palette,
      'large'
    );

    const statsY = heroBottom + 44;
    const statsH = 136;
    drawStatCards(ctx, padX, statsY, contentW, statsH, model.stats, palette, false);

    const visibleHoldingsCount = Math.min(model.holdings.length, 6);
    const holdingsH = model.hasHoldings ? 102 + visibleHoldingsCount * 40 : 0;
    const holdingsGap = model.hasHoldings ? 32 : 0;

    const chartY = statsY + statsH + 36;
    const chartBottom = footerY - 56 - holdingsH - holdingsGap;
    const chartH = Math.max(360, chartBottom - chartY);

    drawChartPanel(ctx, padX, chartY, contentW, chartH, model, palette, false);

    if (model.hasHoldings) {
      drawHoldingsSection(
        ctx,
        padX,
        chartY + chartH + holdingsGap,
        contentW,
        holdingsH,
        model.holdings,
        palette,
        false
      );
    }

    drawFooter(ctx, padX, footerY, contentW, model, palette, false);
  }
}

export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('Nie udało się wygenerować pliku PNG z płótna.'));
      }
    }, 'image/png');
  });
}
