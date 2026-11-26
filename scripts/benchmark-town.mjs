import { build, preview } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const entry = 'scripts/benchmark-town.html';
const config = {
  root,
  base: '/',
  build: { outDir: 'artifacts/town-benchmark', rollupOptions: { input: entry } },
  preview: { host: '127.0.0.1', port: Number(process.env.TOWN_BENCHMARK_PORT || 4175), strictPort: true },
};

await build(config);
const server = await preview(config);
console.log(`Open ${server.resolvedUrls.local[0]}${entry}`);
