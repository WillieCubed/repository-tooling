import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'willie-turbo-cache',
    compatibilityDate: '2026-08-31',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint: 'src/index.ts',
    workersDev: false,
    previewUrls: false,
    observability: { enabled: true },
    domains: ['turbo-cache.willie.page'],
    env: {
      OIDC_AUDIENCE: bindings.text('https://turbo-cache.willie.page'),
      ALLOWED_OWNER_ID: bindings.text('16641570'),
      R2_STORE: bindings.r2({ name: 'willie-turbo-cache' }),
      LOCAL_TURBO_TOKEN: bindings.secret(),
    },
  },
});
