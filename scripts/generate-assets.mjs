/**
 * Generates static brand/SEO assets and the pre-baked anti-aliased glyph atlas
 * used by the Cloudflare Worker dynamic OG PNG renderer.
 *
 * Run with: node scripts/generate-assets.mjs
 */
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from '@playwright/test';

function detectChromiumExecutable() {
  const pwCache = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  if (fsSync.existsSync(pwCache)) {
    const dirs = fsSync
      .readdirSync(pwCache)
      .filter((d) => d.startsWith('chromium_headless_shell-'))
      .sort()
      .reverse();
    for (const d of dirs) {
      const candidate = path.join(
        pwCache,
        d,
        'chrome-headless-shell-mac-arm64',
        'chrome-headless-shell'
      );
      if (fsSync.existsSync(candidate)) return candidate;
    }
  }
  const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (fsSync.existsSync(macChrome)) return macChrome;
  return undefined;
}

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, 'public');
const SHARED_DIR = path.join(ROOT, 'shared');

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <rect width="64" height="64" rx="14" fill="#0f172a"/>
  <path d="M21 16h7.5v17.2L40.4 22h9.2L36.5 34.4 50 49h-9.4L28.5 35.6V49H21V16z" fill="#f8fafc"/>
  <circle cx="48.5" cy="15.5" r="4.5" fill="#3b82f6"/>
</svg>
`;

function buildIcoFromPngs(pngEntries) {
  // Standard ICO header + PNG directory entries (supported by all modern browsers & OSes)
  const count = pngEntries.length;
  const headerSize = 6 + count * 16;
  const totalSize =
    headerSize + pngEntries.reduce((sum, item) => sum + item.data.length, 0);
  const out = Buffer.alloc(totalSize);

  out.writeUInt16LE(0, 0); // reserved
  out.writeUInt16LE(1, 2); // type: 1 = ICO
  out.writeUInt16LE(count, 4);

  let dataOffset = headerSize;
  pngEntries.forEach((entry, idx) => {
    const dirOffset = 6 + idx * 16;
    out.writeUInt8(entry.size >= 256 ? 0 : entry.size, dirOffset);
    out.writeUInt8(entry.size >= 256 ? 0 : entry.size, dirOffset + 1);
    out.writeUInt8(0, dirOffset + 2); // color palette
    out.writeUInt8(0, dirOffset + 3); // reserved
    out.writeUInt16LE(1, dirOffset + 4); // color planes
    out.writeUInt16LE(32, dirOffset + 6); // bits per pixel
    out.writeUInt32LE(entry.data.length, dirOffset + 8);
    out.writeUInt32LE(dataOffset, dirOffset + 12);

    entry.data.copy(out, dataOffset);
    dataOffset += entry.data.length;
  });

  return out;
}

const STATIC_OG_HTML = `<!doctype html>
<html lang="pl">
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1200px;
    height: 630px;
    overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    background: linear-gradient(135deg, #0b1120 0%, #0f172a 55%, #111c36 100%);
    color: #f8fafc;
    -webkit-font-smoothing: antialiased;
  }
  .canvas {
    position: relative;
    width: 1200px;
    height: 630px;
    padding: 52px 60px 44px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .glow-green {
    position: absolute;
    right: -120px;
    top: -140px;
    width: 680px;
    height: 680px;
    background: radial-gradient(circle, rgba(16, 185, 129, 0.20) 0%, rgba(16, 185, 129, 0) 68%);
    pointer-events: none;
  }
  .glow-blue {
    position: absolute;
    left: -140px;
    bottom: -180px;
    width: 640px;
    height: 640px;
    background: radial-gradient(circle, rgba(59, 130, 246, 0.22) 0%, rgba(59, 130, 246, 0) 68%);
    pointer-events: none;
  }
  .grid-overlay {
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(rgba(148, 163, 184, 0.045) 1px, transparent 1px),
      linear-gradient(90deg, rgba(148, 163, 184, 0.045) 1px, transparent 1px);
    background-size: 48px 48px;
    mask-image: linear-gradient(180deg, rgba(0,0,0,0.6), rgba(0,0,0,0.08));
    pointer-events: none;
  }
  .top {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .brand-mark {
    width: 44px;
    height: 44px;
    border-radius: 11px;
    background: #f8fafc;
    color: #0f172a;
    font-weight: 800;
    font-size: 26px;
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
  }
  .brand-mark::after {
    content: "";
    position: absolute;
    top: 7px;
    right: 7px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #2563eb;
  }
  .brand-name {
    font-size: 28px;
    font-weight: 700;
    letter-spacing: -0.025em;
  }
  .brand-name span {
    color: #60a5fa;
  }
  .oss-pill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 8px 16px;
    border-radius: 999px;
    background: rgba(30, 41, 59, 0.72);
    border: 1px solid rgba(148, 163, 184, 0.22);
    color: #cbd5e1;
    font-size: 15px;
    font-weight: 600;
  }
  .oss-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #34d399;
    box-shadow: 0 0 10px rgba(52, 211, 153, 0.8);
  }
  .main {
    position: relative;
    z-index: 2;
    display: grid;
    grid-template-columns: 1.12fr 0.88fr;
    gap: 44px;
    align-items: center;
    margin: 10px 0;
  }
  .headline {
    font-size: 52px;
    font-weight: 800;
    line-height: 1.08;
    letter-spacing: -0.03em;
    color: #f8fafc;
    margin-bottom: 18px;
  }
  .headline .accent {
    color: #34d399;
  }
  .subtitle {
    font-size: 21px;
    line-height: 1.45;
    color: #cbd5e1;
    margin-bottom: 28px;
    max-width: 560px;
  }
  .cta-row {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-bottom: 20px;
  }
  .cta-btn {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding: 13px 24px;
    border-radius: 12px;
    background: #34d399;
    color: #06281e;
    font-size: 18px;
    font-weight: 800;
    letter-spacing: -0.01em;
    box-shadow: 0 10px 28px rgba(52, 211, 153, 0.28);
  }
  .cta-note {
    font-size: 15px;
    font-weight: 600;
    color: #94a3b8;
  }
  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 7px 12px;
    border-radius: 9px;
    background: rgba(30, 41, 59, 0.65);
    border: 1px solid rgba(148, 163, 184, 0.18);
    font-size: 14px;
    font-weight: 600;
    color: #cbd5e1;
  }
  .pill strong {
    color: #60a5fa;
  }
  .card {
    background: rgba(15, 23, 42, 0.78);
    border: 1px solid rgba(148, 163, 184, 0.20);
    border-radius: 20px;
    padding: 26px;
    box-shadow: 0 24px 60px rgba(2, 6, 23, 0.55);
  }
  .card-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    margin-bottom: 14px;
  }
  .card-label {
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #94a3b8;
    margin-bottom: 4px;
  }
  .card-return {
    font-size: 46px;
    font-weight: 800;
    letter-spacing: -0.03em;
    color: #34d399;
    line-height: 1;
  }
  .card-badge {
    padding: 5px 10px;
    border-radius: 999px;
    background: rgba(16, 185, 129, 0.14);
    border: 1px solid rgba(52, 211, 153, 0.30);
    color: #6ee7b7;
    font-size: 12px;
    font-weight: 700;
  }
  .chart-wrap {
    background: rgba(30, 41, 59, 0.45);
    border: 1px solid rgba(148, 163, 184, 0.12);
    border-radius: 14px;
    padding: 14px 14px 10px;
    margin-bottom: 16px;
  }
  .holdings-bar {
    display: flex;
    height: 10px;
    border-radius: 999px;
    overflow: hidden;
    gap: 2px;
    margin-bottom: 12px;
  }
  .holdings-list {
    display: flex;
    justify-content: space-between;
    font-size: 13px;
    color: #cbd5e1;
    font-weight: 600;
  }
  .h-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .h-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
  }
  .footer {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-top: 1px solid rgba(148, 163, 184, 0.14);
    padding-top: 16px;
    font-size: 15px;
    color: #94a3b8;
    font-weight: 500;
  }
  .footer strong {
    color: #e2e8f0;
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="glow-green"></div>
    <div class="glow-blue"></div>
    <div class="grid-overlay"></div>

    <div class="top">
      <div class="brand">
        <div class="brand-mark">k</div>
        <div class="brand-name">kiermana<span>.pl</span></div>
      </div>
      <div class="oss-pill">
        <span class="oss-dot"></span>
        Open Source (MIT) • 100% lokalnie w przeglądarce
      </div>
    </div>

    <div class="main">
      <div>
        <h1 class="headline">
          Analiza portfela <span class="accent">XTB</span><br />z&nbsp;pliku XLSX
        </h1>
        <p class="subtitle">
          Wykres zysku, punkty DCA i kursy NBP — 100% lokalnie w&nbsp;przeglądarce.
        </p>
        <div class="cta-row">
          <div class="cta-btn">Sprawdź swój portfel →</div>
          <div class="cta-note">Za darmo • Bez konta</div>
        </div>
        <div class="pills">
          <div class="pill"><strong>XLSX</strong> Raport XTB</div>
          <div class="pill"><strong>NBP</strong> Kursy FX</div>
          <div class="pill"><strong>DCA</strong> Punkty zakupów</div>
        </div>
      </div>

      <div class="card">
        <div class="card-top">
          <div>
            <div class="card-label">Całkowita stopa zwrotu (PLN)</div>
            <div class="card-return">+38,4%</div>
          </div>
          <div class="card-badge">XTB • NBP FX</div>
        </div>

        <div class="chart-wrap">
          <svg viewBox="0 0 380 140" width="380" height="140" style="display:block;width:100%;height:auto;">
            <defs>
              <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#34d399" stop-opacity="0.34" />
                <stop offset="100%" stop-color="#34d399" stop-opacity="0.01" />
              </linearGradient>
            </defs>
            <line x1="0" y1="30" x2="380" y2="30" stroke="rgba(148,163,184,0.14)" stroke-width="1"/>
            <line x1="0" y1="70" x2="380" y2="70" stroke="rgba(148,163,184,0.14)" stroke-width="1"/>
            <line x1="0" y1="110" x2="380" y2="110" stroke="rgba(148,163,184,0.28)" stroke-dasharray="4 4" stroke-width="1"/>
            <path d="M 8 110 L 42 104 L 78 96 L 112 102 L 148 84 L 185 78 L 220 62 L 256 68 L 292 44 L 330 34 L 368 18 L 368 134 L 8 134 Z" fill="url(#areaGrad)"/>
            <path d="M 8 110 L 42 104 L 78 96 L 112 102 L 148 84 L 185 78 L 220 62 L 256 68 L 292 44 L 330 34 L 368 18" fill="none" stroke="#34d399" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
            <!-- DCA buy markers -->
            <circle cx="42" cy="104" r="4.5" fill="#60a5fa" stroke="#0f172a" stroke-width="2"/>
            <circle cx="112" cy="102" r="4.5" fill="#60a5fa" stroke="#0f172a" stroke-width="2"/>
            <circle cx="185" cy="78" r="4.5" fill="#60a5fa" stroke="#0f172a" stroke-width="2"/>
            <circle cx="256" cy="68" r="4.5" fill="#60a5fa" stroke="#0f172a" stroke-width="2"/>
            <circle cx="368" cy="18" r="6" fill="#34d399" stroke="#0f172a" stroke-width="2.5"/>
          </svg>
        </div>

        <div class="holdings-bar">
          <div style="width:46%;background:#3b82f6;"></div>
          <div style="width:29%;background:#10b981;"></div>
          <div style="width:17%;background:#f59e0b;"></div>
          <div style="width:8%;background:#64748b;"></div>
        </div>
        <div class="holdings-list">
          <span class="h-item"><span class="h-dot" style="background:#3b82f6;"></span>SXR8.DE 46%</span>
          <span class="h-item"><span class="h-dot" style="background:#10b981;"></span>VWCE.DE 29%</span>
          <span class="h-item"><span class="h-dot" style="background:#f59e0b;"></span>NVDA.US 17%</span>
        </div>
      </div>
    </div>

    <div class="footer">
      <div><strong>kiermana.pl</strong> — analiza raportów XTB</div>
      <div>github.com/dmasior/kiermana</div>
    </div>
  </div>
</body>
</html>`;

const FULL_CHARSET =
  ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~' +
  'ąćęłńóśźżĄĆĘŁŃÓŚŹŻ–—•…€£';

const HERO_CHARSET = '0123456789+-,.% ';

const FONT_SPECS = [
  { id: 'hero', weight: 800, size: 84, charset: HERO_CHARSET },
  { id: 'title', weight: 700, size: 28, charset: FULL_CHARSET },
  { id: 'stat', weight: 700, size: 25, charset: FULL_CHARSET },
  { id: 'body', weight: 600, size: 17, charset: FULL_CHARSET },
  { id: 'small', weight: 500, size: 14, charset: FULL_CHARSET },
];

async function generateFontAtlas(page) {
  const rawFonts = await page.evaluate((specs) => {
    const fontStack =
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Failed to create 2D context');

    const result = {};

    for (const spec of specs) {
      const fontCss = `${spec.weight} ${spec.size}px ${fontStack}`;
      ctx.font = fontCss;
      const sampleM = ctx.measureText('MĄg');
      const ascent = Math.ceil(sampleM.actualBoundingBoxAscent || spec.size * 0.78);
      const descent = Math.ceil(sampleM.actualBoundingBoxDescent || spec.size * 0.24);
      const lineHeight = Math.ceil(spec.size * 1.25);

      const glyphs = {};
      const allBytes = [];

      for (const ch of spec.charset) {
        ctx.font = fontCss;
        const metrics = ctx.measureText(ch);
        const advance = Math.round(metrics.width * 10) / 10;

        if (ch === ' ') {
          glyphs[ch] = [advance, 0, 0, 0, 0, 0];
          continue;
        }

        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.font = fontCss;
        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'alphabetic';
        ctx.textAlign = 'left';

        const drawX = 48;
        const drawY = 140;
        ctx.fillText(ch, drawX, drawY);

        const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let minX = canvas.width;
        let minY = canvas.height;
        let maxX = -1;
        let maxY = -1;

        for (let y = 0; y < canvas.height; y++) {
          const rowStart = y * canvas.width * 4;
          for (let x = 0; x < canvas.width; x++) {
            const a = img[rowStart + x * 4 + 3];
            if (a > 0) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }

        if (maxX < minX || maxY < minY) {
          glyphs[ch] = [advance, 0, 0, 0, 0, 0];
          continue;
        }

        const w = maxX - minX + 1;
        const h = maxY - minY + 1;
        const xOff = minX - drawX;
        const yOff = minY - drawY; // relative to baseline (negative = above baseline)
        const offset = allBytes.length;

        for (let y = minY; y <= maxY; y++) {
          const rowStart = y * canvas.width * 4;
          for (let x = minX; x <= maxX; x++) {
            allBytes.push(img[rowStart + x * 4 + 3]);
          }
        }

        glyphs[ch] = [advance, xOff, yOff, w, h, offset];
      }

      result[spec.id] = {
        size: spec.size,
        ascent,
        descent,
        lineHeight,
        glyphs,
        alphaBytes: allBytes,
      };
    }

    return result;
  }, FONT_SPECS);

  const packedFonts = {};
  let totalCompressed = 0;

  for (const [id, font] of Object.entries(rawFonts)) {
    const rawBuf = Buffer.from(font.alphaBytes);
    const deflated = zlib.deflateRawSync(rawBuf, { level: 9 });
    totalCompressed += deflated.length;
    packedFonts[id] = {
      size: font.size,
      ascent: font.ascent,
      descent: font.descent,
      lineHeight: font.lineHeight,
      glyphs: font.glyphs,
      alphaDeflateBase64: deflated.toString('base64'),
    };
  }

  console.log(
    `Baked OG font atlas: ${Object.keys(packedFonts).length} styles, ${(totalCompressed / 1024).toFixed(1)} KB deflated`
  );

  const tsContent = `// AUTO-GENERATED by scripts/generate-assets.mjs — do not edit manually.
// Anti-aliased alpha glyph atlas for crisp Polish + ASCII typography in Cloudflare Workers (zero WASM/deps).

export type OgFontId = 'hero' | 'title' | 'stat' | 'body' | 'small';

/** Tuple: [advanceWidth, xOffset, yOffsetFromBaseline, width, height, byteOffsetInAlphaBuffer] */
export type OgGlyphMetrics = readonly [number, number, number, number, number, number];

export interface PackedOgFont {
  readonly size: number;
  readonly ascent: number;
  readonly descent: number;
  readonly lineHeight: number;
  readonly glyphs: Readonly<Record<string, OgGlyphMetrics>>;
  readonly alphaDeflateBase64: string;
}

export const OG_FONT_ATLAS: Readonly<Record<OgFontId, PackedOgFont>> = ${JSON.stringify(
    packedFonts
  )} as const;
`;

  await fs.mkdir(SHARED_DIR, { recursive: true });
  await fs.writeFile(path.join(SHARED_DIR, 'ogFontAtlas.ts'), tsContent, 'utf8');
}

async function main() {
  await fs.mkdir(PUBLIC_DIR, { recursive: true });
  await fs.writeFile(path.join(PUBLIC_DIR, 'favicon.svg'), FAVICON_SVG, 'utf8');

  const executablePath = detectChromiumExecutable();
  const browser = await chromium.launch(executablePath ? { executablePath } : undefined);
  try {
    // 1. Static OG image (1200x630 PNG)
    const ogPage = await browser.newPage({
      viewport: { width: 1200, height: 630 },
      deviceScaleFactor: 1,
    });
    await ogPage.setContent(STATIC_OG_HTML, { waitUntil: 'load' });
    await ogPage.screenshot({
      path: path.join(PUBLIC_DIR, 'og-image.png'),
      type: 'png',
    });
    console.log('Generated public/og-image.png (1200x630)');

    // 2. Crisp raster favicons from favicon.svg
    const renderIconPng = async (size) => {
      const iconPage = await browser.newPage({
        viewport: { width: size, height: size },
        deviceScaleFactor: 1,
      });
      await iconPage.setContent(
        `<!doctype html><html><body style="margin:0;background:transparent;width:${size}px;height:${size}px;overflow:hidden;">${FAVICON_SVG.replace(
          'width="64" height="64"',
          `width="${size}" height="${size}"`
        )}</body></html>`
      );
      const buf = await iconPage.screenshot({
        type: 'png',
        omitBackground: true,
      });
      await iconPage.close();
      return buf;
    };

    const [png16, png32, png180, png192, png512] = await Promise.all([
      renderIconPng(16),
      renderIconPng(32),
      renderIconPng(180),
      renderIconPng(192),
      renderIconPng(512),
    ]);

    await fs.writeFile(path.join(PUBLIC_DIR, 'apple-touch-icon.png'), png180);
    await fs.writeFile(path.join(PUBLIC_DIR, 'icon-192.png'), png192);
    await fs.writeFile(path.join(PUBLIC_DIR, 'icon-512.png'), png512);
    await fs.writeFile(
      path.join(PUBLIC_DIR, 'favicon.ico'),
      buildIcoFromPngs([
        { size: 16, data: png16 },
        { size: 32, data: png32 },
      ])
    );
    console.log('Generated favicon.svg, favicon.ico, apple-touch-icon.png, icon-192.png, icon-512.png');

    // 3. Baked anti-aliased glyph atlas for dynamic Worker PNGs
    await generateFontAtlas(ogPage);
    await ogPage.close();
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
