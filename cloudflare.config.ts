import { bindings, defineConfig, exports } from 'cf/config';

export default defineConfig(({ mode }) => ({
  accountId: '87dcd4ca462607282d6b749c5386ad2b',
  worker: {
    name: 'since-until',
    entrypoint: './worker/index.ts',
    exports: { default: exports.worker() },
    compatibilityDate: '2026-12-15',
    domains: ['sinceuntil.com'],
    assets: { runWorkerFirst: ['/api/*', '/s/*'] },
    env: {
      ASSETS: bindings.assets(),
      DB: bindings.d1({
        name: 'since-until-clocks',
        id: mode === 'development' ? '00000000-0000-4000-8000-000000000001' : '5d5fa3be-4ca8-4efd-8858-0950acdf13bf',
      }),
      SHARE_LIMITER: bindings.rateLimit({ namespace: '1001', simple: { limit: 10, period: 60 } }),
    },
    observability: { enabled: true, traces: { enabled: true } },
  },
}));
