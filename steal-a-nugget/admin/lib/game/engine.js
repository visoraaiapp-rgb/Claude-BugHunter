// Steal a Nugget — moteur de la version web (serveur autoritaire, multijoueur).
// Mêmes règles et chiffres que le jeu Roblox : tout vient de src/shared/Config.luau.
'use strict';
const crypto = require('node:crypto');

const PX = 14; // pixels par « stud » Roblox
const TICK = 50; // ms (20 Hz)
const SNAP_EVERY = 2; // instantané toutes les 2 frames (10 Hz)
const MAX_HUMANS = 8;
const MIN_PLAYERS = 4; // des bots complètent jusqu'à 4 joueurs
const LAYOUT = (() => {
  const W = 2400, H = 1720;
  const bases = [];
  for (let i = 0; i < 8; i++) {
    const top = i < 4, col = i % 4;
    const x = 50 + col * 580, y = top ? 80 : 1080, w = 540, h = 560;
    const slots = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) {
      slots.push({ x: x + 70 + c * 100, y: top ? y + 75 + r * 100 : y + h - 75 - r * 100 });
    }
    const spawn = { x: x + w / 2, y: top ? y + h - 70 : y + 70 };
    bases.push({ x, y, w, h, top, slots, spawn });
  }
  return { W, H, belt: { y: 860, half: 55, x0: 60, x1: W - 60 }, bases };
})();

const BOT_NAMES = ['Croquette', 'Panure', 'Friton', 'Sauce_Boss', 'Ketchupy', 'Nuggetto', 'MayoMan', 'Crispy'];
const rnd = (a, b) => a + Math.random() * (b - a);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function createWebGame({ game, secret, isAdmin }) {
  const C = {
    base: game.base, conveyor: game.conveyor, rebirths: game.rebirths,
    speed: game.base.WalkSpeed * PX, batRange: game.base.BatRange * PX,
  };
  const nugById = Object.fromEntries(game.nuggets.map((n) => [n.id, n]));
  const rarById = Object.fromEntries(game.rarityDefs.map((r) => [r.id, r]));
  const mutById = Object.fromEntries(game.mutations.map((m) => [m.id, m]));
  const evById = Object.fromEntries(game.events.map((e) => [e.id, e]));
  const byRarity = {};
  for (const n of game.nuggets) (byRarity[n.rarity] ||= []).push(n);
  const mutations = game.mutations.filter((m) => !m.seasonal || game.seasonal[m.seasonal]);

  const getRebirth = (level) => {
    const list = C.rebirths;
    if (level <= list.length) return list[level - 1];
    const last = list[list.length - 1], extra = level - list.length;
    return { cost: last.cost * 5 ** extra, rarity: 'Secret', count: last.count + extra, totalBonus: last.totalBonus + 2 * extra, slots: Math.min(last.slots + 2 * extra, C.base.MaxSlots) };
  };
  const slotCount = (reb) => (reb <= 0 ? C.base.StartSlots : Math.min(getRebirth(reb).slots, C.base.MaxSlots));
  const rebirthBonus = (reb) => (reb <= 0 ? 0 : getRebirth(reb).totalBonus);
  const priceOf = (n, m) => Math.round(nugById[n].price * (mutById[m] || { mult: 1 }).mult);
  const incomeOf = (n, m) => nugById[n].income * (mutById[m] || { mult: 1 }).mult;

  let global = { mult: 1, until: 0 };
  const rooms = new Map();

  // ---------- sauvegarde signée (stockée chez le joueur, infalsifiable) ----------
  const sign = (body) => crypto.createHmac('sha256', secret).update('san-save:' + body).digest('base64url');
  function packSave(p) {
    const body = Buffer.from(JSON.stringify({ v: 1, c: Math.floor(p.cash), r: p.reb, s: p.slots.map((x) => (x ? [x.n, x.m] : 0)) })).toString('base64url');
    return `${body}.${sign(body)}`;
  }
  function unpackSave(token) {
    if (typeof token !== 'string' || token.length > 8000) return null;
    const [body, sig] = token.split('.');
    if (!body || !sig) return null;
    const exp = sign(body);
    if (sig.length !== exp.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) return null;
    try {
      const d = JSON.parse(Buffer.from(body, 'base64url').toString());
      const slots = new Array(C.base.MaxSlots).fill(null);
      (d.s || []).forEach((x, i) => { if (x && nugById[x[0]] && mutById[x[1]] && i < slots.length) slots[i] = { n: x[0], m: x[1], prot: 0 }; });
      return { cash: Math.max(0, Number(d.c) || 0), reb: Math.max(0, Math.floor(d.r) || 0), slots };
    } catch { return null; }
  }

  // ---------- salles ----------
  function makeRoom(code) {
    const room = {
      code, players: new Map(), belt: [], nextBeltId: 1, nextSpawn: 0, nextEvent: Date.now() + rnd(4, 7) * 60000,
      event: null, frame: 0, basesDirty: true, emptySince: 0, nextBotCheck: 0,
    };
    rooms.set(code, room);
    return room;
  }
  function humans(room) { let n = 0; for (const p of room.players.values()) if (!p.bot) n++; return n; }
  function pickRoom(code) {
    if (code && code !== 'public') {
      const r = rooms.get(code) || makeRoom(code);
      return humans(r) < MAX_HUMANS ? r : null;
    }
    for (let i = 1; i < 50; i++) {
      const c = i === 1 ? 'public' : `public-${i}`;
      const r = rooms.get(c) || makeRoom(c);
      if (humans(r) < MAX_HUMANS) return r;
    }
    return null;
  }
  function freeBase(room) {
    const used = new Set([...room.players.values()].map((p) => p.base));
    for (let i = 0; i < 8; i++) if (!used.has(i)) return i;
    return -1;
  }

  const send = (p, msg) => { if (p.ws) p.ws.send(JSON.stringify(msg)); };
  const broadcast = (room, msg) => { const s = JSON.stringify(msg); for (const p of room.players.values()) if (p.ws) p.ws.send(s); };
  const note = (p, k, a = [], kind = 'info', sfx) => send(p, { t: 'n', k, a, kind, sfx });
  const noteAll = (room, k, a = [], kind = 'info', sfx) => broadcast(room, { t: 'n', k, a, kind, sfx });

  function addPlayer(room, { name, ws, save, bot, admin, seed }) {
    const base = freeBase(room);
    if (base < 0) return null;
    const L = LAYOUT.bases[base];
    const data = save || { cash: game.startingCash, reb: 0, slots: new Array(C.base.MaxSlots).fill(null) };
    const p = {
      id: crypto.randomBytes(4).toString('hex'), room, name, ws, bot: !!bot, admin: !!admin, base,
      x: L.spawn.x, y: L.spawn.y, lastPos: Date.now(), cash: data.cash, reb: data.reb, slots: data.slots,
      carry: null, hold: null, batCd: 0, stunUntil: 0, lockUntil: 0, lockCd: 0, seed: seed ?? Math.floor(Math.random() * 1e6),
      saveDirty: true, lastSaveSent: 0, ai: bot ? { mode: 'shop', next: 0, target: null, stealAt: Date.now() + rnd(40, 80) * 1000 } : null,
      msgCount: 0, msgWindow: 0,
    };
    room.players.set(p.id, p);
    room.basesDirty = true;
    return p;
  }

  function removePlayer(room, p) {
    if (p.carry) returnCarry(room, p);
    room.players.delete(p.id);
    room.basesDirty = true;
    if (!p.bot) noteAll(room, 'leave', [p.name]);
  }

  function multiplier(p) {
    let m = 1 + rebirthBonus(p.reb);
    if (global.until > Date.now()) m *= global.mult;
    return m;
  }
  function incomePerSec(p) {
    let s = 0;
    for (const x of p.slots) if (x) s += incomeOf(x.n, x.m);
    return s * multiplier(p);
  }
  const freeSlot = (p) => { const n = slotCount(p.reb); for (let i = 0; i < n; i++) if (!p.slots[i]) return i; return -1; };
  const inBase = (pt, b, pad = 0) => { const L = LAYOUT.bases[b]; return pt.x > L.x - pad && pt.x < L.x + L.w + pad && pt.y > L.y - pad && pt.y < L.y + L.h + pad; };
  const baseOwner = (room, b) => { for (const p of room.players.values()) if (p.base === b) return p; return null; };

  // ---------- tapis roulant ----------
  function rollRarity(room) {
    const luck = room.event ? evById[room.event.id].luck : 1;
    const list = game.rarityDefs.map((r) => ({ id: r.id, w: r.weight * (r.order > 1 ? luck : 1) }));
    let roll = Math.random() * list.reduce((a, r) => a + r.w, 0);
    for (const r of list) if ((roll -= r.w) <= 0) return r.id;
    return list[0].id;
  }
  function rollMutation(room) {
    const ev = room.event && evById[room.event.id];
    if (ev && ev.forceMutation && Math.random() < ev.forceMutation.chance) return ev.forceMutation.id;
    const mm = ev ? ev.mutationMult : 1;
    const list = mutations.map((m) => ({ id: m.id, w: m.weight * (m.id === 'None' ? 1 : mm) }));
    let roll = Math.random() * list.reduce((a, m) => a + m.w, 0);
    for (const m of list) if ((roll -= m.w) <= 0) return m.id;
    return 'None';
  }
  function spawnBelt(room, forcedRarity, forcedNugget) {
    const rid = forcedRarity || rollRarity(room);
    const pool = byRarity[rid];
    const n = forcedNugget || pool[Math.floor(Math.random() * pool.length)].id;
    const item = { id: room.nextBeltId++, n, m: rollMutation(room), t0: Date.now() };
    room.belt.push(item);
    broadcast(room, { t: 'ba', i: item });
    const r = rarById[nugById[n].rarity];
    if (r.order >= C.conveyor.AnnounceFromOrder) noteAll(room, 'rareSpawn', [n], 'epic', 'shimmer');
  }
  const beltX = (item, now) => LAYOUT.belt.x0 + ((now - item.t0) / 1000 / C.conveyor.TravelTime) * (LAYOUT.belt.x1 - LAYOUT.belt.x0);

  // ---------- actions ----------
  function buy(room, p, itemId) {
    const now = Date.now();
    const idx = room.belt.findIndex((b) => b.id === itemId);
    if (idx < 0) return note(p, 'gone', [], 'error', 'tick');
    const item = room.belt[idx];
    if (Math.hypot(beltX(item, now) - p.x, LAYOUT.belt.y - p.y) > 150) return note(p, 'tooFar', [], 'error', 'tick');
    if (p.carry) return note(p, 'carrying', [], 'error', 'tick');
    const price = priceOf(item.n, item.m);
    if (p.cash < price) return note(p, 'noCash', [price], 'error', 'tick');
    const slot = freeSlot(p);
    if (slot < 0) return note(p, 'full', [], 'error', 'tick');
    p.cash -= price;
    p.slots[slot] = { n: item.n, m: item.m, prot: 0 };
    room.belt.splice(idx, 1);
    broadcast(room, { t: 'br', id: itemId });
    room.basesDirty = true;
    p.saveDirty = true;
    const order = rarById[nugById[item.n].rarity].order;
    note(p, 'bought', [item.n, item.m], order >= 5 ? 'epic' : 'success', order >= 5 ? 'cash' : 'coin');
    if (order >= 6) for (const o of room.players.values()) if (o !== p) note(o, 'boughtAll', [p.name, item.n], 'epic', 'sparkle');
  }

  function sell(p, slot) {
    const x = p.slots[slot];
    if (!x) return;
    if (!inBase(p, p.base, 20)) return note(p, 'goHome', [], 'error', 'tick');
    const gain = Math.floor(priceOf(x.n, x.m) * C.base.SellRatio);
    p.slots[slot] = null;
    p.cash += gain;
    p.saveDirty = true;
    p.room.basesDirty = true;
    note(p, 'sold', [x.n, gain], 'success', 'coins');
  }

  function lock(room, p) {
    const now = Date.now();
    if (!inBase(p, p.base, 20)) return note(p, 'goHome', [], 'error', 'tick');
    if (p.lockUntil > now) return;
    if (p.lockCd > now) return note(p, 'lockCd', [Math.ceil((p.lockCd - now) / 1000)], 'error', 'tick');
    p.lockUntil = now + C.base.LockDuration * 1000;
    p.lockCd = p.lockUntil + C.base.LockCooldown * 1000;
    room.basesDirty = true;
    note(p, 'locked', [C.base.LockDuration], 'success', 'slam');
  }

  function startSteal(room, p, baseIdx, slot) {
    const now = Date.now();
    if (p.carry || p.stunUntil > now) return;
    const owner = baseOwner(room, baseIdx);
    if (!owner || owner === p) return;
    const x = owner.slots[slot];
    if (!x) return;
    if (owner.lockUntil > now) return note(p, 'baseLocked', [], 'error', 'tick');
    if (x.prot > now) return note(p, 'protected', [Math.ceil((x.prot - now) / 1000)], 'error', 'tick');
    if (dist(p, LAYOUT.bases[baseIdx].slots[slot]) > 110) return note(p, 'tooFar', [], 'error', 'tick');
    p.hold = { owner: owner.id, slot, start: now };
  }

  function returnCarry(room, p) {
    const c = p.carry;
    p.carry = null;
    if (!c) return;
    const owner = room.players.get(c.from);
    if (owner) {
      const s = owner.slots[c.slot] ? freeSlot(owner) : c.slot;
      if (s >= 0) {
        owner.slots[s] = { n: c.n, m: c.m, prot: Date.now() + C.base.StealProtect * 1000 };
        owner.saveDirty = true;
        note(owner, 'recovered', [c.n], 'success', 'ding');
      }
    }
    room.basesDirty = true;
  }

  function bat(room, p) {
    const now = Date.now();
    if (now < p.batCd || p.stunUntil > now) return;
    p.batCd = now + C.base.BatCooldown * 1000;
    broadcast(room, { t: 'fx', k: 'swing', id: p.id });
    for (const o of room.players.values()) {
      if (o === p || dist(o, p) > C.batRange || o.stunUntil > now) continue;
      o.stunUntil = now + 900;
      const d = Math.max(1, dist(o, p));
      o.x = clampX(o.x + ((o.x - p.x) / d) * 90);
      o.y = clampY(o.y + ((o.y - p.y) / d) * 90);
      o.hold = null;
      send(o, { t: 'tp', x: o.x, y: o.y, stun: 900 });
      broadcast(room, { t: 'fx', k: 'bonk', id: o.id });
      if (o.carry) {
        note(o, 'dropped', [], 'error', 'boing');
        returnCarry(room, o);
      } else note(o, 'hit', [p.name], 'error', 'boing');
    }
  }

  function rebirth(room, p) {
    const req = getRebirth(p.reb + 1);
    if (p.carry) return note(p, 'carrying', [], 'error', 'tick');
    if (p.cash < req.cost) return note(p, 'rebCost', [req.cost], 'error', 'tick');
    const order = rarById[req.rarity].order;
    const have = p.slots.filter((x) => x && rarById[nugById[x.n].rarity].order >= order).length;
    if (have < req.count) return note(p, 'rebReq', [req.count, req.rarity], 'error', 'tick');
    p.slots = new Array(C.base.MaxSlots).fill(null);
    p.reb += 1;
    p.cash = game.startingCash;
    p.saveDirty = true;
    room.basesDirty = true;
    note(p, 'rebOk', [p.reb, Math.round(req.totalBonus * 100)], 'epic', 'sparkle');
    for (const o of room.players.values()) if (o !== p) note(o, 'rebAll', [p.name, p.reb], 'info');
  }

  function startEvent(room, id) {
    const ev = evById[id];
    if (!ev) return;
    room.event = { id, until: Date.now() + ev.duration * 1000 };
    broadcast(room, { t: 'ev', e: room.event });
    noteAll(room, 'eventStart', [id], 'epic', 'boom');
    if (ev.spawnRarity) spawnBelt(room, ev.spawnRarity);
  }

  const clampX = (x) => Math.max(20, Math.min(LAYOUT.W - 20, x));
  const clampY = (y) => Math.max(20, Math.min(LAYOUT.H - 20, y));

  // les non-propriétaires sont repoussés hors d'une base verrouillée
  function pushOutOfLocked(room, p, now) {
    for (const o of room.players.values()) {
      if (o === p || o.lockUntil <= now) continue;
      const L = LAYOUT.bases[o.base];
      if (!inBase(p, o.base, 22)) continue;
      const exitY = L.top ? L.y + L.h + 26 : L.y - 26;
      const opts = [[L.x - 26, p.y], [L.x + L.w + 26, p.y], [p.x, exitY]];
      opts.sort((a, b) => Math.hypot(a[0] - p.x, a[1] - p.y) - Math.hypot(b[0] - p.x, b[1] - p.y));
      p.x = clampX(opts[0][0]); p.y = clampY(opts[0][1]);
      p.hold = null;
      return true;
    }
    return false;
  }

  // ---------- messages des joueurs ----------
  function onMessage(room, p, msg) {
    const now = Date.now();
    if (now - p.msgWindow > 1000) { p.msgWindow = now; p.msgCount = 0; }
    if (++p.msgCount > 80) return;
    switch (msg.t) {
      case 'pos': {
        if (p.stunUntil > now) return;
        const x = Number(msg.x), y = Number(msg.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const dt = Math.min(0.5, (now - p.lastPos) / 1000);
        p.lastPos = now;
        const max = C.speed * (p.carry ? C.base.CarrySpeedMult : 1) * dt * 1.35 + 12;
        const d = Math.hypot(x - p.x, y - p.y);
        const k = d > max ? max / d : 1;
        p.x = clampX(p.x + (x - p.x) * k);
        p.y = clampY(p.y + (y - p.y) * k);
        if (pushOutOfLocked(room, p, now) || k < 1) send(p, { t: 'tp', x: p.x, y: p.y });
        if (p.hold && dist(p, LAYOUT.bases[room.players.get(p.hold.owner)?.base ?? 0].slots[p.hold.slot]) > 130) p.hold = null;
        break;
      }
      case 'buy': return buy(room, p, Number(msg.id));
      case 'sell': return sell(p, Number(msg.slot));
      case 'lock': return lock(room, p);
      case 'steal': return startSteal(room, p, Number(msg.base), Number(msg.slot));
      case 'stealStop': p.hold = null; return;
      case 'bat': return bat(room, p);
      case 'rebirth': return rebirth(room, p);
      case 'admin': return adminTool(room, p, msg);
    }
  }

  function adminTool(room, p, msg) {
    if (!p.admin) return;
    switch (msg.a) {
      case 'cash': p.cash += Math.min(1e15, Math.max(0, Number(msg.v) || 0)); p.saveDirty = true; break;
      case 'event': startEvent(room, msg.v); break;
      case 'spawn': if (rarById[msg.v]) spawnBelt(room, msg.v); break;
      case 'reset': p.cash = game.startingCash; p.reb = 0; p.slots = new Array(C.base.MaxSlots).fill(null); p.saveDirty = true; room.basesDirty = true; break;
      case 'bots': for (const o of [...room.players.values()]) if (o.bot) removePlayer(room, o); room.nextBotCheck = Date.now() + 120000; break;
    }
    note(p, 'adminOk', [msg.a], 'success', 'ding');
  }

  // ---------- bots ----------
  function botThink(room, b, now) {
    const ai = b.ai;
    if (b.stunUntil > now) return;
    let target = null;
    // défense : chasser un voleur de sa base
    for (const o of room.players.values()) {
      if (o.carry && o.carry.from === b.id && dist(o, b) < 500) { target = o; if (dist(o, b) < C.batRange * 0.9) bat(room, b); }
    }
    if (!target && b.lockCd <= now) {
      for (const o of room.players.values()) if (o !== b && !o.bot && inBase(o, b.base, 120) && Math.random() < 0.02) lock(room, b);
    }
    if (!target && b.carry) target = LAYOUT.bases[b.base].spawn;
    if (!target && ai.mode === 'steal') {
      const victim = room.players.get(ai.victim);
      const x = victim && victim.slots[ai.slot];
      if (!victim || !x || victim.lockUntil > now || x.prot > now || now > ai.giveUp) { ai.mode = 'shop'; ai.stealAt = now + rnd(45, 90) * 1000; }
      else {
        target = LAYOUT.bases[victim.base].slots[ai.slot];
        if (dist(b, target) < 70 && !b.hold) startSteal(room, b, victim.base, ai.slot);
        if (b.hold) target = null;
      }
    }
    if (!target && ai.mode === 'shop' && now > ai.stealAt) {
      const victims = [...room.players.values()].filter((o) => o !== b && o.lockUntil <= now && o.slots.some((x) => x && x.prot <= now));
      if (victims.length) {
        const v = victims[Math.floor(Math.random() * victims.length)];
        const slots = v.slots.map((x, i) => (x && x.prot <= now ? i : -1)).filter((i) => i >= 0);
        Object.assign(ai, { mode: 'steal', victim: v.id, slot: slots[Math.floor(Math.random() * slots.length)], giveUp: now + 25000 });
      } else ai.stealAt = now + 30000;
    }
    if (!target && ai.mode === 'shop') {
      if (freeSlot(b) < 0) {
        // base pleine : revendre le moins rentable
        let worst = -1;
        b.slots.forEach((x, i) => { if (x && (worst < 0 || incomeOf(x.n, x.m) < incomeOf(b.slots[worst].n, b.slots[worst].m))) worst = i; });
        if (worst >= 0 && b.cash > priceOf(b.slots[worst].n, b.slots[worst].m) * 2) {
          if (inBase(b, b.base)) sell(b, worst); else target = LAYOUT.bases[b.base].spawn;
        }
      } else {
        let best = null;
        for (const it of room.belt) {
          const x = beltX(it, now);
          if (x > LAYOUT.belt.x1 - 250 || priceOf(it.n, it.m) > b.cash) continue;
          if (!best || priceOf(it.n, it.m) > priceOf(best.n, best.m)) best = it;
        }
        if (best) {
          const bx = beltX(best, now + 800);
          target = { x: bx, y: LAYOUT.belt.y + (LAYOUT.bases[b.base].top ? -50 : 50) };
          if (Math.hypot(beltX(best, now) - b.x, LAYOUT.belt.y - b.y) < 120) buy(room, b, best.id);
        } else target = LAYOUT.bases[b.base].spawn;
      }
    }
    if (target) {
      const d = dist(b, target);
      const sp = C.speed * 0.85 * (b.carry ? C.base.CarrySpeedMult : 1) * (TICK / 1000);
      if (d > 4) { b.x = clampX(b.x + ((target.x - b.x) / d) * Math.min(sp, d)); b.y = clampY(b.y + ((target.y - b.y) / d) * Math.min(sp, d)); }
    }
    pushOutOfLocked(room, b, now);
  }

  function manageBots(room, now) {
    if (now < room.nextBotCheck) return;
    room.nextBotCheck = now + 3000;
    const h = humans(room);
    const bots = [...room.players.values()].filter((p) => p.bot);
    if (h === 0) { for (const b of bots) removePlayer(room, b); return; }
    if (h + bots.length < MIN_PLAYERS) {
      const used = new Set(bots.map((b) => b.name));
      const name = BOT_NAMES.find((n) => !used.has(n + ' 🤖')) || 'Bot';
      const save = { cash: 400 + Math.floor(Math.random() * 600), reb: 0, slots: new Array(C.base.MaxSlots).fill(null) };
      addPlayer(room, { name: name + ' 🤖', bot: true, save });
    } else if (h + bots.length > MIN_PLAYERS && bots.length) removePlayer(room, bots[0]);
  }

  // ---------- boucle ----------
  function step(room) {
    const now = Date.now();
    room.frame++;
    if (now >= room.nextSpawn) { spawnBelt(room); room.nextSpawn = now + C.conveyor.SpawnInterval * 1000; }
    const travel = C.conveyor.TravelTime * 1000;
    while (room.belt.length && now - room.belt[0].t0 > travel) broadcast(room, { t: 'br', id: room.belt.shift().id });
    if (room.event && room.event.until <= now) { room.event = null; broadcast(room, { t: 'ev', e: null }); }
    if (!room.event && now >= room.nextEvent) {
      const pool = game.events;
      startEvent(room, pool[Math.floor(Math.random() * pool.length)].id);
      room.nextEvent = now + rnd(5, 9) * 60000;
    }
    manageBots(room, now);

    const dt = TICK / 1000;
    for (const p of room.players.values()) {
      p.cash += incomePerSec(p) * dt;
      if (p.lockUntil && p.lockUntil <= now && p.lockUntil > now - TICK) { room.basesDirty = true; note(p, 'unlocked', [], 'info', 'boing'); }
      if (p.bot && room.frame % 2 === 0) botThink(room, p, now);
      // vol en cours
      if (p.hold && now - p.hold.start >= C.base.StealHold * 1000) {
        const owner = room.players.get(p.hold.owner);
        const x = owner && owner.slots[p.hold.slot];
        if (owner && x && owner.lockUntil <= now && x.prot <= now) {
          owner.slots[p.hold.slot] = null;
          owner.saveDirty = true;
          p.carry = { n: x.n, m: x.m, from: owner.id, slot: p.hold.slot };
          room.basesDirty = true;
          note(owner, 'alarm', [p.name, x.n], 'error', 'glitch');
          note(p, 'carryGo', [x.n], 'success', 'swoosh');
        }
        p.hold = null;
      }
      // livraison dans sa base
      if (p.carry && inBase(p, p.base)) {
        const s = freeSlot(p);
        if (s >= 0) {
          p.slots[s] = { n: p.carry.n, m: p.carry.m, prot: now + C.base.StealProtect * 1000 };
          note(p, 'stealOk', [p.carry.n], 'epic', 'cash');
          const victim = room.players.get(p.carry.from);
          if (victim) note(victim, 'stolen', [p.name, p.carry.n], 'error', 'boing');
          p.carry = null;
          p.saveDirty = true;
          room.basesDirty = true;
        } else if (!p.fullWarned) { p.fullWarned = true; note(p, 'full', [], 'error', 'tick'); }
      } else p.fullWarned = false;
    }

    if (room.basesDirty && room.frame % 2 === 0) {
      room.basesDirty = false;
      const b = [];
      for (let i = 0; i < 8; i++) {
        const o = baseOwner(room, i);
        b.push(o ? { o: o.id, name: o.name, lock: o.lockUntil, max: slotCount(o.reb), s: o.slots.map((x) => (x ? [x.n, x.m, x.prot] : 0)) } : null);
      }
      broadcast(room, { t: 'b', b });
    }
    if (room.frame % SNAP_EVERY === 0) {
      const ps = [...room.players.values()].map((p) => [p.id, p.name, Math.round(p.x), Math.round(p.y), p.carry ? p.carry.n : 0, p.carry ? p.carry.m : 0,
        p.stunUntil > now ? 1 : 0, p.base, p.seed, p.bot ? 1 : 0, p.hold ? Math.min(1, (now - p.hold.start) / (C.base.StealHold * 1000)) : 0, p.reb]);
      for (const p of room.players.values()) {
        if (!p.ws) continue;
        send(p, { t: 's', now, p: ps, me: { cash: Math.floor(p.cash), ips: incomePerSec(p), reb: p.reb, max: slotCount(p.reb), lockUntil: p.lockUntil, lockCd: p.lockCd, batCd: p.batCd, next: getRebirth(p.reb + 1) } });
        if (p.saveDirty && now - p.lastSaveSent > 3000) { p.saveDirty = false; p.lastSaveSent = now; send(p, { t: 'save', s: packSave(p) }); }
      }
      // sauvegarde régulière même sans changement (l'argent monte)
      for (const p of room.players.values()) if (p.ws && now - p.lastSaveSent > 15000) { p.lastSaveSent = now; send(p, { t: 'save', s: packSave(p) }); }
    }
  }

  const timer = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      if (humans(room) === 0) {
        if (!room.emptySince) room.emptySince = now;
        if (now - room.emptySince > 60000) { rooms.delete(room.code); continue; }
      } else room.emptySince = 0;
      try { step(room); } catch (e) { console.error('[jeu]', e); }
    }
  }, TICK);
  timer.unref();

  // ---------- connexion d'un joueur ----------
  function connect(ws, req) {
    const admin = isAdmin(req);
    let room = null, me = null;
    ws.on('message', (text) => {
      let msg;
      try { msg = JSON.parse(text); } catch { return; }
      if (!me) {
        if (msg.t !== 'join') return;
        const name = String(msg.name || '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 16) || 'Joueur';
        const code = String(msg.room || 'public').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 12) || 'public';
        room = pickRoom(code);
        if (!room) return ws.send(JSON.stringify({ t: 'full' })), ws.close();
        const save = unpackSave(msg.save);
        me = addPlayer(room, { name, ws, save, admin });
        if (!me) return ws.send(JSON.stringify({ t: 'full' })), ws.close();
        me.room = room;
        ws.send(JSON.stringify({
          t: 'welcome', id: me.id, room: room.code, admin, now: Date.now(), layout: LAYOUT,
          rules: { speed: C.speed, carryMult: C.base.CarrySpeedMult, batRange: C.batRange, hold: C.base.StealHold, travel: C.conveyor.TravelTime, maxSlots: C.base.MaxSlots, lockDuration: C.base.LockDuration },
          belt: room.belt, event: room.event, global, restored: !!save,
          data: { nuggets: game.nuggets, rarities: game.rarityDefs, mutations: game.mutations, events: game.events },
        }));
        room.basesDirty = true;
        me.saveDirty = true;
        noteAll(room, 'join', [name], 'info');
        return;
      }
      onMessage(room, me, msg);
    });
    ws.on('close', () => { if (me && room) removePlayer(room, me); });
  }

  // ---------- commandes de la console admin ----------
  function command(cmd) {
    for (const room of rooms.values()) {
      if (cmd.cmd === 'event') startEvent(room, cmd.id);
      if (cmd.cmd === 'announce') for (const p of room.players.values()) note(p, 'admin', [cmd.fr, cmd.en], 'epic', 'pophi');
      if (cmd.cmd === 'shutdown') for (const p of room.players.values()) if (p.ws) { note(p, 'admin', [cmd.fr, cmd.en], 'epic'); setTimeout(() => p.ws && p.ws.close(), 1500); }
    }
    if (cmd.cmd === 'mult') {
      global = { mult: Math.max(1, Math.min(10, Number(cmd.value) || 1)), until: (Number(cmd.untilTs) || 0) * 1000 };
      for (const room of rooms.values()) broadcast(room, { t: 'gm', g: global });
    }
  }

  function stats() {
    let players = 0, bots = 0;
    const list = [];
    for (const room of rooms.values()) {
      const h = humans(room);
      players += h;
      bots += room.players.size - h;
      if (h) list.push({ code: room.code, players: h, names: [...room.players.values()].filter((p) => !p.bot).map((p) => p.name) });
    }
    return { players, bots, rooms: list };
  }

  return { connect, command, stats, _rooms: rooms, _unpackSave: unpackSave, _packSave: packSave, LAYOUT };
}

module.exports = { createWebGame, PX };
