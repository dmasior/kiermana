import {
  buildDynamicOgMeta,
  decodeOgSummary,
  encodeOgSummary,
  OG_QUERY_PARAM,
  type DynamicOgMeta,
} from '../shared/ogSummary';
import { renderPortfolioOgPng } from './ogRenderer';

export interface WorkerAssetsFetcher {
  fetch(input: Request | string | URL, init?: RequestInit): Promise<Response>;
}

export interface Env {
  ASSETS: WorkerAssetsFetcher;
}

export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function replaceMetaContent(
  html: string,
  attrName: 'name' | 'property',
  attrValue: string,
  newContent: string
): string {
  const escapedKey = attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedContent = escapeHtmlAttr(newContent);
  const re = new RegExp(
    `(<meta\\b[^>]*\\b${attrName}="${escapedKey}"[^>]*\\bcontent=")[^"]*(")`,
    'i'
  );
  if (re.test(html)) {
    return html.replace(re, (_m, p1: string, p2: string) => `${p1}${escapedContent}${p2}`);
  }
  const reReversed = new RegExp(
    `(<meta\\b[^>]*\\bcontent=")[^"]*("[^>]*\\b${attrName}="${escapedKey}"[^>]*>)`,
    'i'
  );
  if (reReversed.test(html)) {
    return html.replace(
      reReversed,
      (_m, p1: string, p2: string) => `${p1}${escapedContent}${p2}`
    );
  }
  return html;
}

/**
 * Rewrites SEO / Open Graph / Twitter meta tags in `index.html` for shared
 * portfolio links carrying `?og=...`. Keeps `<link rel="canonical">` pointing
 * at the clean root URL and marks dynamic preview URLs `noindex, follow` so
 * search engines do not index individual share links as duplicate pages.
 */
export function rewriteHtmlWithOgMeta(
  html: string,
  meta: DynamicOgMeta,
  ogPageUrl: string
): string {
  const safeTitle = escapeHtmlText(meta.title);
  let out = html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${safeTitle}</title>`);

  out = replaceMetaContent(out, 'name', 'description', meta.description);
  out = replaceMetaContent(out, 'name', 'robots', 'noindex, follow');

  out = replaceMetaContent(out, 'property', 'og:url', ogPageUrl);
  out = replaceMetaContent(out, 'property', 'og:title', meta.title);
  out = replaceMetaContent(out, 'property', 'og:description', meta.description);
  out = replaceMetaContent(out, 'property', 'og:image', meta.imageUrl);
  out = replaceMetaContent(out, 'property', 'og:image:secure_url', meta.imageUrl);
  out = replaceMetaContent(out, 'property', 'og:image:alt', meta.imageAlt);

  out = replaceMetaContent(out, 'name', 'twitter:title', meta.title);
  out = replaceMetaContent(out, 'name', 'twitter:description', meta.description);
  out = replaceMetaContent(out, 'name', 'twitter:image', meta.imageUrl);
  out = replaceMetaContent(out, 'name', 'twitter:image:alt', meta.imageAlt);

  return out;
}

function getDefaultEdgeCache(): Cache | null {
  try {
    const cacheStorage = (globalThis as { caches?: { default?: Cache } }).caches;
    return cacheStorage?.default ?? null;
  } catch {
    return null;
  }
}

async function handleDynamicOgImage(
  request: Request,
  env: Env,
  ctx?: WorkerExecutionContext
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'GET, HEAD' },
    });
  }

  const isHead = request.method === 'HEAD';
  const url = new URL(request.url);
  const rawToken = url.searchParams.get('d') ?? url.searchParams.get(OG_QUERY_PARAM);
  const summary = decodeOgSummary(rawToken);
  const canonicalToken = summary ? encodeOgSummary(summary) : '';

  if (!summary || !canonicalToken) {
    // Graceful fallback to static homepage OG PNG so crawlers never see a broken image
    const fallbackUrl = new URL('/og-image.png', url.origin);
    const fallbackResp = await env.ASSETS.fetch(new Request(fallbackUrl.toString()));
    const headers = new Headers(fallbackResp.headers);
    headers.set('X-Robots-Tag', 'noindex');
    headers.set('X-Content-Type-Options', 'nosniff');
    if (isHead) {
      await fallbackResp.body?.cancel();
      return new Response(null, { status: fallbackResp.status, headers });
    }
    return new Response(fallbackResp.body, { status: fallbackResp.status, headers });
  }

  const edgeCache = getDefaultEdgeCache();
  const cacheKey = new Request(
    `${url.origin}/og.png?d=${encodeURIComponent(canonicalToken)}`,
    { method: 'GET' }
  );

  if (edgeCache) {
    try {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        if (isHead) {
          await cached.body?.cancel();
          return new Response(null, { status: cached.status, headers: cached.headers });
        }
        return cached;
      }
    } catch {
      // Cache API failure should never block image generation
    }
  }

  const pngBytes = await renderPortfolioOgPng(summary);
  const headers = new Headers({
    'Content-Type': 'image/png',
    'Content-Length': String(pngBytes.byteLength),
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex',
  });

  if (edgeCache) {
    // On HEAD we pass the cacheable response directly without cloning an abandoned branch
    const cacheResp = new Response(pngBytes, { status: 200, headers });
    const putPromise = Promise.resolve()
      .then(() => edgeCache.put(cacheKey, cacheResp))
      .catch(() => {});
    if (ctx) {
      ctx.waitUntil(putPromise);
    } else {
      await putPromise;
    }
  }

  if (isHead) {
    return new Response(null, { status: 200, headers });
  }
  return new Response(pngBytes, { status: 200, headers });
}

async function handleHomepageWithOg(
  request: Request,
  env: Env
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return env.ASSETS.fetch(request);
  }

  const url = new URL(request.url);
  const rawToken = url.searchParams.get(OG_QUERY_PARAM);
  if (!rawToken) {
    return env.ASSETS.fetch(request);
  }

  const summary = decodeOgSummary(rawToken);
  const canonicalToken = summary ? encodeOgSummary(summary) : '';
  if (!summary || !canonicalToken) {
    return env.ASSETS.fetch(request);
  }

  // Fetch the static index.html asset without query params
  const assetUrl = new URL('/', url.origin);
  const assetResp = await env.ASSETS.fetch(new Request(assetUrl.toString()));
  if (!assetResp.ok) {
    return assetResp;
  }

  const contentType = assetResp.headers.get('Content-Type') ?? '';
  if (!contentType.includes('text/html')) {
    return assetResp;
  }

  const html = await assetResp.text();
  const ogPageUrl = `${url.origin}/?${OG_QUERY_PARAM}=${encodeURIComponent(canonicalToken)}`;
  const meta = buildDynamicOgMeta(summary, url.origin, canonicalToken);
  const rewritten = rewriteHtmlWithOgMeta(html, meta, ogPageUrl);

  const headers = new Headers(assetResp.headers);
  headers.delete('Content-Length');
  headers.delete('Content-Encoding');
  headers.delete('ETag');
  headers.set('Content-Type', 'text/html; charset=UTF-8');
  headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
  headers.set('X-Robots-Tag', 'noindex, follow');

  return new Response(request.method === 'HEAD' ? null : rewritten, {
    status: assetResp.status,
    headers,
  });
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx?: WorkerExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/og.png') {
      return handleDynamicOgImage(request, env, ctx);
    }

    if (url.pathname === '/' || url.pathname === '/index.html') {
      return handleHomepageWithOg(request, env);
    }

    return env.ASSETS.fetch(request);
  },
};
