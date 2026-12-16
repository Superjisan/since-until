import { bindings, defineConfig, exports } from 'cf/config';

export default defineConfig(({ mode }) => ({
  worker: {
    name: 'since-until',
    entrypoint: './worker/index.ts',
    exports: { default: exports.worker() },
    compatibilityDate: '2026-12-15',
    domains: ['sinceuntil.com'],
    assets: { runWorkerFirst: ['/api/*', '/s/*'] },
    env: {
      TURNSTILE_SECRET: bindings.secret(),
      GA_MEASUREMENT_ID: bindings.secret(),
      TURNSTILE_SITEKEY: bindings.text('0x4AAAAAAGxqQRYL_hEK-anV'),
      TURNSTILE_HOSTNAMES: bindings.text(mode === 'development' ? 'localhost,127.0.0.1' : 'sinceuntil.com'),
      ASSETS: bindings.assets(),
      DB: bindings.d1({
        name: 'since-until-clocks',
        id: mode === 'development' ? '00000000-0000-4000-8000-000000000001' : process.env.CLOUDFLARE_D1_DATABASE_ID,
      }),
      SHARE_LIMITER: bindings.rateLimit({ namespace: '1001', simple: { limit: 10, period: 60 } }),
    },
    observability: { enabled: true, traces: { enabled: true } },
  },
}));
