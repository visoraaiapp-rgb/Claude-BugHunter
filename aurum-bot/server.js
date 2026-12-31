// AURUM X4 — serveur local : sert la web-app (public/) et l'API, et fait tourner le robot
// toutes les 2 s. Sur Vercel, c'est api/index.js qui sert l'API (voir README).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './lib/app.js';
import { storeFromEnv } from './lib/store.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const PORT = +process.env.PORT || 8080;
const store = storeFromEnv(process.env, path.join(process.env.DATA_DIR || path.join(ROOT, 'data'), 'state.json'));
const app = createApp({ env: process.env, store });

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };

http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  if (pathname.startsWith('/api/')) return app.handle(req, res);
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('introuvable'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.end(buf);
  });
}).listen(PORT, () => console.log(`AURUM X4 · ${app.useCapital ? `Capital.com ${process.env.CAPITAL_ENV === 'live' ? 'live' : 'demo'}` : 'simulation'} · http://localhost:${PORT}`));

// boucle locale (sur Vercel, le robot tourne via /api/tick et l'app ouverte)
const loop = async () => {
  try { await app.tickIfDue({ wait: 0 }); } catch (e) { console.error(e.message); }
  setTimeout(loop, 2000);
};
loop();
