// AURUM X4 — serveur : robot de trading (or + bitcoin) branché directement sur Capital.com,
// API JSON + flux temps réel (SSE) pour la web-app iOS servie depuis public/.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Bot } from './lib/bot.js';
import { CapitalBroker, capitalConfigured } from './lib/capital.js';
import { SimBroker } from './lib/sim.js';
import { Calendar } from './lib/calendar.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const PORT = +process.env.PORT || 8080;
const env = process.env;

const useCapital = env.CAPITAL_ENV !== 'sim' && capitalConfigured(env);
if (useCapital && !env.APP_PASSWORD) {
  console.error('APP_PASSWORD est obligatoire quand le robot est relié à Capital.com (il protège l\'accès à ton compte).');
  process.exit(1);
}
const broker = useCapital ? new CapitalBroker(env) : new SimBroker({ startBalance: +env.SIM_BALANCE || 10000 });
const bot = new Bot({ broker, calendar: new Calendar(), dataDir: env.DATA_DIR || path.join(ROOT, 'data'), loopMs: +env.LOOP_MS || 2000, licenseCode: env.AURUM_LICENSE || '' });
bot.start();

// ---------- authentification (mot de passe unique → jeton HMAC) ----------
const SECRET = env.APP_PASSWORD || '';
const tokenFor = (pw) => crypto.createHmac('sha256', pw).update('aurum-x4-session').digest('hex');
const TOKEN = SECRET ? tokenFor(SECRET) : '';
function authed(req, url) {
  if (!SECRET) return true; // simulation locale sans mot de passe
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : url.searchParams.get('token') || '';
  return t.length === TOKEN.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(TOKEN));
}
const attempts = new Map();

// ---------- utilitaires HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
};
function send(res, code, body, headers = {}) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY, ...headers });
  res.end(data);
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (c) => { s += c; if (s.length > 1e5) req.destroy(); });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(new Error('JSON invalide')); } });
    req.on('error', reject);
  });
}
function serveStatic(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) return send(res, 403, { error: 'interdit' });
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, { error: 'introuvable' });
    const ext = path.extname(file);
    const cache = /\.(png|svg|ico)$/.test(ext) ? 'public, max-age=86400' : 'no-cache';
    send(res, 200, buf, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': cache });
  });
}

// ---------- flux temps réel ----------
const clients = new Set();
function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) c.write(msg);
}
bot.on('state', () => broadcast('state', bot.snapshot()));
bot.on('feed', (e) => broadcast('feed', e));
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 20e3);

// ---------- routes ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (!p.startsWith('/api/')) return serveStatic(res, p);

  try {
    if (p === '/api/health') return send(res, 200, { ok: true, status: bot.status, env: broker.env });

    if (p === '/api/login' && req.method === 'POST') {
      const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress;
      const a = attempts.get(ip) || { n: 0, t: 0 };
      if (a.n >= 8 && Date.now() - a.t < 15 * 60e3) return send(res, 429, { error: 'Trop d\'essais, réessaie dans 15 minutes.' });
      const { password = '' } = await readJson(req);
      if (!SECRET) return send(res, 200, { token: '', open: true });
      const ok = typeof password === 'string' && tokenFor(password).length === TOKEN.length
        && crypto.timingSafeEqual(Buffer.from(tokenFor(password)), Buffer.from(TOKEN));
      if (!ok) { attempts.set(ip, { n: a.n + 1, t: Date.now() }); return send(res, 401, { error: 'Mot de passe incorrect' }); }
      attempts.delete(ip);
      return send(res, 200, { token: TOKEN });
    }

    if (!authed(req, url)) return send(res, 401, { error: 'Non autorisé' });

    if (p === '/api/state') return send(res, 200, { ...bot.snapshot(), feed: bot.feed.slice(-120) });

    if (p === '/api/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(`event: state\ndata: ${JSON.stringify(bot.snapshot())}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    const m = p.match(/^\/api\/candles\/(GOLD|BTCUSD)$/);
    if (m) return send(res, 200, { candles: bot.candles(m[1]) });

    if (req.method !== 'POST') return send(res, 405, { error: 'Méthode non autorisée' });
    const body = await readJson(req);
    let r;
    if ((r = p.match(/^\/api\/bot\/(GOLD|BTCUSD)\/(start|stop)$/))) bot.setEnabled(r[1], r[2] === 'start');
    else if ((r = p.match(/^\/api\/bot\/(GOLD|BTCUSD)\/config$/))) bot.setConfig(r[1], body);
    else if ((r = p.match(/^\/api\/bot\/(GOLD|BTCUSD)\/closeall$/))) await bot.closeAll(r[1]);
    else if ((r = p.match(/^\/api\/positions\/([\w-]+)\/close$/))) await bot.closePosition(r[1]);
    else if (p === '/api/global') {
      if (body.liveArmed === true && body.confirm !== 'REEL') throw new Error('Confirmation « REEL » requise pour armer le trading réel.');
      bot.setGlobal(body);
    } else if (p === '/api/hedging/enable') await bot.enableHedging();
    else if (p === '/api/license/activate') {
      const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress;
      const a = attempts.get(`lic:${ip}`) || { n: 0, t: 0 };
      if (a.n >= 10 && Date.now() - a.t < 15 * 60e3) throw new Error('Trop d\'essais, réessaie dans 15 minutes.');
      try { bot.activate(body.code); attempts.delete(`lic:${ip}`); } catch (e) { attempts.set(`lic:${ip}`, { n: a.n + 1, t: Date.now() }); throw e; }
    }
    else return send(res, 404, { error: 'Route inconnue' });
    broadcast('state', bot.snapshot());
    return send(res, 200, { ok: true });
  } catch (e) {
    return send(res, 400, { error: e.message });
  }
});

// Offre gratuite Render : le service s'endort après 15 min sans visite. Le robot doit tourner en
// continu, donc il visite sa propre adresse publique toutes les 10 minutes.
if (env.RENDER_EXTERNAL_URL && env.KEEP_ALIVE !== 'false') {
  setInterval(() => { fetch(`${env.RENDER_EXTERNAL_URL}/api/health`).catch(() => {}); }, 10 * 60e3);
}

server.listen(PORT, () => console.log(`AURUM X4 · ${useCapital ? `Capital.com ${broker.env}` : 'simulation'} · http://localhost:${PORT}`));
