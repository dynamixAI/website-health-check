// Copies the browser-safe checker modules from src/lib into extension/engine/.
// src/lib is the single source of truth: edit the checker there, then run this
// (npm run build:ext) to refresh the extension's copy. Do not edit the copies by hand.
// The server-only safe-fetch/http/render are NOT copied; the extension has its own
// browser fetch, orchestration and (later) render.

import { copyFileSync, mkdirSync } from 'node:fs';

const FILES = ['html-facts', 'page-kind', 'findings', 'rdap', 'url-guard', 'ip', 'dns', 'robots'];
const DEST = 'extension/engine';

mkdirSync(DEST, { recursive: true });
for (const f of FILES) copyFileSync(`src/lib/${f}.js`, `${DEST}/${f}.js`);
console.log(`Copied ${FILES.length} modules from src/lib into ${DEST}/`);
