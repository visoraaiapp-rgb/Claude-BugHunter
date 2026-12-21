// Steal a Nugget — application web d'administration.
// Node.js ≥ 22, aucune dépendance. Lancement : npm start
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { createAuth, hashPassword } = require('./lib/auth');
const { createRobloxClient } = require('./lib/roblox');
const { createMockClient } = require('./lib/mock');
const { createAudit } = require('./lib/audit');
const { loadGameConfig } = require('./lib/gameconfig');
const { attachWebSocket } = require('./lib/ws');
const { createWebGame } = require('./lib/game/engine');

const env = process.env;
const PORT = Number(env.PORT) || 8080;
const DATASTORE = env.DATASTORE_NAME || 'StealANugget_v1';
const ADMIN_DS = env.ADMIN_DATASTORE || 'StealANugget_Admin';
const TOPIC = env.ADMIN_TOPIC || 'NuggetAdmin';
const CLUB_PRICE = Number(env.CLUB_PRICE_USD) || 4.99;
const MAX_SLOTS = 24;
const DEMO = !(env.ROBLOX_API_KEY && env.UNIVERSE_ID);
const DEMO_PASSWORD = 'nugget-demo';

const game = loadGameConfig();
const nuggetById = Object.fromEntries(game.nuggets.map((n) => [n.id, n]));
const mutById = Object.fromEntries(game.mutations.map((m) => [m.id, m]));
const eventById = Object.fromEntries(game.events.map((e) => [e.id, e]));

// ---- Configuration de sécurité -------------------------------------------------
if (!DEMO && (!env.ADMIN_PASSWORD_HASH || !env.SESSION_SECRET || env.SESSION_SECRET.length < 32)) {
  console.error('ERREUR : en mode réel, ADMIN_PASSWORD_HASH et SESSION_SECRET (32 caractères min.) sont obligatoires. Voir .env.example');
  process.exit(1);
}
const SECRET = env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const auth = createAuth({
  username: env.ADMIN_USERNAME || 'admin',
  passwordHash: env.ADMIN_PASSWORD_HASH || hashPassword(DEMO_PASSWORD),
  secret: SECRET,
  secure: env.COOKIE_SECURE === '1',
});
// version web jouable du jeu (multijoueur) ; l'admin connecté a des outils de test
const webGame = createWebGame({ game, secret: SECRET, isAdmin: (req) => !!auth.read(req) });

const roblox = DEMO
  ? createMockClient({ dataStore: DATASTORE, adminDataStore: ADMIN_DS, gameConfig: game })
  : createRobloxClient({ apiKey: env.ROBLOX_API_KEY, universeId: env.UNIVERSE_ID, dataStore: DATASTORE, adminDataStore: ADMIN_DS, topic: TOPIC });
const audit = createAudit(path.join(__dirname, 'data', DEMO ? 'audit-demo.jsonl' : 'audit.jsonl'));

// ---- Utilitaires HTTP ----------------------------------------------------------
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => new HttpError(400, msg);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https://*.rbxcdn.com; style-src 'self'; script-src 'self'; font-src 'self'; connect-src 'self' ws: wss:; media-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

function send(res, status, body, headers = {}) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': typeof body === 'object' && !Buffer.isBuffer(body) ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(data);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 16 * 1024) { reject(new HttpError(413, 'Requête trop grosse')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString())); } catch { reject(bad('JSON invalide')); }
    });
    req.on('error', reject);
  });
}

const clientIp = (req) => (env.TRUST_PROXY === '1' && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '?';

const text = (v, max) => {
  const s = String(v ?? '').trim();
  if (s.length > max) throw bad(`Texte trop long (${max} caractères max.)`);
  return s;
};
const intIn = (v, min, max, label) => {
  const n = Number(v);
  if (!Number.isFinite(n) || Math.floor(n) !== n || n < min || n > max) throw bad(`${label} doit être un entier entre ${min} et ${max}`);
  return n;
};
const userIdOf = (v) => {
  const s = String(v);
  if (!/^\d{1,19}$/.test(s)) throw bad('Identifiant joueur invalide');
  return s;
};

// ---- Cache simple ----------------------------------------------------------------
const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = await fn();
  cache.set(key, { value, until: Date.now() + ttlMs });
  return value;
}

// ---- Logique métier ----------------------------------------------------------------
const dayKey = (d) => `day-${d.toISOString().slice(0, 10)}`;
const COUNTERS = ['joins', 'newPlayers', 'purchases', 'steals', 'rebirths', 'robux', 'clubJoins'];

async function loadDays(n) {
  const now = new Date();
  const dates = [];
  for (let i = n - 1; i >= 0; i--) dates.push(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i)));
  const values = await Promise.all(dates.map((d) => roblox.getEntry(ADMIN_DS, dayKey(d)).catch(() => null)));
  return dates.map((d, i) => {
    const v = values[i] || {};
    const row = { date: d.toISOString().slice(0, 10) };
    for (const c of COUNTERS) row[c] = Number(v[c]) || 0;
    return row;
  });
}

function clubSummary(club) {
  const members = Object.entries((club && club.members) || {});
  const renewing = members.filter(([, m]) => m.renewing !== false).length;
  return {
    members: members.length,
    renewing,
    cancelling: members.length - renewing,
    priceUsd: CLUB_PRICE,
    grossMonthlyUsd: Math.round(members.length * CLUB_PRICE * 100) / 100,
  };
}

async function overview() {
  return cached('overview', 60_000, async () => {
    const [info, days, club, live] = await Promise.all([
      roblox.gameInfo().catch(() => null),
      loadDays(14),
      roblox.getEntry(ADMIN_DS, 'club').catch(() => null),
      roblox.getEntry(ADMIN_DS, 'live').catch(() => null),
    ]);
    const today = days[days.length - 1];
    const week = days.slice(-7);
    const prevWeek = days.slice(-14, -7);
    const sum = (arr, k) => arr.reduce((a, r) => a + r[k], 0);
    return {
      game: info,
      today,
      week: Object.fromEntries(COUNTERS.map((c) => [c, sum(week, c)])),
      prevWeek: Object.fromEntries(COUNTERS.map((c) => [c, sum(prevWeek, c)])),
      days,
      club: clubSummary(club),
      live: live && live.untilTs > Date.now() / 1000 ? live : null,
      updatedAt: new Date().toISOString(),
    };
  });
}

function describeSave(save) {
  if (!save) return null;
  const slots = Object.entries(save.Nuggets || {})
    .map(([slot, e]) => {
      const n = nuggetById[e.Id];
      const m = mutById[e.Mut] || mutById.None || { mult: 1, name: '' };
      return { slot: Number(slot), id: e.Id, mut: e.Mut || 'None', name: n ? n.name : e.Id, rarity: n ? n.rarity : '?', income: n ? Math.round(n.income * (m.mult || 1)) : 0 };
    })
    .sort((a, b) => a.slot - b.slot);
  return {
    cash: Number(save.Cash) || 0,
    rebirths: Number(save.Rebirths) || 0,
    lang: save.Lang || 'fr',
    slots,
    baseIncome: slots.reduce((a, s) => a + s.income, 0),
  };
}

async function playerDetails(userId) {
  const [save, restriction, avatars] = await Promise.all([
    roblox.getEntry(DATASTORE, `u_${userId}`),
    roblox.getRestriction(userId).catch(() => ({ active: false, error: true })),
    roblox.avatars([userId]).catch(() => ({})),
  ]);
  const club = await roblox.getEntry(ADMIN_DS, 'club').catch(() => null);
  const member = club && club.members && club.members[userId];
  return { save: describeSave(save), restriction, avatar: avatars[userId] || null, club: member || null };
}

async function editPlayer(userId, body) {
  const key = `u_${userId}`;
  const save = await roblox.getEntry(DATASTORE, key);
  if (!save && !body.reset) throw new HttpError(404, "Ce joueur n'a pas encore de sauvegarde (il doit jouer au moins une fois).");
  const data = save || {};
  data.Nuggets = data.Nuggets || {};
  const changes = [];

  if (body.reset) {
    data.Cash = game.startingCash; data.Rebirths = 0; data.Nuggets = {};
    changes.push('réinitialisation complète');
  }
  if (body.cash !== undefined) {
    const v = intIn(body.cash, 0, 1e15, "L'argent");
    changes.push(`argent ${data.Cash ?? 0} → ${v}`);
    data.Cash = v;
  }
  if (body.rebirths !== undefined) {
    const v = intIn(body.rebirths, 0, 1000, 'Les renaissances');
    changes.push(`renaissances ${data.Rebirths ?? 0} → ${v}`);
    data.Rebirths = v;
  }
  if (body.removeSlot !== undefined) {
    const s = String(intIn(body.removeSlot, 1, MAX_SLOTS, "L'emplacement"));
    if (!data.Nuggets[s]) throw bad('Emplacement déjà vide');
    changes.push(`retrait ${data.Nuggets[s].Id} (emplacement ${s})`);
    delete data.Nuggets[s];
  }
  if (body.addNugget) {
    const { id, mut = 'None' } = body.addNugget;
    if (!nuggetById[id]) throw bad('Nugget inconnu');
    if (!mutById[mut]) throw bad('Mutation inconnue');
    let slot = body.addNugget.slot ? intIn(body.addNugget.slot, 1, MAX_SLOTS, "L'emplacement") : null;
    if (!slot) for (let s = 1; s <= MAX_SLOTS && !slot; s++) if (!data.Nuggets[String(s)]) slot = s;
    if (!slot) throw bad('Plus aucun emplacement libre');
    data.Nuggets[String(slot)] = { Id: id, Mut: mut };
    changes.push(`ajout ${id}${mut !== 'None' ? ' ' + mut : ''} (emplacement ${slot})`);
  }
  if (!changes.length) throw bad('Aucune modification demandée');

  await roblox.setEntry(DATASTORE, key, data, [Number(userId)]);
  // Si le joueur est en ligne, son serveur recharge la sauvegarde tout de suite.
  await roblox.publish({ cmd: 'reload', userId: Number(userId) }).catch(() => {});
  return { changes, save: describeSave(data) };
}

async function clubMembers() {
  const club = await roblox.getEntry(ADMIN_DS, 'club');
  const entries = Object.entries((club && club.members) || {});
  const ids = entries.map(([id]) => id);
  const names = {};
  for (let i = 0; i < ids.length; i += 100) Object.assign(names, await roblox.usernames(ids.slice(i, i + 100)).catch(() => ({})));
  return {
    summary: clubSummary(club),
    members: entries
      .map(([id, m]) => ({ id, name: names[id]?.name || `#${id}`, displayName: names[id]?.displayName || '', since: m.since, seen: m.seen, renewing: m.renewing !== false }))
      .sort((a, b) => b.since - a.since),
  };
}

// ---- Routes --------------------------------------------------------------------------
const routes = [];
const route = (method, pattern, handler, { open = false } = {}) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler, open });
};

route('POST', '/api/login', async (req, res, { body }) => {
  const r = auth.login(clientIp(req), body.username, body.password);
  if (!r.ok) return send(res, r.status, { error: r.error });
  audit.log(String(body.username), 'connexion', { ip: clientIp(req) });
  send(res, 200, { ok: true }, { 'Set-Cookie': r.cookie });
}, { open: true });

route('POST', '/api/logout', async (req, res) => send(res, 200, { ok: true }, { 'Set-Cookie': auth.clear() }), { open: true });

route('GET', '/api/me', async (req, res, { session }) => send(res, 200, {
  user: session ? session.user : null,
  demo: DEMO,
  demoHint: DEMO ? { username: env.ADMIN_USERNAME || 'admin', password: env.ADMIN_PASSWORD_HASH ? null : DEMO_PASSWORD } : null,
}), { open: true });

route('GET', '/api/config', async (req, res) => send(res, 200, {
  demo: DEMO,
  universeId: DEMO ? null : env.UNIVERSE_ID,
  placeId: env.PLACE_ID || null,
  dataStore: DATASTORE, adminDataStore: ADMIN_DS, topic: TOPIC,
  configSource: game.source,
  nuggets: game.nuggets, mutations: game.mutations, events: game.events, rarities: game.rarities,
  subscription: { ...game.subscription, priceUsd: CLUB_PRICE },
  maxSlots: MAX_SLOTS,
}));

route('GET', '/api/overview', async (req, res, { query }) => {
  if (query.get('fresh') === '1') cache.delete('overview');
  send(res, 200, await overview());
});

route('GET', '/api/players/search', async (req, res, { query }) => {
  const q = text(query.get('q'), 40);
  if (!q) throw bad('Tape un pseudo ou un identifiant');
  const user = await roblox.findUser(q);
  if (!user) throw new HttpError(404, 'Aucun joueur Roblox trouvé avec ce nom.');
  send(res, 200, { user, ...(await playerDetails(user.id)) });
});

route('POST', '/api/players/:id/edit', async (req, res, { params, body, session }) => {
  const id = userIdOf(params.id);
  const r = await editPlayer(id, body);
  audit.log(session.user, 'modification joueur', { userId: id, changes: r.changes });
  send(res, 200, r);
});

route('POST', '/api/players/:id/ban', async (req, res, { params, body, session }) => {
  const id = userIdOf(params.id);
  const hours = intIn(body.hours ?? 0, 0, 24 * 365, 'La durée');
  const reason = text(body.reason, 300);
  if (!reason) throw bad('Indique une raison (elle reste privée)');
  const displayReason = text(body.displayReason || 'Non-respect des règles du jeu', 200);
  await roblox.setRestriction(id, { active: true, durationSeconds: hours * 3600, privateReason: reason, displayReason });
  await roblox.publish({ cmd: 'kick', userId: Number(id), reason: displayReason }).catch(() => {});
  audit.log(session.user, 'bannissement', { userId: id, hours: hours || 'permanent', reason });
  send(res, 200, { ok: true });
});

route('POST', '/api/players/:id/unban', async (req, res, { params, session }) => {
  const id = userIdOf(params.id);
  await roblox.setRestriction(id, { active: false });
  audit.log(session.user, 'débannissement', { userId: id });
  send(res, 200, { ok: true });
});

route('POST', '/api/players/:id/kick', async (req, res, { params, body, session }) => {
  const id = userIdOf(params.id);
  const reason = text(body.reason || 'Expulsé par un administrateur', 200);
  await roblox.publish({ cmd: 'kick', userId: Number(id), reason });
  audit.log(session.user, 'expulsion', { userId: id, reason });
  send(res, 200, { ok: true });
});

route('POST', '/api/live/event', async (req, res, { body, session }) => {
  if (!eventById[body.id]) throw bad('Événement inconnu');
  await roblox.publish({ cmd: 'event', id: body.id });
  webGame.command({ cmd: 'event', id: body.id });
  audit.log(session.user, 'événement lancé', { id: body.id });
  send(res, 200, { ok: true });
});

route('POST', '/api/live/announce', async (req, res, { body, session }) => {
  const fr = text(body.fr, 180);
  const en = text(body.en, 180) || fr;
  if (!fr) throw bad('Écris au moins le message en français');
  await roblox.publish({ cmd: 'announce', fr, en });
  webGame.command({ cmd: 'announce', fr, en });
  audit.log(session.user, 'annonce', { fr, en });
  send(res, 200, { ok: true });
});

route('POST', '/api/live/multiplier', async (req, res, { body, session }) => {
  const value = Number(body.value);
  if (!(value >= 1 && value <= 10)) throw bad('Le multiplicateur doit être entre 1 et 10');
  const minutes = value === 1 ? 0 : intIn(body.minutes, 5, 24 * 60, 'La durée');
  const untilTs = value === 1 ? 0 : Math.floor(Date.now() / 1000) + minutes * 60;
  await roblox.setEntry(ADMIN_DS, 'live', { mult: value, untilTs });
  await roblox.publish({ cmd: 'mult', value, untilTs });
  webGame.command({ cmd: 'mult', value, untilTs });
  cache.delete('overview');
  audit.log(session.user, value === 1 ? 'multiplicateur arrêté' : 'multiplicateur global', { value, minutes });
  send(res, 200, { ok: true, untilTs });
});

route('POST', '/api/live/shutdown', async (req, res, { body, session }) => {
  if (body.confirm !== 'FERMER') throw bad('Tape FERMER pour confirmer');
  const fr = text(body.fr || 'Mise à jour en cours, reviens dans une minute !', 180);
  const en = text(body.en || 'Update in progress, come back in a minute!', 180);
  await roblox.publish({ cmd: 'shutdown', fr, en });
  webGame.command({ cmd: 'shutdown', fr, en });
  audit.log(session.user, 'fermeture des serveurs', { fr, en });
  send(res, 200, { ok: true });
});

route('GET', '/api/club', async (req, res) => send(res, 200, await cached('club', 60_000, clubMembers)));

route('GET', '/api/webgame', async (req, res) => send(res, 200, webGame.stats()));

route('GET', '/api/audit', async (req, res) => send(res, 200, { entries: audit.list(300) }));

// ---- Fichiers statiques ------------------------------------------------------------------
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.webmanifest': 'application/manifest+json', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.json': 'application/json', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.ttf': 'font/ttf', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function adminGamePage(buf) {
  return buf.toString('utf8')
    .replace('<title>Steal a Nugget</title>', '<title>Steal a Nugget · Admin</title>')
    .replace('content="Steal a Nugget">\n  <meta property', 'content="SaN Admin">\n  <meta property')
    .replace('href="/jeu/manifest.webmanifest"', 'href="/jeu/admin.webmanifest"')
    .replace('<link rel="icon" href="/jeu/icon-192.png">', '<link rel="icon" href="/jeu/admin-icon-192.png">')
    .replace('<link rel="apple-touch-icon" href="/jeu/apple-touch-icon.png">', '<link rel="apple-touch-icon" href="/jeu/admin-apple-touch-icon.png">');
}

function serveStatic(req, res, pathname) {
  if (pathname === '/jeu') { res.writeHead(301, { Location: '/jeu/' }); return res.end(); }
  let rel = decodeURIComponent(pathname).replace(/^\/+/, '');
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(PUBLIC, rel);
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Interdit');
  fs.readFile(file, (err, data) => {
    if (err) {
      // SPA : toute route inconnue sans extension renvoie index.html
      if (!path.extname(rel)) return serveStatic(req, res, rel.startsWith('jeu/') ? '/jeu/' : '/');
      return send(res, 404, 'Introuvable');
    }
    const ext = path.extname(file);
    // Icône « Admin » pour l'administrateur connecté, icône classique pour tout le monde
    if (rel === 'jeu/index.html') {
      // Icône Admin pour l'admin connecté, sur n'importe quel lien du jeu (dont celui des amis) ;
      // les amis (sans session admin) ont toujours l'icône classique.
      // /jeu/?app=ami force la version classique pour que l'admin voie ce que voient ses amis.
      const forceFriend = new URL(req.url, 'http://x').searchParams.get('app') === 'ami';
      if (!forceFriend && auth.read(req)) data = adminGamePage(data);
      return send(res, 200, data, { 'Content-Type': TYPES[ext], 'Cache-Control': 'private, no-cache', Vary: 'Cookie' });
    }
    send(res, 200, data, {
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' || ext === '.webmanifest' ? 'no-cache' : 'public, max-age=86400',
      ...(rel === 'jeu/sw.js' ? { 'Service-Worker-Allowed': '/jeu/' } : {}),
    });
  });
}

// ---- Serveur ---------------------------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Méthode non autorisée');
    return serveStatic(req, res, url.pathname);
  }
  try {
    const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
    if (!r) throw new HttpError(404, 'Route inconnue');
    const session = auth.read(req);
    if (!r.open && !session) throw new HttpError(401, 'Connexion requise');
    let body = {};
    if (req.method !== 'GET') {
      // Protection CSRF : en-tête personnalisé + même origine
      if (req.headers['x-san-admin'] !== '1') throw new HttpError(403, 'Requête refusée');
      const origin = req.headers.origin;
      if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Origine refusée');
      body = await readJson(req);
    }
    const m = url.pathname.match(r.re);
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    await r.handler(req, res, { params, body, query: url.searchParams, session });
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    console.error('[api]', req.method, url.pathname, e.message, e.body || '');
    const status = e.status === 401 || e.status === 403 ? 502 : 500;
    const hint = e.status === 401 || e.status === 403
      ? 'Roblox a refusé la clé API : vérifie ses permissions et l\'Universe ID.'
      : e.status === 429 ? 'Roblox limite les requêtes : réessaie dans quelques secondes.' : 'Erreur côté serveur ou Roblox.';
    send(res, status, { error: hint });
  }
});

attachWebSocket(server, '/jeu/ws', webGame.connect);

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Steal a Nugget Admin → http://localhost:${PORT}`);
    console.log(DEMO ? `MODE DÉMO (fausses données). Connexion : ${env.ADMIN_USERNAME || 'admin'} / ${env.ADMIN_PASSWORD_HASH ? '(ton mot de passe)' : DEMO_PASSWORD}` : `Connecté à l'expérience ${env.UNIVERSE_ID}`);
    console.log(`Configuration du jeu lue depuis : ${game.source} (${game.nuggets.length} nuggets)`);
  });
}

module.exports = { server, roblox, webGame };
