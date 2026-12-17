/**
 * Stateless pure-TypeScript 2D rasterizer that renders a crisp 1200x630 PNG
 * social preview card for any percentage-only `OgPortfolioSummary`.
 *
 * Zero WASM, zero external font fetches, browser-grade Polish typography via
 * the pre-baked anti-aliased alpha atlas (`shared/ogFontAtlas.ts`).
 */

import { OG_FONT_ATLAS, type OgFontId, type PackedOgFont } from '../shared/ogFontAtlas';
import {
  formatOgDatePl,
  formatOgDurationPl,
  formatOgPercentPl,
  pluralizePl,
  type OgPortfolioSummary,
} from '../shared/ogSummary';
import { encodeRgbToPng } from './pngEncoder';

export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;

type Rgb = readonly [number, number, number];

const HOLDING_RGBS: readonly Rgb[] = [
  [59, 130, 246], // blue
  [16, 185, 129], // emerald
  [245, 158, 11], // amber
  [139, 92, 246], // violet
];
const OTHER_RGB: Rgb = [100, 116, 139];

const COLOR_TEXT_PRIMARY: Rgb = [248, 250, 252];
const COLOR_TEXT_SECONDARY: Rgb = [203, 213, 225];
const COLOR_TEXT_MUTED: Rgb = [148, 163, 184];
const COLOR_POSITIVE: Rgb = [52, 211, 153];
const COLOR_NEGATIVE: Rgb = [251, 113, 133];
const COLOR_BLUE_ACCENT: Rgb = [96, 165, 250];
const COLOR_BRAND_BG: Rgb = [248, 250, 252];
const COLOR_BRAND_TEXT: Rgb = [15, 23, 42];
const COLOR_BRAND_DOT: Rgb = [37, 99, 235];
const COLOR_CARD_BG: Rgb = [22, 33, 54];
const COLOR_CARD_INNER: Rgb = [15, 23, 42];
const COLOR_CARD_BORDER: Rgb = [148, 163, 184];

interface DecodedOgFont extends PackedOgFont {
  alpha: Uint8Array;
}

let decodedFontsPromise: Promise<Record<OgFontId, DecodedOgFont>> | null = null;
const cachedBackgrounds: Partial<Record<'pos' | 'neg', Uint8Array>> = {};

async function inflateRawBase64(b64: string): Promise<Uint8Array> {
  const binary = atob(b64);
  const input = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    input[i] = binary.charCodeAt(i);
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(input).then(() => writer.close());

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await writePromise;

  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function getDecodedFonts(): Promise<Record<OgFontId, DecodedOgFont>> {
  if (!decodedFontsPromise) {
    decodedFontsPromise = (async () => {
      const ids = Object.keys(OG_FONT_ATLAS) as OgFontId[];
      const alphas = await Promise.all(
        ids.map((id) => inflateRawBase64(OG_FONT_ATLAS[id].alphaDeflateBase64))
      );
      const map = {} as Record<OgFontId, DecodedOgFont>;
      ids.forEach((id, idx) => {
        map[id] = {
          ...OG_FONT_ATLAS[id],
          alpha: alphas[idx],
        };
      });
      return map;
    })().catch((err) => {
      // Never permanently poison the isolate on a transient decompression failure
      decodedFontsPromise = null;
      throw err;
    });
  }
  return decodedFontsPromise;
}

function formatCompactYAxisPct(val: number, span: number): string {
  const abs = Math.abs(val);
  if (abs >= 10_000) {
    const k = Math.round(val / 1000);
    const sign = k > 0 ? '+' : k < 0 ? '-' : '';
    return `${sign}${Math.abs(k)}k%`;
  }
  return formatOgPercentPl(val, span < 10 ? 1 : 0);
}

class PixelSurface {
  readonly width: number;
  readonly height: number;
  readonly rgb: Uint8Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.rgb = new Uint8Array(width * height * 3);
  }

  blendPixel(x: number, y: number, color: Rgb, alpha: number) {
    if (alpha <= 0 || x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const idx = (y * this.width + x) * 3;
    if (alpha >= 0.999) {
      this.rgb[idx] = color[0];
      this.rgb[idx + 1] = color[1];
      this.rgb[idx + 2] = color[2];
      return;
    }
    const inv = 1 - alpha;
    this.rgb[idx] = (this.rgb[idx] * inv + color[0] * alpha + 0.5) | 0;
    this.rgb[idx + 1] = (this.rgb[idx + 1] * inv + color[1] * alpha + 0.5) | 0;
    this.rgb[idx + 2] = (this.rgb[idx + 2] * inv + color[2] * alpha + 0.5) | 0;
  }

  /**
   * Renders the dark slate diagonal gradient + subtle ambient radial glows
   * using fast squared-distance falloff (zero Math.sqrt calls) and caches it
   * per Worker isolate.
   */
  fillBackground(isPositive: boolean) {
    const key = isPositive ? 'pos' : 'neg';
    const existing = cachedBackgrounds[key];
    if (existing) {
      this.rgb.set(existing);
      return;
    }

    const w = this.width;
    const h = this.height;
    const buf = this.rgb;

    const r0 = 11, g0 = 17, b0 = 32;
    const r1 = 16, g1 = 26, b1 = 50;

    // Ambient radial glow top-right (emerald or rose)
    const gx1 = w * 0.84;
    const gy1 = h * 0.14;
    const gRad1 = w * 0.54;
    const gRad1Sq = gRad1 * gRad1;
    const gRad1SqInv = 1 / gRad1Sq;
    const gr1 = isPositive ? 16 : 244;
    const gg1 = isPositive ? 185 : 63;
    const gb1 = isPositive ? 129 : 94;

    // Ambient radial glow bottom-left (blue)
    const gx2 = w * 0.10;
    const gy2 = h * 0.92;
    const gRad2 = w * 0.46;
    const gRad2Sq = gRad2 * gRad2;
    const gRad2SqInv = 1 / gRad2Sq;
    const gr2 = 59, gg2 = 130, gb2 = 246;

    const invW = 1 / w;
    const invH = 1 / h;

    for (let y = 0; y < h; y++) {
      const ty = y * invH;
      const dy1 = y - gy1;
      const dy2 = y - gy2;
      const dy1Sq = dy1 * dy1;
      const dy2Sq = dy2 * dy2;
      const isGridY = y % 48 === 0;
      const gridAlpha = Math.max(0, 0.045 * (1 - ty * 0.85));

      let idx = y * w * 3;
      for (let x = 0; x < w; x++) {
        const t = (x * invW + ty) * 0.5;
        let r = r0 + (r1 - r0) * t;
        let g = g0 + (g1 - g0) * t;
        let b = b0 + (b1 - b0) * t;

        const dx1 = x - gx1;
        const d1Sq = dx1 * dx1 + dy1Sq;
        if (d1Sq < gRad1Sq) {
          const f1 = 1 - d1Sq * gRad1SqInv;
          const a1 = f1 * f1 * 0.19;
          r += (gr1 - r) * a1;
          g += (gg1 - g) * a1;
          b += (gb1 - b) * a1;
        }

        const dx2 = x - gx2;
        const d2Sq = dx2 * dx2 + dy2Sq;
        if (d2Sq < gRad2Sq) {
          const f2 = 1 - d2Sq * gRad2SqInv;
          const a2 = f2 * f2 * 0.16;
          r += (gr2 - r) * a2;
          g += (gg2 - g) * a2;
          b += (gb2 - b) * a2;
        }

        if (isGridY || x % 48 === 0) {
          r += (148 - r) * gridAlpha;
          g += (163 - g) * gridAlpha;
          b += (184 - b) * gridAlpha;
        }

        buf[idx++] = (r + 0.5) | 0;
        buf[idx++] = (g + 0.5) | 0;
        buf[idx++] = (b + 0.5) | 0;
      }
    }

    cachedBackgrounds[key] = new Uint8Array(buf);
  }

  /**
   * Anti-aliased rounded rectangle using exact box SDF with clamped fast interior scanlines.
   */
  drawRoundedRect(
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
    fillColor: Rgb | null,
    fillAlpha = 1,
    strokeColor: Rgb | null = null,
    strokeAlpha = 0.2,
    strokeWidth = 1
  ) {
    if (w <= 0 || h <= 0) return;
    const r = Math.min(radius, w / 2, h / 2);
    const cx = x + w / 2;
    const cy = y + h / 2;
    const hx = w / 2 - r;
    const hy = h / 2 - r;

    const minX = Math.max(0, Math.floor(x - 1));
    const maxX = Math.min(this.width - 1, Math.ceil(x + w + 1));
    const minY = Math.max(0, Math.floor(y - 1));
    const maxY = Math.min(this.height - 1, Math.ceil(y + h + 1));
    if (minX > maxX || minY > maxY) return;

    const inset = strokeWidth + 1.5;
    const innerMinX = Math.max(minX, Math.ceil(x + Math.max(r, inset)));
    const innerMaxX = Math.min(maxX, Math.floor(x + w - Math.max(r, inset)));
    const innerMinY = Math.max(minY, Math.ceil(y + inset));
    const innerMaxY = Math.min(maxY, Math.floor(y + h - inset));

    const buf = this.rgb;
    const surfW = this.width;

    for (let py = minY; py <= maxY; py++) {
      const inFastY = py >= innerMinY && py <= innerMaxY && innerMaxX >= innerMinX;
      const qy = Math.abs(py + 0.5 - cy) - hy;
      const qyPos = qy > 0 ? qy : 0;

      for (let px = minX; px <= maxX; px++) {
        if (inFastY && px >= innerMinX && px <= innerMaxX) {
          if (fillColor) {
            const inv = 1 - fillAlpha;
            const fr = fillColor[0] * fillAlpha;
            const fg = fillColor[1] * fillAlpha;
            const fb = fillColor[2] * fillAlpha;
            let idx = (py * surfW + px) * 3;
            for (; px <= innerMaxX; px++) {
              buf[idx] = (buf[idx] * inv + fr + 0.5) | 0;
              buf[idx + 1] = (buf[idx + 1] * inv + fg + 0.5) | 0;
              buf[idx + 2] = (buf[idx + 2] * inv + fb + 0.5) | 0;
              idx += 3;
            }
            px--; // compensate for outer loop increment
          } else {
            px = innerMaxX;
          }
          continue;
        }

        const qx = Math.abs(px + 0.5 - cx) - hx;
        const qxPos = qx > 0 ? qx : 0;
        const dist =
          Math.sqrt(qxPos * qxPos + qyPos * qyPos) + Math.min(Math.max(qx, qy), 0) - r;

        if (fillColor && dist < 0.5) {
          const cov = dist <= -0.5 ? 1 : 0.5 - dist;
          this.blendPixel(px, py, fillColor, cov * fillAlpha);
        }

        if (strokeColor && strokeWidth > 0) {
          const borderDist = Math.abs(dist + strokeWidth * 0.5) - strokeWidth * 0.5;
          if (borderDist < 0.5) {
            const cov = borderDist <= -0.5 ? 1 : 0.5 - borderDist;
            this.blendPixel(px, py, strokeColor, cov * strokeAlpha);
          }
        }
      }
    }
  }

  fillCircle(cx: number, cy: number, radius: number, color: Rgb, alpha = 1) {
    const minX = Math.max(0, Math.floor(cx - radius - 1));
    const maxX = Math.min(this.width - 1, Math.ceil(cx + radius + 1));
    const minY = Math.max(0, Math.floor(cy - radius - 1));
    const maxY = Math.min(this.height - 1, Math.ceil(cy + radius + 1));
    const maxDistSq = (radius + 0.5) * (radius + 0.5);

    for (let py = minY; py <= maxY; py++) {
      const dy = py + 0.5 - cy;
      const dySq = dy * dy;
      for (let px = minX; px <= maxX; px++) {
        const dx = px + 0.5 - cx;
        const dSq = dx * dx + dySq;
        if (dSq >= maxDistSq) continue;
        const d = Math.sqrt(dSq) - radius;
        const cov = d <= -0.5 ? 1 : 0.5 - d;
        this.blendPixel(px, py, color, cov * alpha);
      }
    }
  }

  drawHLine(
    x0: number,
    x1: number,
    y: number,
    color: Rgb,
    alpha: number,
    dashed = false
  ) {
    const iy = Math.round(y);
    if (iy < 0 || iy >= this.height) return;
    const start = Math.max(0, Math.round(Math.min(x0, x1)));
    const end = Math.min(this.width - 1, Math.round(Math.max(x0, x1)));
    for (let x = start; x <= end; x++) {
      if (dashed && ((x - start) % 10 >= 5)) continue;
      this.blendPixel(x, iy, color, alpha);
    }
  }

  /**
   * Anti-aliased line segment with round caps via distance-to-segment SDF
   * and squared-distance early-out.
   */
  drawSegment(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    thickness: number,
    color: Rgb,
    alpha = 1
  ) {
    const half = thickness * 0.5;
    const outer = half + 0.5;
    const outerSq = outer * outer;
    const inner = Math.max(0, half - 0.5);
    const innerSq = inner * inner;

    const pad = half + 1.5;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1) - pad));
    const maxX = Math.min(this.width - 1, Math.ceil(Math.max(x0, x1) + pad));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1) - pad));
    const maxY = Math.min(this.height - 1, Math.ceil(Math.max(y0, y1) + pad));

    const vx = x1 - x0;
    const vy = y1 - y0;
    const lenSq = vx * vx + vy * vy;
    const invLenSq = lenSq > 1e-6 ? 1 / lenSq : 0;

    for (let py = minY; py <= maxY; py++) {
      const wy = py + 0.5 - y0;
      for (let px = minX; px <= maxX; px++) {
        const wx = px + 0.5 - x0;
        let t = invLenSq > 0 ? (wx * vx + wy * vy) * invLenSq : 0;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const dx = wx - vx * t;
        const dy = wy - vy * t;
        const dSq = dx * dx + dy * dy;
        if (dSq >= outerSq) continue;
        const cov = dSq <= innerSq ? 1 : outer - Math.sqrt(dSq);
        this.blendPixel(px, py, color, cov * alpha);
      }
    }
  }

  measureText(font: DecodedOgFont, text: string): number {
    let w = 0;
    const fallback = font.glyphs['?'] ?? font.glyphs[' '];
    for (const ch of text) {
      const g = font.glyphs[ch] ?? fallback;
      if (g) w += g[0];
    }
    return w;
  }

  truncateText(font: DecodedOgFont, text: string, maxWidth: number): string {
    if (this.measureText(font, text) <= maxWidth) return text;
    const ellipsis = '…';
    const ellW = this.measureText(font, ellipsis);
    let out = '';
    let w = 0;
    const fallback = font.glyphs['?'] ?? font.glyphs[' '];
    for (const ch of text) {
      const g = font.glyphs[ch] ?? fallback;
      const adv = g ? g[0] : 0;
      if (w + adv + ellW > maxWidth) break;
      out += ch;
      w += adv;
    }
    return out + ellipsis;
  }

  /**
   * Draws anti-aliased text anchored at baselineY.
   */
  drawText(
    font: DecodedOgFont,
    text: string,
    x: number,
    baselineY: number,
    color: Rgb,
    align: 'left' | 'right' | 'center' = 'left',
    alpha = 1
  ): number {
    const totalWidth = this.measureText(font, text);
    let cursorX =
      align === 'right' ? x - totalWidth : align === 'center' ? x - totalWidth / 2 : x;

    const fallback = font.glyphs['?'] ?? font.glyphs[' '];
    const src = font.alpha;

    for (const ch of text) {
      const g = font.glyphs[ch] ?? fallback;
      if (!g) continue;
      const [advance, xOff, yOff, gw, gh, byteOffset] = g;
      if (gw > 0 && gh > 0) {
        const startX = Math.round(cursorX + xOff);
        const startY = Math.round(baselineY + yOff);
        for (let gy = 0; gy < gh; gy++) {
          const py = startY + gy;
          if (py < 0 || py >= this.height) continue;
          const rowOff = byteOffset + gy * gw;
          for (let gx = 0; gx < gw; gx++) {
            const aByte = src[rowOff + gx];
            if (aByte === 0) continue;
            this.blendPixel(startX + gx, py, color, (aByte / 255) * alpha);
          }
        }
      }
      cursorX += advance;
    }

    return totalWidth;
  }
}

function drawChart(
  surface: PixelSurface,
  fonts: Record<OgFontId, DecodedOgFont>,
  summary: OgPortfolioSummary,
  x: number,
  y: number,
  w: number,
  h: number,
  accentColor: Rgb
) {
  surface.drawRoundedRect(x, y, w, h, 18, COLOR_CARD_BG, 0.72, COLOR_CARD_BORDER, 0.2, 1);

  const padX = 24;
  const headerY = y + 32;
  surface.drawText(fonts.small, 'Stopa zwrotu w czasie (%)', x + padX, headerY, COLOR_TEXT_MUTED);

  const pts =
    summary.curve.length >= 2
      ? summary.curve
      : [0, summary.totalReturnPct];

  let minVal = Math.min(0, ...pts);
  let maxVal = Math.max(0, ...pts);
  if (Math.abs(maxVal - minVal) < 0.5) {
    minVal -= 2;
    maxVal += 2;
  }
  const padRange = (maxVal - minVal) * 0.10;
  minVal -= padRange;
  maxVal += padRange;
  const valSpan = maxVal - minVal;

  const rangeLabel = `${formatOgPercentPl(Math.min(...pts), 1)}  –  ${formatOgPercentPl(
    Math.max(...pts),
    1
  )}`;
  surface.drawText(
    fonts.small,
    rangeLabel,
    x + w - padX,
    headerY,
    COLOR_TEXT_SECONDARY,
    'right'
  );

  // Pre-format Y-axis ticks to size plotX dynamically without bleeding past left border
  const gridSteps = 3;
  const yTicks: { val: number; label: string }[] = [];
  let maxLabelW = 0;
  for (let i = 0; i <= gridSteps; i++) {
    const val = maxVal - (valSpan * i) / gridSteps;
    const label = formatCompactYAxisPct(val, valSpan);
    const lw = surface.measureText(fonts.small, label);
    if (lw > maxLabelW) maxLabelW = lw;
    yTicks.push({ val, label });
  }

  const leftMargin = Math.max(76, Math.min(110, Math.ceil(maxLabelW + 28)));
  const plotX = x + leftMargin;
  const plotY = y + 54;
  const plotW = w - leftMargin - 26;
  const plotH = h - 54 - 44;

  const toX = (idx: number) =>
    plotX + (pts.length === 1 ? plotW / 2 : (idx / (pts.length - 1)) * plotW);
  const toY = (val: number) =>
    plotY + ((maxVal - val) / valSpan) * plotH;

  // Horizontal grid lines + Y labels
  for (const tick of yTicks) {
    const gy = toY(tick.val);
    surface.drawHLine(plotX, plotX + plotW, gy, COLOR_TEXT_MUTED, 0.14);
    surface.drawText(
      fonts.small,
      tick.label,
      plotX - 10,
      gy + 5,
      COLOR_TEXT_MUTED,
      'right'
    );
  }

  // Zero reference line (dashed)
  const zeroY = toY(0);
  if (zeroY >= plotY && zeroY <= plotY + plotH) {
    surface.drawHLine(plotX, plotX + plotW, zeroY, COLOR_TEXT_MUTED, 0.45, true);
  }

  // Screen coordinates of curve
  const coords = pts.map((v, idx) => ({ x: toX(idx), y: toY(v) }));

  // Seamless vertical gradient area fill under curve (each x column drawn exactly once)
  const baseFillY = Math.round(plotY + plotH);
  const startPx = Math.max(0, Math.round(coords[0].x));
  const endPx = Math.min(surface.width - 1, Math.round(coords[coords.length - 1].x));
  let seg = 0;
  for (let px = startPx; px <= endPx; px++) {
    while (seg < coords.length - 2 && px > coords[seg + 1].x) {
      seg++;
    }
    const p0 = coords[seg];
    const p1 = coords[seg + 1];
    const dx = p1.x - p0.x;
    const t = dx > 1e-6 ? Math.max(0, Math.min(1, (px - p0.x) / dx)) : 0;
    const curveY = p0.y + (p1.y - p0.y) * t;
    const yTop = Math.max(Math.round(plotY), Math.floor(curveY));
    const span = Math.max(1, baseFillY - yTop);
    for (let py = yTop; py <= baseFillY; py++) {
      const fade = 1 - (py - yTop) / span;
      surface.blendPixel(px, py, accentColor, 0.24 * fade * fade);
    }
  }

  // Anti-aliased curve polyline
  for (let i = 0; i < coords.length - 1; i++) {
    surface.drawSegment(
      coords[i].x,
      coords[i].y,
      coords[i + 1].x,
      coords[i + 1].y,
      3.5,
      accentColor,
      1
    );
  }

  // Endpoint highlight marker
  const last = coords[coords.length - 1];
  surface.fillCircle(last.x, last.y, 9, accentColor, 0.25);
  surface.fillCircle(last.x, last.y, 5.5, COLOR_CARD_INNER, 1);
  surface.fillCircle(last.x, last.y, 3.8, accentColor, 1);

  // X-axis date labels
  const dateY = y + h - 15;
  if (summary.startDate) {
    surface.drawText(
      fonts.small,
      formatOgDatePl(summary.startDate),
      plotX,
      dateY,
      COLOR_TEXT_MUTED,
      'left'
    );
  }
  if (summary.endDate && summary.endDate !== summary.startDate) {
    surface.drawText(
      fonts.small,
      formatOgDatePl(summary.endDate),
      plotX + plotW,
      dateY,
      COLOR_TEXT_MUTED,
      'right'
    );
  }
}

function drawSidebar(
  surface: PixelSurface,
  fonts: Record<OgFontId, DecodedOgFont>,
  summary: OgPortfolioSummary,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const kpiH = 128;
  const gap = 14;
  const halfW = (w - gap) / 2;
  const tileInnerW = halfW - 34;

  // Tile 1: Unrealized return or Currency
  surface.drawRoundedRect(x, y, halfW, kpiH, 16, COLOR_CARD_BG, 0.72, COLOR_CARD_BORDER, 0.2, 1);
  if (summary.unrealizedReturnPct !== null) {
    surface.drawText(fonts.small, 'OTWARTE POZYCJE', x + 18, y + 30, COLOR_TEXT_MUTED);
    const uColor = summary.unrealizedReturnPct >= 0 ? COLOR_POSITIVE : COLOR_NEGATIVE;
    const uText = formatOgPercentPl(summary.unrealizedReturnPct, 1);
    const uFont = surface.measureText(fonts.stat, uText) <= tileInnerW ? fonts.stat : fonts.body;
    surface.drawText(
      uFont,
      surface.truncateText(uFont, uText, tileInnerW),
      x + 18,
      y + 72,
      uColor
    );
    const activeLabel = `${summary.activeAssetsCount} ${pluralizePl(
      summary.activeAssetsCount,
      'aktywo',
      'aktywa',
      'aktywów'
    )}`;
    surface.drawText(fonts.small, activeLabel, x + 18, y + 104, COLOR_TEXT_SECONDARY);
  } else {
    surface.drawText(fonts.small, 'WALUTA RAPORTU', x + 18, y + 30, COLOR_TEXT_MUTED);
    surface.drawText(fonts.stat, summary.currency, x + 18, y + 72, COLOR_TEXT_PRIMARY);
    surface.drawText(fonts.small, 'Analiza w %', x + 18, y + 104, COLOR_TEXT_SECONDARY);
  }

  // Tile 2: Horizon / Trades
  const tile2X = x + halfW + gap;
  surface.drawRoundedRect(
    tile2X,
    y,
    halfW,
    kpiH,
    16,
    COLOR_CARD_BG,
    0.72,
    COLOR_CARD_BORDER,
    0.2,
    1
  );
  const duration = formatOgDurationPl(summary.startDate, summary.endDate) || 'Raport XTB';
  surface.drawText(fonts.small, 'HORYZONT', tile2X + 18, y + 30, COLOR_TEXT_MUTED);
  const dFont = surface.measureText(fonts.stat, duration) <= tileInnerW ? fonts.stat : fonts.body;
  surface.drawText(
    dFont,
    surface.truncateText(dFont, duration, tileInnerW),
    tile2X + 18,
    y + 72,
    COLOR_TEXT_PRIMARY
  );
  const tradesWord = pluralizePl(summary.tradeCount, 'transakcja', 'transakcje', 'transakcji');
  surface.drawText(
    fonts.small,
    `${summary.tradeCount} ${tradesWord}`,
    tile2X + 18,
    y + 104,
    COLOR_TEXT_SECONDARY
  );

  // Bottom card: Top Holdings breakdown
  const holdY = y + kpiH + 16;
  const holdH = h - kpiH - 16;
  surface.drawRoundedRect(
    x,
    holdY,
    w,
    holdH,
    16,
    COLOR_CARD_BG,
    0.72,
    COLOR_CARD_BORDER,
    0.2,
    1
  );

  surface.drawText(
    fonts.small,
    'SKŁAD PORTFELA (TOP POZYCJE)',
    x + 20,
    holdY + 32,
    COLOR_TEXT_MUTED
  );

  if (summary.holdings.length === 0) {
    surface.drawText(
      fonts.body,
      'Brak otwartych pozycji',
      x + 20,
      holdY + 96,
      COLOR_TEXT_SECONDARY
    );
    surface.drawText(
      fonts.small,
      'Otwórz link, aby zobaczyć historię',
      x + 20,
      holdY + 132,
      COLOR_TEXT_MUTED
    );
    surface.drawText(
      fonts.small,
      'transakcji i pełny wykres.',
      x + 20,
      holdY + 154,
      COLOR_TEXT_MUTED
    );
    return;
  }

  // Stacked allocation bar
  const barX = x + 20;
  const barY = holdY + 52;
  const barW = w - 40;
  const barH = 12;
  surface.drawRoundedRect(barX, barY, barW, barH, 6, COLOR_CARD_INNER, 0.9);

  let segX = barX;
  let usedPct = 0;
  summary.holdings.forEach((item, idx) => {
    const share = Math.max(0, Math.min(100 - usedPct, item.sharePct));
    usedPct += share;
    const segW = (share / 100) * barW;
    if (segW >= 2) {
      surface.drawRoundedRect(
        segX,
        barY,
        Math.max(4, segW - 2),
        barH,
        5,
        HOLDING_RGBS[idx % HOLDING_RGBS.length],
        1
      );
      segX += segW;
    }
  });
  if (usedPct < 98.5) {
    const remW = barX + barW - segX;
    if (remW >= 4) {
      surface.drawRoundedRect(segX, barY, remW, barH, 5, OTHER_RGB, 0.75);
    }
  }

  // Holdings rows
  const rowStartY = barY + 46;
  const rowStep = 48;
  summary.holdings.slice(0, 4).forEach((item, idx) => {
    const ry = rowStartY + idx * rowStep;
    const dotColor = HOLDING_RGBS[idx % HOLDING_RGBS.length];

    if (idx > 0) {
      surface.drawHLine(x + 20, x + w - 20, ry - 26, COLOR_TEXT_MUTED, 0.14);
    }

    surface.fillCircle(x + 26, ry - 5, 5, dotColor, 1);

    const shareStr = `${Math.round(item.sharePct)}%`;
    let rightReserved = 0;
    if (item.pnlPct !== null) {
      const pnlStr = formatOgPercentPl(item.pnlPct, 1);
      const pnlColor = item.pnlPct >= 0 ? COLOR_POSITIVE : COLOR_NEGATIVE;
      const pnlW = surface.drawText(fonts.body, pnlStr, x + w - 20, ry, pnlColor, 'right');
      const shareW = surface.drawText(
        fonts.small,
        shareStr,
        x + w - 20 - pnlW - 14,
        ry,
        COLOR_TEXT_MUTED,
        'right'
      );
      rightReserved = pnlW + shareW + 26;
    } else {
      rightReserved =
        surface.drawText(fonts.body, shareStr, x + w - 20, ry, COLOR_TEXT_SECONDARY, 'right') + 12;
    }

    const maxTickerW = Math.max(80, w - 60 - rightReserved);
    const labelText = surface.truncateText(fonts.body, item.ticker, maxTickerW);
    surface.drawText(fonts.body, labelText, x + 40, ry, COLOR_TEXT_PRIMARY);
  });
}

/**
 * Renders a 1200x630 PNG buffer representing the percentage-only portfolio summary.
 */
export async function renderPortfolioOgPng(
  summary: OgPortfolioSummary
): Promise<Uint8Array<ArrayBuffer>> {
  const fonts = await getDecodedFonts();
  const surface = new PixelSurface(OG_IMAGE_WIDTH, OG_IMAGE_HEIGHT);
  const isPositive = summary.totalReturnPct >= 0;
  const accentColor = isPositive ? COLOR_POSITIVE : COLOR_NEGATIVE;

  surface.fillBackground(isPositive);

  // Header
  const padX = 54;
  const headerY = 36;
  const badgeSize = 40;
  surface.drawRoundedRect(padX, headerY, badgeSize, badgeSize, 10, COLOR_BRAND_BG, 1);
  surface.drawText(
    fonts.title,
    'k',
    padX + badgeSize / 2 - 1,
    headerY + 29,
    COLOR_BRAND_TEXT,
    'center'
  );
  surface.fillCircle(padX + badgeSize - 9, headerY + 9, 3.5, COLOR_BRAND_DOT, 1);

  const brandX = padX + badgeSize + 14;
  const brandW = surface.drawText(
    fonts.title,
    'kiermana',
    brandX,
    headerY + 29,
    COLOR_TEXT_PRIMARY
  );
  surface.drawText(fonts.title, '.pl', brandX + brandW, headerY + 29, COLOR_BLUE_ACCENT);

  // Period pill on right
  const periodText =
    summary.startDate && summary.endDate
      ? summary.startDate === summary.endDate
        ? formatOgDatePl(summary.endDate)
        : `${formatOgDatePl(summary.startDate)} – ${formatOgDatePl(summary.endDate)}`
      : 'Udostępniony raport XTB';
  const durationText = formatOgDurationPl(summary.startDate, summary.endDate);
  const pillLabel = durationText ? `${periodText}  •  ${durationText}` : periodText;
  const pillTextW = surface.measureText(fonts.small, pillLabel);
  const pillW = Math.min(440, pillTextW + 32);
  const pillH = 34;
  const pillX = OG_IMAGE_WIDTH - padX - pillW;
  const pillY = headerY + 3;
  surface.drawRoundedRect(
    pillX,
    pillY,
    pillW,
    pillH,
    pillH / 2,
    COLOR_CARD_BG,
    0.78,
    COLOR_CARD_BORDER,
    0.22,
    1
  );
  surface.drawText(
    fonts.small,
    surface.truncateText(fonts.small, pillLabel, pillW - 24),
    pillX + pillW / 2,
    pillY + 22,
    COLOR_TEXT_SECONDARY,
    'center'
  );

  // Hero Return block (left top)
  const leftW = 696;
  const heroSubtitle = `CAŁKOWITA STOPA ZWROTU (${summary.currency})`;
  surface.drawText(fonts.small, heroSubtitle, padX, 114, COLOR_TEXT_MUTED);

  const heroPctText = formatOgPercentPl(summary.totalReturnPct, 1);
  const heroFits = surface.measureText(fonts.hero, heroPctText) <= leftW;
  const heroFont = heroFits ? fonts.hero : fonts.title;
  const heroW = surface.drawText(
    heroFont,
    surface.truncateText(heroFont, heroPctText, leftW),
    padX - 2,
    heroFits ? 198 : 178,
    accentColor
  );

  // Subtle percentage-only privacy pill next to hero return if it fits
  const privacyLabel = 'Tylko % (bez kwot)';
  const privW = surface.measureText(fonts.small, privacyLabel) + 26;
  if (heroW + 24 + privW <= leftW) {
    const px = padX + heroW + 22;
    const py = 152;
    surface.drawRoundedRect(
      px,
      py,
      privW,
      32,
      16,
      accentColor,
      0.13,
      accentColor,
      0.34,
      1
    );
    surface.drawText(fonts.small, privacyLabel, px + privW / 2, py + 21, accentColor, 'center');
  }

  // Chart card (left bottom)
  drawChart(surface, fonts, summary, padX, 224, leftW, 332, accentColor);

  // Right sidebar (KPIs + Holdings)
  const sideX = padX + leftW + 22;
  const sideW = OG_IMAGE_WIDTH - padX - sideX;
  drawSidebar(surface, fonts, summary, sideX, 100, sideW, 456);

  // Footer
  const footerLineY = 576;
  surface.drawHLine(padX, OG_IMAGE_WIDTH - padX, footerLineY, COLOR_TEXT_MUTED, 0.16);
  surface.drawText(
    fonts.small,
    'kiermana.pl  •  Analiza portfela XTB',
    padX,
    604,
    COLOR_TEXT_MUTED
  );
  surface.drawText(
    fonts.small,
    'Otwórz pełny wykres',
    OG_IMAGE_WIDTH - padX,
    604,
    COLOR_TEXT_SECONDARY,
    'right'
  );

  return encodeRgbToPng(OG_IMAGE_WIDTH, OG_IMAGE_HEIGHT, surface.rgb);
}
