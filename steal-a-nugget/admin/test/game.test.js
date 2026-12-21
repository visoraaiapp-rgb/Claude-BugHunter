// Tests du jeu web (protocole WebSocket réel) : npm test
'use strict';
delete process.env.ROBLOX_API_KEY;
const test = require('node:test');
const assert = require('node:assert');
const { server, webGame } = require('../server');

let base;
test.before(async () => { await new Promise((r) => server.listen(0, r)); base = `ws://127.0.0.1:${server.address().port}/jeu/ws`; });
test.after(() => server.close());

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function client(name, room, save) {
  return new Promise((resolve) => {
    const ws = new WebSocket(base);
    const c = { ws, msgs: [], notes: [], save: null, bases: [], belt: [], me: null };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.t === 'welcome') { Object.assign(c, { id: m.id, layout: m.layout, rules: m.rules, belt: m.belt, restored: m.restored }); resolve(c); }
      if (m.t === 'n') c.notes.push(m.k);
      if (m.t === 'save') c.save = m.s;
      if (m.t === 'b') c.bases = m.b;
      if (m.t === 'ba') c.belt.push(m.i);
      if (m.t === 'br') c.belt = c.belt.filter((x) => x.id !== m.id);
      if (m.t === 's') { c.me = m.me; const p = m.p.find((x) => x[0] === c.id); if (p) { c.x = p[2]; c.y = p[3]; c.carry = p[4]; c.base = p[7]; } }
      if (m.t === 'tp') { c.x = m.x; c.y = m.y; c.tp = true; }
    };
    ws.onopen = () => ws.send(JSON.stringify({ t: 'join', name, room, save }));
    c.send = (o) => ws.send(JSON.stringify(o));
  });
}
async function walk(c, x, y) {
  for (let i = 0; i < 400; i++) {
    const d = Math.hypot(x - c.x, y - c.y);
    if (d < 5) return;
    const step = Math.min(d, c.rules.speed * 0.06);
    c.x += ((x - c.x) / d) * step; c.y += ((y - c.y) / d) * step;
    c.send({ t: 'pos', x: c.x, y: c.y });
    await wait(60);
  }
}
const room = () => 'test' + Math.random().toString(36).slice(2, 7);

test('acheter, se faire voler, frapper le voleur, verrouiller', { timeout: 90000 }, async () => {
  const code = room();
  const a = await client('Alice', code);
  const b = await client('Bob', code);
  await wait(400);
  // retire les bots pour un test déterministe
  for (const p of webGame._rooms.get(code).players.values()) if (p.bot) webGame._rooms.get(code).players.delete(p.id);
  const A = webGame._rooms.get(code).players.get(a.id);
  A.cash = 1e6; // assez pour acheter n'importe quoi
  // attendre un nugget sur le tapis puis aller l'acheter
  for (let i = 0; i < 50 && !a.belt.length; i++) await wait(100);
  const it = a.belt[a.belt.length - 1];
  const bx = () => a.layout.belt.x0 + ((Date.now() - it.t0) / 1000 / a.rules.travel) * (a.layout.belt.x1 - a.layout.belt.x0);
  await walk(a, bx() + 60, a.layout.belt.y - 60);
  a.send({ t: 'buy', id: it.id });
  await wait(300);
  assert.ok(a.notes.includes('bought'), 'achat : ' + a.notes.join(','));
  await wait(200);
  const slot = a.bases[a.base].s.findIndex(Boolean);
  assert.ok(slot >= 0);

  // Bob vole le nugget d'Alice
  const sp = a.layout.bases[a.base].slots[slot];
  await walk(b, sp.x, sp.y + 30);
  b.send({ t: 'steal', base: a.base, slot });
  await wait(1800);
  assert.ok(b.notes.includes('carryGo'), 'vol : ' + b.notes.join(','));
  assert.ok(a.notes.includes('alarm'));

  // Alice frappe Bob : le nugget revient
  await walk(a, b.x + 40, b.y);
  a.send({ t: 'bat' });
  await wait(300);
  assert.ok(b.notes.includes('dropped'), 'batte : ' + b.notes.join(','));
  assert.ok(a.notes.includes('recovered'));

  // verrou : Bob est repoussé hors de la base d'Alice
  await walk(a, a.layout.bases[a.base].spawn.x, a.layout.bases[a.base].spawn.y);
  a.send({ t: 'lock' });
  await wait(200);
  assert.ok(a.notes.includes('locked'));
  b.tp = false;
  const L = a.layout.bases[a.base];
  await walk(b, L.x + L.w / 2, L.y + L.h / 2);
  assert.ok(b.tp, 'Bob aurait dû être repoussé');
  b.send({ t: 'steal', base: a.base, slot });
  await wait(1700);
  assert.ok(!b.carry);
  a.ws.close(); b.ws.close();
});

test('sauvegarde signée : restaurée, et refusée si modifiée', { timeout: 20000 }, async () => {
  const code = room();
  const a = await client('Carla', code);
  await wait(300);
  Object.assign(webGame._rooms.get(code).players.get(a.id), { cash: 123456, saveDirty: true, lastSaveSent: 0 });
  for (let i = 0; i < 40 && !(a.save && webGame._unpackSave(a.save)?.cash === 123456); i++) await wait(250);
  const token = a.save;
  assert.equal(webGame._unpackSave(token).cash, 123456);
  a.ws.close();
  await wait(200);
  const again = await client('Carla', code, token);
  assert.equal(again.restored, true);
  const [body, sig] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ v: 1, c: 9e15, r: 9, s: [] })).toString('base64url') + '.' + sig;
  const cheat = await client('Triche', code, forged);
  assert.equal(cheat.restored, false);
  again.ws.close(); cheat.ws.close();
});

test('commandes admin diffusées aux parties web', async () => {
  const code = room();
  const a = await client('Dan', code);
  webGame.command({ cmd: 'event', id: 'FryRain' });
  await wait(200);
  assert.ok(a.notes.includes('eventStart'));
  assert.ok(webGame.stats().players >= 1);
  a.ws.close();
});

test('icône classique pour les amis, icône Admin pour l\'admin connecté', async () => {
  const http = `http://127.0.0.1:${server.address().port}`;
  const friend = await (await fetch(http + '/jeu/manifest.webmanifest')).json();
  assert.equal(friend.name, 'Steal a Nugget');
  assert.ok(friend.icons.every((i) => !i.src.includes('admin')));
  const login = await fetch(http + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-san-admin': '1', origin: http }, body: JSON.stringify({ username: 'admin', password: 'nugget-demo' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  // le manifeste classique ne dépend pas de la session (le navigateur le charge souvent sans cookie)
  assert.equal((await (await fetch(http + '/jeu/manifest.webmanifest', { headers: { cookie } })).json()).name, 'Steal a Nugget');
  // l'admin connecté a l'icône Admin sur le lien des amis ; ?app=ami force la version classique
  assert.ok((await (await fetch(http + '/jeu/', { headers: { cookie } })).text()).includes('admin-apple-touch-icon.png'));
  assert.ok((await (await fetch(http + '/jeu/?salle=potes', { headers: { cookie } })).text()).includes('admin-apple-touch-icon.png'));
  assert.ok(!(await (await fetch(http + '/jeu/?app=ami', { headers: { cookie } })).text()).includes('admin-'));
  // le lien admin sans session reste classique
  assert.ok(!(await (await fetch(http + '/jeu/?app=admin')).text()).includes('admin-'));
  const res = await fetch(http + '/jeu/?app=admin', { headers: { cookie } });
  assert.equal(res.headers.get('vary'), 'Cookie');
  assert.ok((await res.text()).includes('href="/jeu/admin.webmanifest"'));
  const admin = await (await fetch(http + '/jeu/admin.webmanifest')).json();
  assert.equal(admin.short_name, 'SaN Admin');
  assert.ok(admin.icons.every((i) => i.src.includes('/jeu/admin-icon')));
  const page = await (await fetch(http + '/jeu/?app=admin', { headers: { cookie } })).text();
  assert.ok(page.includes('admin-apple-touch-icon.png') && page.includes('content="SaN Admin"'));
  const pub = await (await fetch(http + '/jeu/')).text();
  assert.ok(!pub.includes('admin-'));
  for (const f of ['admin-icon-192.png', 'admin-icon-512.png', 'admin-icon-maskable.png', 'admin-apple-touch-icon.png']) assert.equal((await fetch(http + '/jeu/' + f)).status, 200, f);
});
