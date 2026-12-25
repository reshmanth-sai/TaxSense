import { defineConfig, mergeConfig } from 'vite';
import baseConfig from '../vite.config';

// Same build; the preview server also answers to taxsense.localhost (see playwright.config.ts).
export default defineConfig((env) =>
  mergeConfig(typeof baseConfig === 'function' ? baseConfig(env) : baseConfig, {
    preview: { allowedHosts: ['taxsense.localhost'] },
  })
);
