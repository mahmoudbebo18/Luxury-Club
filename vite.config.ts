import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

const pages = ['index', 'index-en', 'terms', 'terms-en', 'privacy', 'privacy-en', 'refund', 'refund-en', 'app'];

// Dev-server mirror of Cloudflare Pages: platform routes are served by app.html (public/_redirects),
// and pages are reachable without ".html" like in production.
const appRoutes = /^\/(login|register|forgot|reset|account|payment|m|admin)(\/|$|\?)/;
const prettyPages = /^\/(index-en|terms|terms-en|privacy|privacy-en|refund|refund-en)(?=$|[?#])/;
function spaFallback(): Plugin {
  const rewrite = (req: { url?: string }, _res: unknown, next: () => void) => {
    if (req.url && appRoutes.test(req.url)) req.url = '/app.html';
    else if (req.url && prettyPages.test(req.url)) req.url = req.url.replace(prettyPages, '/$1.html');
    next();
  };
  return {
    name: 'dasman-spa-fallback',
    configureServer: (server) => void server.middlewares.use(rewrite),
    configurePreviewServer: (server) => void server.middlewares.use(rewrite),
  };
}

// The *.pages.dev addresses (the old preview link included) send people to the real site, on the same page.
// They use the live database, so nobody should work from them. Remove this to test on a preview again.
function officialDomain(): Plugin {
  const script = "if(/\\.pages\\.dev$/.test(location.hostname))location.replace('https://dasman.the-luxury-club.com'+location.pathname+location.search+location.hash)";
  return {
    name: 'dasman-official-domain',
    apply: 'build',
    transformIndexHtml: () => [{ tag: 'script', children: script, injectTo: 'head-prepend' }],
  };
}

export default defineConfig({
  plugins: [react(), spaFallback(), officialDomain()],
  build: {
    rollupOptions: {
      input: Object.fromEntries(pages.map((p) => [p, resolve(import.meta.dirname, `${p}.html`)])),
      // Scripts sit in assets/js: on 25 Dec 2026 Cloudflare cached the app page under some of the old
      // assets/*.js addresses (they were requested before the deploy finished).
      output: { entryFileNames: 'assets/js/[name]-[hash].js', chunkFileNames: 'assets/js/[name]-[hash].js' },
    },
  },
});
