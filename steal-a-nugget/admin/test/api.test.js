// Tests de l'API en mode démo : npm test
'use strict';
delete process.env.ROBLOX_API_KEY;
process.env.ADMIN_PASSWORD_HASH = '';
const test = require('node:test');
const assert = require('node:assert');
const { server, roblox } = require('../server');

let base, cookie;
const H = { 'content-type': 'application/json', 'x-san-admin': '1' };
const post = (p, body, headers = {}) => fetch(base + p, { method: 'POST', headers: { ...H, cookie, ...headers }, body: JSON.stringify(body) });
const get = (p) => fetch(base + p, { headers: { cookie } });

test.before(async () => {
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('refuse sans session', async () => {
  assert.equal((await fetch(base + '/api/overview')).status, 401);
});

test('mauvais mot de passe refusé', async () => {
  const r = await post('/api/login', { username: 'admin', password: 'faux' });
  assert.equal(r.status, 401);
});

test('connexion puis accès', async () => {
  const r = await post('/api/login', { username: 'admin', password: 'nugget-demo' });
  assert.equal(r.status, 200);
  cookie = r.headers.get('set-cookie').split(';')[0];
  assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  const o = await (await get('/api/overview')).json();
  assert.equal(o.days.length, 14);
  assert.ok(o.club.members > 0);
});

test('CSRF : POST sans en-tête refusé', async () => {
  const r = await fetch(base + '/api/live/event', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: '{"id":"FryRain"}' });
  assert.equal(r.status, 403);
  const r2 = await post('/api/live/event', { id: 'FryRain' }, { origin: 'https://evil.example' });
  assert.equal(r2.status, 403);
});

test('session falsifiée refusée', async () => {
  const forged = cookie.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
  assert.equal((await fetch(base + '/api/overview', { headers: { cookie: forged } })).status, 401);
});

test('recherche + modification joueur → DataStore + reload', async () => {
  const p = await (await get('/api/players/search?q=NuggetKing')).json();
  const id = p.user.id;
  const r = await post(`/api/players/${id}/edit`, { cash: 12345, addNugget: { id: 'Dragon', mut: 'Gold' } });
  assert.equal(r.status, 200);
  const save = await roblox.getEntry(roblox.dataStore, `u_${id}`);
  assert.equal(save.Cash, 12345);
  assert.ok(Object.values(save.Nuggets).some((n) => n.Id === 'Dragon' && n.Mut === 'Gold'));
  assert.deepEqual(roblox.published.at(-1).message, { cmd: 'reload', userId: Number(id) });
});

test('validation des entrées', async () => {
  const p = await (await get('/api/players/search?q=CrispyLeo')).json();
  assert.equal((await post(`/api/players/${p.user.id}/edit`, { cash: -5 })).status, 400);
  assert.equal((await post(`/api/players/${p.user.id}/edit`, { addNugget: { id: 'Hack' } })).status, 400);
  assert.equal((await post('/api/players/abc/edit', { cash: 1 })).status, 400);
  assert.equal((await post('/api/live/event', { id: 'Nope' })).status, 400);
  assert.equal((await post('/api/live/multiplier', { value: 50, minutes: 60 })).status, 400);
  assert.equal((await post('/api/live/shutdown', { confirm: 'oui' })).status, 400);
});

test('bannissement puis kick, puis levée', async () => {
  const p = await (await get('/api/players/search?q=FryThief')).json();
  assert.equal((await post(`/api/players/${p.user.id}/ban`, { hours: 24, reason: 'triche' })).status, 200);
  assert.equal((await roblox.getRestriction(p.user.id)).active, true);
  assert.equal(roblox.published.at(-1).message.cmd, 'kick');
  assert.equal((await post(`/api/players/${p.user.id}/unban`, {})).status, 200);
  assert.equal((await roblox.getRestriction(p.user.id)).active, false);
});

test('multiplicateur global écrit la clé live', async () => {
  assert.equal((await post('/api/live/multiplier', { value: 2, minutes: 30 })).status, 200);
  const live = await roblox.getEntry(roblox.adminDataStore, 'live');
  assert.equal(live.mult, 2);
  assert.ok(live.untilTs > Date.now() / 1000);
  assert.deepEqual(Object.keys(roblox.published.at(-1).message).sort(), ['cmd', 'untilTs', 'value']);
});

test('journal + fichiers statiques protégés', async () => {
  const a = await (await get('/api/audit')).json();
  assert.ok(a.entries.length >= 3);
  assert.equal((await fetch(base + '/..%2fserver.js')).status, 403);
  const idx = await fetch(base + '/');
  assert.match(idx.headers.get('content-security-policy'), /default-src 'self'/);
});
