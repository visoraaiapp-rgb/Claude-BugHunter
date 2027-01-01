// Gestionnaire HTTP de l'API, commun au serveur local (server.js) et à la fonction Vercel (api/index.js).
// Chaque requête charge l'état, l'utilise (et exécute un cycle du robot si nécessaire), puis
// l'enregistre, sous verrou : deux cycles ne tournent jamais en même temps.

import crypto from 'node:crypto';
import { Bot } from './bot.js';
import { CapitalBroker, capitalConfigured } from './capital.js';
import { SimBroker } from './sim.js';
import { Calendar } from './calendar.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TRAIL_EVERY = 5000; // stop suiveur : un contrôle toutes les 5 s
const TRAIL_UNTIL = 55000; // jusqu'à la fin de la minute (la fonction vit 60 s au plus)

/** Travail poursuivi après la réponse (waitUntil de Vercel), si la plateforme le permet. */
function waitUntil(promise) {
  const ctx = globalThis[Symbol.for('@vercel/request-context')]?.get?.();
  if (typeof ctx?.waitUntil === 'function') { ctx.waitUntil(promise); return true; }
  return false;
}
const SECURITY = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' };

export function createApp({ env = process.env, store }) {
  const useCapital = env.CAPITAL_ENV !== 'sim' && capitalConfigured(env);
  const SECRET = env.APP_PASSWORD || '';
  const tokenFor = (pw) => crypto.createHmac('sha256', pw).update('aurum-x4-session').digest('hex');
  const TOKEN = SECRET ? tokenFor(SECRET) : '';
  const MIN_TICK = +env.MIN_TICK_MS || 2500;
  const attempts = new Map();

  const makeBot = (state) => new Bot({
    env,
    broker: useCapital ? new CapitalBroker(env) : new SimBroker({ startBalance: +env.SIM_BALANCE || 10000 }),
    calendar: new Calendar(),
  }).importState(state);

  /** Exécute fn(bot) sous verrou puis enregistre l'état. wait : attendre le verrou (ms). */
  async function locked(fn, { wait = 8000 } = {}) {
    const owner = crypto.randomUUID();
    const t0 = Date.now();
    while (!(await store.lock(owner, 30000))) {
      if (Date.now() - t0 > wait) return { busy: true };
      await sleep(300);
    }
    try {
      const bot = makeBot(await store.load());
      const out = await fn(bot);
      await store.save(bot.exportState());
      return { bot, out };
    } finally {
      await store.unlock(owner).catch(() => {});
    }
  }

  /** Un cycle du robot s'il n'a pas tourné depuis MIN_TICK ms. */
  async function tickIfDue({ cron = false, wait = 0 } = {}) {
    const r = await locked(async (bot) => {
      if (cron) bot.lastCron = Date.now();
      if (Date.now() - bot.lastTick >= MIN_TICK) { await bot.tick(); return true; }
      return false;
    }, { wait });
    return r;
  }

  function authed(req, url) {
    if (!SECRET) return true;
    const h = req.headers.authorization || '';
    const t = h.startsWith('Bearer ') ? h.slice(7) : url.searchParams.get('token') || '';
    return t.length === TOKEN.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(TOKEN));
  }

  function send(res, code, body) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY });
    res.end(JSON.stringify(body));
  }

  async function readJson(req) {
    if (req.body && typeof req.body === 'object') return req.body; // Vercel a déjà lu le corps
    if (typeof req.body === 'string') return req.body ? JSON.parse(req.body) : {};
    return new Promise((resolve, reject) => {
      let s = '';
      req.on('data', (c) => { s += c; if (s.length > 1e5) req.destroy(); });
      req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(new Error('JSON invalide')); } });
      req.on('error', reject);
    });
  }

  async function handle(req, res, pathOverride) {
    const url = new URL(req.url, 'http://x');
    const p = pathOverride || url.pathname;
    try {
      if (useCapital && !SECRET) return send(res, 503, { error: 'APP_PASSWORD est obligatoire quand Capital.com est relié.' });

      if (p === '/api/health') return send(res, 200, { ok: true, env: useCapital ? (env.CAPITAL_ENV === 'live' ? 'live' : 'demo') : 'sim' });

      // Appelé chaque minute par un service de ping (cron-job.org) : fait tourner le robot.
      if (p === '/api/tick') {
        const key = (req.headers.authorization || '').replace(/^Bearer /, '') || url.searchParams.get('key') || '';
        const want = env.CRON_SECRET || '';
        if (!want || key.length !== want.length || !crypto.timingSafeEqual(Buffer.from(key), Buffer.from(want))) return send(res, 401, { error: 'Clé invalide' });
        const t0 = Date.now();
        const r = await tickIfDue({ cron: true, wait: 5000 });
        // stop suiveur : contrôles toutes les 5 s jusqu'à la fin de la minute, après la réponse
        const follow = r.bot && Object.values(r.bot.sym).some((s) => s.cfg.trailOn && r.bot.trailLegs(s).length);
        const bg = follow && waitUntil(trailLoop(t0, t0 + TRAIL_UNTIL));
        // annonce majeure dans la minute : alerte envoyée à la seconde officielle de publication
        const due = r.bot?.global.newsAlerts && r.bot.calendar.dueWithin(Date.now(), TRAIL_UNTIL - 3000);
        if (due) waitUntil(newsAt(due.time));
        return send(res, 200, { ok: true, ticked: !!r.out, busy: !!r.busy, status: r.bot?.status, error: r.bot?.lastError || null, trail: follow ? (bg ? 'toutes les 5 s' : 'chaque minute') : 'aucune position suivie', news: due ? due.title : null });
      }

      if (p === '/api/login' && req.method === 'POST') {
        const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket?.remoteAddress;
        const a = attempts.get(ip) || { n: 0, t: 0 };
        if (a.n >= 8 && Date.now() - a.t < 15 * 60e3) return send(res, 429, { error: 'Trop d\'essais, réessaie dans 15 minutes.' });
        const { password = '' } = await readJson(req);
        if (!SECRET) return send(res, 200, { token: '', open: true });
        const got = typeof password === 'string' ? tokenFor(password) : '';
        if (got.length !== TOKEN.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(TOKEN))) {
          attempts.set(ip, { n: a.n + 1, t: Date.now() });
          return send(res, 401, { error: 'Mot de passe incorrect' });
        }
        attempts.delete(ip);
        return send(res, 200, { token: TOKEN });
      }

      if (!authed(req, url)) return send(res, 401, { error: 'Non autorisé' });

      if (p === '/api/state') {
        // l'app ouverte fait aussi tourner le robot (toutes les ~2,5 s)
        let r = await tickIfDue({ wait: 0 });
        if (r.busy) r = { bot: makeBot(await store.load()) };
        return send(res, 200, { ...r.bot.snapshot(), feed: r.bot.feed.slice(-120) });
      }

      if (p === '/api/push/key') {
        const r = await locked((bot) => ({ publicKey: bot.pushKeys().publicKey, devices: bot.push.subs.length, on: bot.global.newsAlerts }));
        if (r.busy) return send(res, 409, { error: 'Le robot est occupé, réessaie dans un instant.' });
        return send(res, 200, r.out);
      }

      const m = p.match(/^\/api\/candles\/(GOLD|BTCUSD)$/);
      if (m) return send(res, 200, { candles: makeBot(await store.load()).candles(m[1]) });

      if (req.method !== 'POST') return send(res, 405, { error: 'Méthode non autorisée' });
      const body = await readJson(req);
      const extra = {};
      const r = await locked(async (bot) => {
        let x;
        if ((x = p.match(/^\/api\/bot\/(GOLD|BTCUSD)\/(start|stop)$/))) bot.setEnabled(x[1], x[2] === 'start');
        else if ((x = p.match(/^\/api\/bot\/(GOLD|BTCUSD)\/config$/))) bot.setConfig(x[1], body);
        else if ((x = p.match(/^\/api\/bot\/(GOLD|BTCUSD)\/closeall$/))) await bot.closeAll(x[1]);
        else if (p === '/api/positions/close-bulk') extra.bulk = await bot.closeBulk({ which: body.which, scope: body.scope });
        else if ((x = p.match(/^\/api\/positions\/([\w-]+)\/close$/))) await bot.closePosition(x[1]);
        else if (p === '/api/global') {
          if (body.liveArmed === true && body.confirm !== 'REEL') throw new Error('Confirmation « REEL » requise pour armer le trading réel.');
          bot.setGlobal(body);
        } else if (p === '/api/hedging/enable') extra.hedging = await bot.enableHedging();
        else if (p === '/api/push/subscribe') bot.subscribe(body.subscription);
        else if (p === '/api/push/unsubscribe') bot.unsubscribe(String(body.endpoint || ''));
        else if (p === '/api/push/test') {
          const out = await bot.notify({ title: '🔔 AURUM X4 · test', body: 'Les alertes des annonces majeures arriveront ainsi sur cet appareil.', tag: 'test', url: './#calendar' });
          if (!out.sent) throw new Error(out.errors[0] ? `Notification non remise : ${out.errors[0]}` : 'Aucun appareil abonné : active d\'abord les notifications.');
          extra.sent = out.sent;
        }
        else throw Object.assign(new Error('Route inconnue'), { status: 404 });
      }, { wait: 12000 });
      if (r.busy) return send(res, 409, { error: 'Le robot est occupé, réessaie dans un instant.' });
      return send(res, 200, { ok: true, ...extra });
    } catch (e) {
      return send(res, e.status || 400, { error: e.message });
    }
  }

  /** Attend l'heure officielle d'une annonce puis envoie l'alerte (un cycle normal la rattrape sinon). */
  async function newsAt(time, until = Date.now() + TRAIL_UNTIL) {
    // lectures à +1 s, +5 s, +10 s… jusqu'à ce que l'alerte parte (avec le chiffre réel si possible)
    for (const d of [1000, 5000, 10000, 16000, 24000, 34000, 46000]) {
      const at = time + d;
      if (at > until) break;
      await sleep(Math.max(0, at - Date.now()));
      const r = await locked((bot) => bot.newsAlerts(Date.now()), { wait: 3000 }).catch(() => ({}));
      if (r.out) break;
    }
  }

  /** Stop suiveur toutes les 5 s jusqu'à `until`, sous verrou (un cycle normal passe toujours en premier). */
  async function trailLoop(t0, until) {
    let next = t0 + TRAIL_EVERY;
    while (next < Date.now()) next += TRAIL_EVERY;
    let passes = 0;
    while (next < until) {
      await sleep(Math.max(0, next - Date.now()));
      next += TRAIL_EVERY;
      const r = await locked((bot) => bot.trailPass(), { wait: 1500 }).catch(() => ({}));
      if (r.out === false) break; // plus aucune position suivie
      if (r.out) passes++;
    }
    return passes;
  }

  return { handle, tickIfDue, trailLoop, newsAt, useCapital };
}
