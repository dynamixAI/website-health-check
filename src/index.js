// Entry point. Static pages in /public are served by Cloudflare directly.
// Only /api/* reaches this code (see run_worker_first in wrangler.toml).

import { handleCheck } from './api/check.js';
import { handleDraft } from './api/draft.js';
import { json, problem } from './lib/http.js';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);

    if (pathname === '/api/check') return handleCheck(request, env);

    if (pathname === '/api/draft') return handleDraft(request, env);

    if (pathname === '/api/config') {
      if (request.method !== 'GET') return problem(405, 'Use GET.', { allow: 'GET' });
      // the site key is public by design; the secret never leaves the server
      return json({ turnstileSiteKey: env.TURNSTILE_SITE_KEY || null });
    }

    if (pathname.startsWith('/api/')) return problem(404, 'Not found.');

    // anything else is a static file
    return env.ASSETS.fetch(request);
  },
};
