// Serveur Signal Robot : API + interface web + robot de trading.
// Aucune dépendance : `node server.js` (Node 20+).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CapitalClient, capitalConfigured, capitalEnv } from './lib/capital.js';
import { JsonStore } from './lib/store.js';
import { Bot, DEFAULT_STATE, RESOLUTIONS, TF_LABEL } from './lib/bot.js';
import { prepare, allSignals, STRATEGIES, DEFAULT_PARAMS, guessDecimals } from './lib/signals.js';
import { backtest } from './lib/backtest.js';
import { aiConfigured, analyzeMarket } from './lib/ai.js';
import { telegramConfigured, sendTelegram } from './lib/telegram.js';
import { positionSize } from './lib/risk.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

export function createApp({ env = process.env, stateFile = path.join(ROOT, 'data', 'state.json'), clientFactory, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const store = new JsonStore(stateFile, DEFAULT_STATE);
  let client = null;
  const getClient = () => {
    if (client) return client;
    if (clientFactory) return (client = clientFactory());
    if (!capitalConfigured(env)) throw new Error('Capital.com non configuré : renseigne CAPITAL_API_KEY, CAPITAL_IDENTIFIER et CAPITAL_PASSWORD dans .env');
    return (client = new CapitalClient(env, fetchImpl));
  };
  const bot = new Bot({ store, getClient, env, fetchImpl, now });
  const sseClients = new Set();
  bot.listeners.add((type, payload) => {
    const msg = `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of sseClients) res.write(msg);
  });

  const password = env.APP_PASSWORD || '';
  const authorized = (req) => {
    if (!password) return true;
    const h = req.headers.authorization || '';
    if (!h.startsWith('Basic ')) return false;
    const [, pass = ''] = Buffer.from(h.slice(6), 'base64').toString().split(/:(.*)/s);
    const a = crypto.createHash('sha256').update(pass).digest(), b = crypto.createHash('sha256').update(password).digest();
    return crypto.timingSafeEqual(a, b);
  };

  const routes = {
    'GET /api/status': async () => ({
      env: capitalEnv(env),
      capitalConfigured: capitalConfigured(env) || Boolean(clientFactory),
      ai: aiConfigured(env),
      telegram: telegramConfigured(env),
      strategies: STRATEGIES,
      defaultParams: DEFAULT_PARAMS,
      resolutions: Object.keys(RESOLUTIONS).map((k) => ({ id: k, label: TF_LABEL[k] })),
      settings: bot.s,
      busy: bot.busy,
      lastError: bot.lastError,
      day: store.data.day,
    }),

    'GET /api/account': async () => {
      const c = getClient();
      return { env: capitalEnv(env), accounts: await c.accounts() };
    },

    'GET /api/positions': async () => {
      const c = getClient();
      const positions = await c.positions();
      const robot = new Set(store.data.managed.filter((m) => m.status === 'open' && m.dealId).map((m) => m.dealId));
      return { positions: positions.map((p) => ({ ...p, robot: robot.has(p.dealId) })) };
    },

    'POST /api/positions/close': async (body) => {
      if (!body.dealId) throw httpError(400, 'dealId manquant');
      await getClient().close(String(body.dealId));
      return { ok: true };
    },

    'POST /api/panic': async (body) => bot.panic(getClient(), { all: Boolean(body.all) }),

    'GET /api/markets/search': async (_b, q) => ({ markets: await getClient().search(q.get('q') || '') }),

    'GET /api/candles': async (_b, q) => {
      const epic = q.get('epic');
      const tf = RESOLUTIONS[q.get('tf')] ? q.get('tf') : bot.s.tf;
      const strategy = STRATEGIES[q.get('strategy')] ? q.get('strategy') : bot.s.strategy;
      if (!epic) throw httpError(400, 'epic manquant');
      const candles = await getClient().prices(epic, tf, +q.get('max') || 500);
      const last = candles.length - 1;
      const closed = last >= 0 && candles[last].time + RESOLUTIONS[tf] <= now() / 1000 ? last : last - 1;
      const ctx = prepare(candles, bot.s.params);
      return {
        epic, tf, candles,
        decimals: guessDecimals(candles[last]?.close),
        lines: { emaFast: ctx.emaFast, emaSlow: ctx.emaSlow, emaTrend: ctx.emaTrend },
        signals: allSignals(candles, strategy, bot.s.params, closed),
      };
    },

    'GET /api/signals': async () => ({ signals: store.data.signals }),
    'GET /api/journal': async () => ({ trades: store.data.managed, log: store.data.log }),

    'POST /api/settings': async (body) => ({ settings: bot.updateSettings(body) }),

    'POST /api/scan': async () => {
      // passe manuelle : signaux de la dernière bougie clôturée, même déjà vue
      const out = [];
      const c = getClient();
      for (const w of bot.s.watchlist) {
        try {
          const sig = await bot.scanEpic(c, w, { force: true });
          if (sig) out.push(sig);
        } catch (e) {
          out.push({ epic: w.epic, error: e.message });
        }
      }
      store.save();
      return { results: out };
    },

    'POST /api/trade': async (body) => {
      const rec = store.data.signals.find((s) => s.id === body.signalId);
      if (!rec) throw httpError(404, 'Signal introuvable');
      const paper = Boolean(body.paper);
      if (!paper && capitalEnv(env) === 'live' && body.confirm !== 'REEL') {
        throw httpError(400, 'Compte réel : tape REEL pour confirmer l\'ordre.');
      }
      let trade;
      try {
        trade = await bot.execute(getClient(), rec, { paper, manual: true });
      } catch (e) {
        throw httpError(e.status || 400, e.message);
      }
      if (!trade) throw httpError(400, `Refusé : ${(rec.refus || []).join(' ; ')}`);
      return { trade };
    },

    'POST /api/size-preview': async (body) => {
      const c = getClient();
      const rec = store.data.signals.find((s) => s.id === body.signalId);
      if (!rec) throw httpError(404, 'Signal introuvable');
      const m = await c.market(rec.epic);
      const price = rec.dir > 0 ? m.offer : m.bid;
      const balance = await bot.equity(c);
      return { price, balance, ...positionSize({ balance, entry: price, sl: rec.sl, minSize: m.minSize, maxSize: m.maxSize }, bot.s.risk) };
    },

    'POST /api/backtest': async (body) => {
      const tf = RESOLUTIONS[body.tf] ? body.tf : bot.s.tf;
      const candles = await getClient().prices(String(body.epic), tf, Math.min(1000, +body.max || 1000));
      const spreads = candles.map((c) => c.spread).filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
      const spread = spreads.length ? spreads[spreads.length >> 1] : 0;
      const res = backtest(candles, {
        strategy: STRATEGIES[body.strategy] ? body.strategy : bot.s.strategy,
        params: { ...bot.s.params, ...(body.params || {}) },
        target: [1, 2, 3].includes(+body.target) ? +body.target : bot.s.target,
        breakeven: body.breakeven ?? bot.s.breakeven,
        spread,
      });
      return { ...res, spread, from: candles[0]?.time, to: candles.at(-1)?.time, bars: candles.length };
    },

    'POST /api/ai/analyze': async (body) => {
      if (!aiConfigured(env)) throw httpError(400, 'IA non configurée : ajoute ANTHROPIC_API_KEY dans .env');
      const tf = RESOLUTIONS[body.tf] ? body.tf : bot.s.tf;
      const candles = await getClient().prices(String(body.epic), tf, 300);
      const ctx = prepare(candles, bot.s.params);
      const i = candles.length - 2;
      const ind = {
        close: ctx.c[i], emaFast: ctx.emaFast[i], emaSlow: ctx.emaSlow[i], ema200: ctx.emaTrend[i],
        rsi: ctx.rsi[i], atr: ctx.atr[i], adx: ctx.adx[i], macdHist: ctx.macd.hist[i],
        bbUp: ctx.bb.up[i], bbLo: ctx.bb.lo[i], stochK: ctx.stoch.k[i],
      };
      const text = await analyzeMarket(candles.slice(0, i + 1), { epic: body.epic, name: body.name, tf: TF_LABEL[tf] }, ind, env, fetchImpl);
      return { text };
    },

    'POST /api/telegram/test': async () => {
      if (!telegramConfigured(env)) throw httpError(400, 'Telegram non configuré (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID)');
      await sendTelegram('✅ Signal Robot : connexion Telegram OK', env, fetchImpl);
      return { ok: true };
    },
  };

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    if (!authorized(req)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Signal Robot"', 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Mot de passe requis');
    }
    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': ok\n\n');
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      const fn = routes[`${req.method} ${url.pathname}`];
      if (!fn) return json(res, 404, { error: 'Route inconnue' });
      try {
        // protection CSRF : les écritures exigent un en-tête qu'un formulaire tiers ne peut pas envoyer
        if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'signal-robot') throw httpError(403, 'En-tête X-Requested-With manquant');
        const body = req.method === 'GET' ? {} : await readBody(req);
        return json(res, 200, await fn(body, url.searchParams));
      } catch (e) {
        return json(res, e.status || 500, { error: e.message });
      }
    }
    return serveStatic(url.pathname, res);
  }

  return { handle, bot, store, routes };
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function json(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? null : v)));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (c) => { s += c; if (s.length > 1e6) { reject(httpError(413, 'Requête trop grande')); req.destroy(); } });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(httpError(400, 'JSON invalide')); } });
    req.on('error', reject);
  });
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

function serveStatic(pathname, res) {
  const pub = path.join(ROOT, 'public');
  const file = path.normalize(path.join(pub, pathname === '/' ? 'index.html' : decodeURIComponent(pathname)));
  if (!file.startsWith(pub + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); return res.end('Introuvable');
  }
  res.writeHead(200, { 'Content-Type': `${TYPES[path.extname(file)] || 'application/octet-stream'}; charset=utf-8` });
  fs.createReadStream(file).pipe(res);
}

// ------------------------------------------------------------ lancement

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const envFile = path.join(ROOT, '.env');
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const host = process.env.HOST || '127.0.0.1';
  const port = +process.env.PORT || 8787;
  if (host !== '127.0.0.1' && host !== 'localhost' && !(process.env.APP_PASSWORD || '').length) {
    console.error('Refus de démarrer : le serveur est exposé (HOST ≠ 127.0.0.1) sans APP_PASSWORD. Il contrôle un compte de trading.');
    process.exit(1);
  }
  const app = createApp();
  http.createServer(app.handle).listen(port, host, () => {
    console.log(`Signal Robot sur http://${host}:${port} — compte Capital.com : ${capitalEnv().toUpperCase()}`);
    if (capitalEnv() === 'live') console.log('⚠️  COMPTE RÉEL : les ordres engagent de l\'argent réel.');
  });
  const every = Math.max(10, +process.env.TICK_SECONDS || 20) * 1000;
  setInterval(() => app.bot.tick(), every);
  // garde la session Capital.com ouverte
  setInterval(() => { try { app.bot.getClient().ping().catch(() => {}); } catch { /* non configuré */ } }, 9 * 60e3);
}
