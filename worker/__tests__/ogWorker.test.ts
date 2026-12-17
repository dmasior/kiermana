import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import {
  buildDynamicOgMeta,
  buildOgPortfolioSummary,
  decodeOgSummary,
  encodeOgSummary,
  formatOgDurationPl,
  formatOgPercentPl,
  pluralizePl,
  type OgPortfolioSummary,
} from '../../shared/ogSummary';
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH, renderPortfolioOgPng } from '../ogRenderer';
import worker, { rewriteHtmlWithOgMeta, type Env } from '../index';

const INDEX_HTML = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');

function verifyValidPng(png: Uint8Array, expectedW = OG_IMAGE_WIDTH, expectedH = OG_IMAGE_HEIGHT) {
  expect(Buffer.from(png.subarray(0, 8)).toString('hex')).toBe('89504e470d0a1a0a');

  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let sawIend = false;
  const idatChunks: Uint8Array[] = [];

  while (offset < png.byteLength) {
    const length = view.getUint32(offset, false);
    const type = Buffer.from(png.subarray(offset + 4, offset + 8)).toString('ascii');
    const data = png.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      width = dv.getUint32(0, false);
      height = dv.getUint32(4, false);
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      sawIend = true;
    }
  }

  expect(width).toBe(expectedW);
  expect(height).toBe(expectedH);
  expect(sawIend).toBe(true);
  expect(idatChunks.length).toBeGreaterThan(0);

  // Verify zlib stream inflates cleanly to exact expected scanline size
  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  expect(inflated.byteLength).toBe(expectedH * (expectedW * 3 + 1));
}

function createMockEnv(): Env {
  const staticPng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
  return {
    ASSETS: {
      async fetch(input: Request | string | URL): Promise<Response> {
        const url = new URL(
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url
        );
        if (url.pathname === '/og-image.png') {
          return new Response(staticPng, {
            status: 200,
            headers: { 'Content-Type': 'image/png', 'X-Static-Fallback': '1' },
          });
        }
        return new Response(INDEX_HTML, {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=UTF-8',
            'Content-Encoding': 'gzip',
          },
        });
      },
    },
  };
}

describe('shared/ogSummary (strictly percentage-only codec)', () => {
  it('builds percentage-only summary, preserves final/min/max curve points, and leaks zero monetary figures', () => {
    const timeline = Array.from({ length: 120 }, (_, i) => ({
      date: `2026-${String(Math.floor(i / 28) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
      totalPnlPct: i === 40 ? -7.5 : i === 90 ? 44.2 : (i / 119) * 35.6,
    }));

    const summary = buildOgPortfolioSummary({
      displayCurrency: 'PLN',
      totalPnlPct: 35.64,
      unrealizedPnlPct: 38.12,
      cashBalanceDisplay: 12345.67,
      tradeCount: 19,
      timeline,
      assets: [
        { ticker: 'SXR8.DE', currentVolume: 98.765, marketValueDisplay: 456789.12, unrealizedPnlPct: 29.4 },
        { ticker: 'NVDA.US', currentVolume: 54.321, marketValueDisplay: 234567.89, unrealizedPnlPct: 68.7 },
        { ticker: 'VWCE.DE', currentVolume: 33.21, marketValueDisplay: 111111.11, unrealizedPnlPct: 14.1 },
        { ticker: 'CNDX.UK', currentVolume: 12.34, marketValueDisplay: 55555.55, unrealizedPnlPct: 22.8 },
        { ticker: 'EXTRA.US', currentVolume: 5, marketValueDisplay: 10000, unrealizedPnlPct: 5.0 },
      ],
    });

    expect(summary.totalReturnPct).toBe(35.6);
    expect(summary.unrealizedReturnPct).toBe(38.1);
    expect(summary.currency).toBe('PLN');
    expect(summary.activeAssetsCount).toBe(5);
    expect(summary.holdings).toHaveLength(4);
    expect(summary.curve.length).toBeLessThanOrEqual(36);
    // Must strictly preserve first, last, global min, and global max
    expect(summary.curve[0]).toBe(0);
    expect(summary.curve[summary.curve.length - 1]).toBe(35.6);
    expect(summary.curve).toContain(-7.5);
    expect(summary.curve).toContain(44.2);

    const token = encodeOgSummary(summary);
    expect(token.startsWith('1.')).toBe(true);
    expect(token.length).toBeLessThan(350);

    const rawDecoded = Buffer.from(
      token.slice(2).replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    ).toString('utf8');
    expect(rawDecoded).not.toContain('456789');
    expect(rawDecoded).not.toContain('234567');
    expect(rawDecoded).not.toContain('12345');

    expect(decodeOgSummary(token)).toEqual(summary);
  });

  it('rejects malformed, whitespace-padded, extra-tuple, oversized, or hostile tokens cleanly', () => {
    expect(decodeOgSummary(null)).toBeNull();
    expect(decodeOgSummary('')).toBeNull();
    expect(decodeOgSummary('2.abc')).toBeNull();
    expect(decodeOgSummary('1.!!!invalid!!!')).toBeNull();
    expect(decodeOgSummary('1.' + 'a'.repeat(1200))).toBeNull();

    const valid = encodeOgSummary({
      totalReturnPct: 10,
      unrealizedReturnPct: null,
      currency: 'USD',
      startDate: '2026-01-01',
      endDate: '2026-12-17',
      tradeCount: 1,
      activeAssetsCount: 1,
      curve: [0, 10],
      holdings: [],
    });
    // Rejects whitespace padding (prevents cache-busting / HTML bloat)
    expect(decodeOgSummary(` ${valid} `)).toBeNull();
    expect(decodeOgSummary(' '.repeat(5000) + valid)).toBeNull();

    // Rejects extra tuple elements
    const extraTuple = Buffer.from(
      JSON.stringify([100, null, 'USD', '', '', 0, 0, [], [], 'extra'])
    ).toString('base64url');
    expect(decodeOgSummary(`1.${extraTuple}`)).toBeNull();

    // Sanitizes currency, impossible calendar date, inverted dates, and hostile ticker
    const malicious = Buffer.from(
      JSON.stringify([
        150,
        null,
        '<script>USD',
        '20260231', // impossible Feb 31
        '20250101',
        5,
        1,
        [0, 150],
        [['<img src=x>SXR8.DE', 1000, 150]],
      ])
    ).toString('base64url');
    const decoded = decodeOgSummary(`1.${malicious}`);
    expect(decoded).not.toBeNull();
    expect(decoded?.currency).toBe('PLN');
    expect(decoded?.startDate).toBe('');
    expect(decoded?.holdings[0]?.ticker).not.toMatch(/[<>"]/);

    // Rejects inverted date ranges
    const inverted = Buffer.from(
      JSON.stringify([100, null, 'USD', '20261217', '20240101', 1, 1, [0, 100], []])
    ).toString('base64url');
    const decInv = decodeOgSummary(`1.${inverted}`);
    expect(decInv?.startDate).toBe('');
    expect(decInv?.endDate).toBe('');
  });

  it('handles NaN/Infinity inputs, -0% formatting, and Polish pluralization properly', () => {
    const summary = buildOgPortfolioSummary({
      displayCurrency: 'eur',
      totalPnlPct: Number.NaN,
      unrealizedPnlPct: Number.POSITIVE_INFINITY,
      cashBalanceDisplay: Number.NaN,
      tradeCount: Number.NaN,
      timeline: [{ date: '2026-01-01', totalPnlPct: Number.NaN }],
      assets: [
        { ticker: 'VWCE.DE', currentVolume: 10, marketValueDisplay: 1000, unrealizedPnlPct: 12 },
      ],
    });
    expect(summary.totalReturnPct).toBe(0);
    expect(summary.unrealizedReturnPct).toBeNull();
    expect(summary.tradeCount).toBe(0);
    expect(summary.holdings).toHaveLength(1);
    expect(decodeOgSummary(encodeOgSummary(summary))).toEqual(summary);

    // No -0% or +0%
    expect(formatOgPercentPl(-0.3, 0)).toBe('0%');
    expect(formatOgPercentPl(0.2, 0)).toBe('0%');
    expect(formatOgPercentPl(-0.02, 1)).toBe('0,0%');
    expect(formatOgPercentPl(12.34, 1)).toBe('+12,3%');
    expect(formatOgPercentPl(-5.67, 1)).toBe('-5,7%');

    // Polish pluralization rules
    expect(pluralizePl(1, 'aktywo', 'aktywa', 'aktywów')).toBe('aktywo');
    expect(pluralizePl(2, 'aktywo', 'aktywa', 'aktywów')).toBe('aktywa');
    expect(pluralizePl(12, 'aktywo', 'aktywa', 'aktywów')).toBe('aktywów');
    expect(pluralizePl(22, 'aktywo', 'aktywa', 'aktywów')).toBe('aktywa');
    expect(pluralizePl(25, 'aktywo', 'aktywa', 'aktywów')).toBe('aktywów');
    expect(formatOgDurationPl('2004-01-01', '2026-01-01')).toBe('22 lata');
  });
});

describe('worker/ogRenderer (pure-TS 1200x630 PNG generation)', () => {
  it('renders valid zlib-verified 1200x630 PNG across positive, negative, extreme, and empty portfolios', async () => {
    const cases: OgPortfolioSummary[] = [
      {
        totalReturnPct: 38.4,
        unrealizedReturnPct: 41.2,
        currency: 'PLN',
        startDate: '2025-03-01',
        endDate: '2026-12-17',
        tradeCount: 24,
        activeAssetsCount: 3,
        curve: [0, 4.2, -1.5, 12.8, 25.0, 38.4],
        holdings: [
          { ticker: 'SXR8.DE', sharePct: 50, pnlPct: 32.1 },
          { ticker: 'VWCE.DE', sharePct: 30, pnlPct: 24.5 },
          { ticker: 'NVDA.US', sharePct: 20, pnlPct: 78.3 },
        ],
      },
      {
        totalReturnPct: -14.2,
        unrealizedReturnPct: -14.2,
        currency: 'USD',
        startDate: '2026-01-10',
        endDate: '2026-12-17',
        tradeCount: 4,
        activeAssetsCount: 1,
        curve: [0, 2.0, -5.5, -14.2],
        holdings: [{ ticker: 'TSLA.US', sharePct: 100, pnlPct: -14.2 }],
      },
      {
        totalReturnPct: 100000,
        unrealizedReturnPct: 99999.9,
        currency: 'USD',
        startDate: '2004-01-01',
        endDate: '2026-12-17',
        tradeCount: 22,
        activeAssetsCount: 22,
        curve: [0, 5000, 25000, 100000],
        holdings: [{ ticker: 'VERYLONGTICKER', sharePct: 100, pnlPct: 99999.9 }],
      },
      {
        totalReturnPct: 0,
        unrealizedReturnPct: null,
        currency: 'EUR',
        startDate: '',
        endDate: '',
        tradeCount: 0,
        activeAssetsCount: 0,
        curve: [],
        holdings: [],
      },
    ];

    for (const summary of cases) {
      const png = await renderPortfolioOgPng(summary);
      expect(png.byteLength).toBeGreaterThan(20_000);
      verifyValidPng(png);
    }
  });
});

describe('worker/index (Cloudflare Worker routes, caching, & meta rewriting)', () => {
  const sampleSummary: OgPortfolioSummary = {
    totalReturnPct: 27.5,
    unrealizedReturnPct: 30.1,
    currency: 'PLN',
    startDate: '2025-06-01',
    endDate: '2026-12-17',
    tradeCount: 12,
    activeAssetsCount: 2,
    curve: [0, 5, 11, 19, 27.5],
    holdings: [
      { ticker: 'SXR8.DE', sharePct: 60, pnlPct: 25.4 },
      { ticker: 'NVDA.US', sharePct: 40, pnlPct: 38.2 },
    ],
  };
  const validToken = encodeOgSummary(sampleSummary);

  it('passes through homepage untouched when ?og is absent', async () => {
    const env = createMockEnv();
    const resp = await worker.fetch(new Request('https://kiermana.pl/'), env);
    expect(resp.status).toBe(200);
    const html = await resp.text();
    expect(html).toContain('content="https://kiermana.pl/og-image.png"');
    expect(html).toContain('content="index, follow"');
  });

  it('rewrites OG, Twitter, title, and robots tags using canonical token with must-revalidate', async () => {
    const env = createMockEnv();
    // Non-canonical JSON with spaces & hyphenated dates
    const nonCanonical =
      '1.' +
      Buffer.from(
        JSON.stringify(
          [275, 301, 'PLN', '2025-06-01', '2026-12-17', 12, 2, [0, 50, 110, 190, 275], [['SXR8.DE', 600, 254], ['NVDA.US', 400, 382]]],
          null,
          2
        )
      ).toString('base64url');
    const url = `https://kiermana.pl/?og=${encodeURIComponent(nonCanonical)}`;
    const resp = await worker.fetch(new Request(url), env);

    expect(resp.status).toBe(200);
    expect(resp.headers.get('Cache-Control')).toBe('public, max-age=0, must-revalidate');
    expect(resp.headers.get('Content-Encoding')).toBeNull();
    expect(resp.headers.get('X-Robots-Tag')).toBe('noindex, follow');
    const html = await resp.text();

    expect(html).toContain('<title>Portfel +27,5% (PLN) • kiermana.pl</title>');
    expect(html).toContain(
      `content="https://kiermana.pl/og.png?d=${encodeURIComponent(validToken)}"`
    );
    expect(html).toContain('name="robots" content="noindex, follow"');
    expect(html).toContain('<link rel="canonical" href="https://kiermana.pl/" />');
  });

  it('falls back to default HTML when ?og is invalid', async () => {
    const env = createMockEnv();
    const resp = await worker.fetch(new Request('https://kiermana.pl/?og=bad-token'), env);
    const html = await resp.text();
    expect(html).toContain('content="https://kiermana.pl/og-image.png"');
  });

  it('serves dynamic PNG on /og.png, handles HEAD/405, and caches by canonical key', async () => {
    const env = createMockEnv();

    // 405 with Allow header on POST
    const postResp = await worker.fetch(
      new Request(`https://kiermana.pl/og.png?d=${encodeURIComponent(validToken)}`, {
        method: 'POST',
      }),
      env
    );
    expect(postResp.status).toBe(405);
    expect(postResp.headers.get('Allow')).toBe('GET, HEAD');

    // Mock caches.default storing serialized bytes + headers like real edge Cache API
    const cacheStore = new Map<string, { body: Uint8Array; status: number; headers: [string, string][] }>();
    const mockCache = {
      match: vi.fn(async (req: Request) => {
        const hit = cacheStore.get(req.url);
        if (!hit) return undefined;
        return new Response(new Uint8Array(hit.body), {
          status: hit.status,
          headers: hit.headers,
        });
      }),
      put: vi.fn(async (req: Request, res: Response) => {
        const buf = new Uint8Array(await res.arrayBuffer());
        cacheStore.set(req.url, {
          body: buf,
          status: res.status,
          headers: Array.from(res.headers.entries()),
        });
      }),
    };
    const origCaches = (globalThis as { caches?: unknown }).caches;
    (globalThis as { caches?: unknown }).caches = { default: mockCache };

    try {
      const waited: Promise<unknown>[] = [];
      const ctx = { waitUntil: (p: Promise<unknown>) => waited.push(p) };

      const resp = await worker.fetch(
        new Request(`https://kiermana.pl/og.png?d=${encodeURIComponent(validToken)}`),
        env,
        ctx
      );
      await Promise.all(waited);

      expect(resp.status).toBe(200);
      expect(resp.headers.get('Content-Type')).toBe('image/png');
      expect(resp.headers.get('Cache-Control')).toContain('immutable');
      expect(resp.headers.get('X-Robots-Tag')).toBe('noindex');
      expect(mockCache.put).toHaveBeenCalledTimes(1);

      const bytes = new Uint8Array(await resp.arrayBuffer());
      verifyValidPng(bytes);

      // Second request hits cache (even via HEAD)
      const headResp = await worker.fetch(
        new Request(`https://kiermana.pl/og.png?d=${encodeURIComponent(validToken)}`, {
          method: 'HEAD',
        }),
        env,
        ctx
      );
      expect(headResp.status).toBe(200);
      expect(headResp.headers.get('Content-Type')).toBe('image/png');
      expect((await headResp.arrayBuffer()).byteLength).toBe(0);
      expect(mockCache.match).toHaveBeenCalledTimes(2);
      expect(mockCache.put).toHaveBeenCalledTimes(1);
    } finally {
      (globalThis as { caches?: unknown }).caches = origCaches;
    }
  });

  it('falls back to static /og-image.png on invalid /og.png (GET and HEAD)', async () => {
    const env = createMockEnv();
    const getResp = await worker.fetch(new Request('https://kiermana.pl/og.png?d=broken'), env);
    expect(getResp.status).toBe(200);
    expect(getResp.headers.get('Content-Type')).toBe('image/png');
    expect(getResp.headers.get('X-Static-Fallback')).toBe('1');

    const headResp = await worker.fetch(
      new Request('https://kiermana.pl/og.png?d=broken', { method: 'HEAD' }),
      env
    );
    expect(headResp.status).toBe(200);
    expect((await headResp.arrayBuffer()).byteLength).toBe(0);
  });

  it('escapes HTML special chars AND resists $-pattern injection in rewriteHtmlWithOgMeta', () => {
    const meta = buildDynamicOgMeta(sampleSummary, 'https://kiermana.pl', validToken);
    const escaped = rewriteHtmlWithOgMeta(
      INDEX_HTML,
      {
        ...meta,
        title: "Test $' $& $` \"Quote\" & <Tag>",
        description: "Desc $' $1 \"1\" <script>",
      },
      'https://kiermana.pl/?og=abc'
    );
    expect(escaped).toContain(
      "<title>Test $' $&amp; $` \"Quote\" &amp; &lt;Tag&gt;</title>"
    );
    expect(escaped).toContain(
      'content="Desc $\' $1 &quot;1&quot; &lt;script&gt;"'
    );
    expect(escaped).not.toContain('<script>"');
  });
});
