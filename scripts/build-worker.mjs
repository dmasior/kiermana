/**
 * Bundles the Cloudflare Worker (`worker/index.ts`) and assembles the
 * Cloudflare Build Output Specification v1 tree (`.cloudflare/output/v1`)
 * combining the Worker bundle + Vite static assets (`dist/`).
 *
 * Deployed with: `cf deploy --prebuilt`
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { build as esbuild } from 'esbuild';
import { loadAndParseConfig } from '@cloudflare/config';
import {
  cleanBuildOutputDir,
  getWorkerBundleDir,
  writeAssets,
  writeRootConfig,
  writeWorkerConfig,
} from '@cloudflare/build-output-utils';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const CONFIG_PATH = path.join(ROOT, 'cloudflare.config.ts');

async function main() {
  const isPreview = process.env.CLOUDFLARE_PREVIEW_BUILD === 'true';
  const mode = process.env.CLOUDFLARE_MODE || undefined;

  const { config } = await loadAndParseConfig(CONFIG_PATH, {
    isPreview,
    mode,
  });

  if (!config.worker) {
    throw new Error('cloudflare.config.ts must define `worker`.');
  }

  await cleanBuildOutputDir(ROOT);

  await writeRootConfig({
    root: ROOT,
    settings: {
      ...(config.accountId !== undefined ? { accountId: config.accountId } : {}),
      ...(config.complianceRegion !== undefined
        ? { complianceRegion: config.complianceRegion }
        : {}),
    },
    buildContext: { isPreview, mode },
    producer: { name: 'kiermana-build', version: '1.0.0' },
  });

  // Bundle worker/index.ts into .cloudflare/output/v1/workers/default/bundle/index.js
  const bundleDir = getWorkerBundleDir(ROOT);
  await fs.mkdir(bundleDir, { recursive: true });
  const mainModule = 'index.js';
  const configuredEntry =
    typeof config.worker.entrypoint === 'string'
      ? config.worker.entrypoint
      : 'worker/index.ts';
  const entryPath = path.resolve(ROOT, configuredEntry);

  await esbuild({
    entryPoints: [entryPath],
    outfile: path.join(bundleDir, mainModule),
    bundle: true,
    format: 'esm',
    target: 'es2022',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    minify: true,
    legalComments: 'none',
  });

  const bundleStat = await fs.stat(path.join(bundleDir, mainModule));

  // Strip `entrypoint` from output worker config — Build Output v1 uses `manifest` instead
  const { entrypoint: _ignoredEntrypoint, ...outputWorkerConfig } = config.worker;

  await writeWorkerConfig({
    root: ROOT,
    config: outputWorkerConfig,
    manifest: {
      type: 'complete',
      mainModule,
      modules: {
        [mainModule]: { type: 'esm' },
      },
    },
  });

  await writeAssets({
    root: ROOT,
    sourceDirectory: DIST_DIR,
  });

  console.log(
    `Built Cloudflare Worker (${(bundleStat.size / 1024).toFixed(1)} KB) + static assets -> .cloudflare/output/v1`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
