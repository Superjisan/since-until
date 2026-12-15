import { cpSync, mkdirSync } from 'node:fs';
import { defineConfig } from 'vite';
import { cloudflare } from '@cloudflare/vite-plugin';

mkdirSync('.site', { recursive: true });
for (const file of ['index.html', 'js', 'css', 'icons', 'manifest.webmanifest', 'sw.js', 'favicon.ico', 'apple-touch-icon.png']) {
  cpSync(file, `.site/${file}`, { recursive: true });
}

export default defineConfig(({ command }) => ({
  publicDir: command === 'build' ? '.site' : false,
  plugins: [cloudflare(), {
    name: 'disable-offline-cache-in-development',
    configureServer(server) {
      server.middlewares.use('/sw.js', (_request, response) => {
        response.setHeader('Content-Type', 'text/javascript');
        response.setHeader('Cache-Control', 'no-store');
        response.end(`self.addEventListener('install', () => self.skipWaiting());
          self.addEventListener('activate', event => event.waitUntil(
            caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('since-until-')).map(key => caches.delete(key))))
              .then(() => self.registration.unregister()).then(() => self.clients.claim())
          ));`);
      });
    },
  }],
  server: { host: '127.0.0.1', port: 8787, strictPort: true },
  build: { rollupOptions: { input: 'build/client.js' } },
}));
