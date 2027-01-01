// Robot fantôme : rejoue en parallèle, sur les prix réels, la stratégie choisie pour chaque marché
// (mêmes réglages, mêmes signaux) avec des exécutions virtuelles, que le vrai robot soit en marche
// ou non. Chaque trade qu'il aurait lancé devient une « prédiction » suivie jusqu'à sa clôture, avec
// son résultat et ce qui s'est passé en vrai : exécuté, refusé pour marge, robot arrêté…
//
// Limites : exécutions au cours acheteur/vendeur du moment (sans glissement), résultat en unités de
// prix × taille (USD), non converti dans la devise du compte.

import { newBasket, step, onFilled, onClosed } from './strategy.js';
import { newTrend, trendStep } from './turtle.js';
import { newIct, ictStep } from './ict.js';
import { newGtrend, gtStep } from './goldtrend.js';

// Marge exigée par Capital.com pour un particulier (UE) : or 1:20, crypto 1:2.
export const MARGIN_RATE = { GOLD: 0.05, BTCUSD: 0.5 };
export const MARGIN_ERR = /marg|fund|insufficient|not.?enough|balance|risk.?check/i;
const MAX_PREDS = 300;

export function newShadow(epic) {
  return { epic, mode: null, basket: newBasket(epic), trend: newTrend(), ict: newIct(), gt: newGtrend(), pos: [], seq: 0, cur: null, used: 0, real: 0 };
}

const px = (dir, q, open) => ((dir > 0) === open ? q.ask : q.bid);
const mark = (p, q) => (p.dir > 0 ? (q.bid - p.level) * p.size : (p.level - q.ask) * p.size);

/**
 * ctx = { now, quote, ind, barTime, days, newsBlock, rules, decimals, account, attempt, robotOn, halted, canTrade }
 * attempt : dernière tentative d'ouverture réelle de ce cycle { ok, error } (ou null).
 */
export function shadowStep(sh, s, preds, ctx) {
  const q = ctx.quote;
  if (!q || !Number.isFinite(q.bid) || (q.status && q.status !== 'TRADEABLE')) return;
  const cfg = s.cfg;
  if (sh.mode !== cfg.mode) {
    // changement de stratégie : l'ancienne prédiction ouverte est abandonnée
    const cur = preds.find((p) => p.id === sh.cur);
    if (cur && !cur.closedAt) Object.assign(cur, { closedAt: ctx.now, exit: null, profit: null, closeReason: 'abandon', floating: 0 });
    Object.assign(sh, newShadow(sh.epic), { mode: cfg.mode, seq: sh.seq });
  }
  if (cfg.mode === 'trend') trendShadow(sh, s, preds, ctx);
  else if (cfg.mode === 'ict') ictShadow(sh, s, preds, ctx);
  else if (cfg.mode === 'gtrend') gtShadow(sh, s, preds, ctx);
  else basketShadow(sh, s, preds, ctx);
  const cur = preds.find((p) => p.id === sh.cur);
  if (cur && !cur.closedAt) cur.floating = (sh.real || 0) + sh.pos.reduce((a, p) => a + mark(p, q), 0);
}

function openRecord(sh, s, preds, ctx, dir, size, level) {
  const need = size * level * (MARGIN_RATE[s.epic] ?? 0.2);
  const free = ctx.account?.available ?? NaN;
  let exec;
  let note = '';
  const at = ctx.attempt;
  if (at) {
    if (at.ok) exec = 'executed';
    else if (MARGIN_ERR.test(at.error || '')) { exec = 'margin'; note = at.error; } else { exec = 'refused'; note = at.error; }
  } else if (!ctx.robotOn) exec = 'off';
  else if (ctx.halted) exec = 'halted';
  else if (!ctx.canTrade) { exec = 'off'; note = 'trading réel désarmé ou mode couverture inactif'; } else if (Number.isFinite(free) && free < need) { exec = 'margin'; note = 'marge libre insuffisante'; } else exec = 'missed';
  const r = {
    id: `${s.epic}-${ctx.now}-${++sh.seq}`, epic: s.epic, mode: s.cfg.mode, dir, size, entry: level, openedAt: ctx.now,
    closedAt: null, exit: null, profit: null, floating: 0, layers: 1, exec, note,
    marginNeed: +need.toFixed(2), marginFree: Number.isFinite(free) ? +free.toFixed(2) : null, marginShort: Number.isFinite(free) && free < need,
  };
  sh.used = need;
  sh.cur = r.id;
  preds.push(r);
  if (preds.length > MAX_PREDS) preds.splice(0, preds.length - MAX_PREDS);
  return r;
}

function closeRecord(sh, preds, ctx, profit, exit, reason) {
  const r = preds.find((p) => p.id === sh.cur);
  if (r) Object.assign(r, { closedAt: ctx.now, exit, profit: +profit.toFixed(2), floating: 0, closeReason: reason });
  sh.cur = null;
  sh.used = 0;
}

// ---------- couverture à paniers (modes auto / volatil) ----------
function basketShadow(sh, s, preds, ctx) {
  const q = ctx.quote;
  const b = sh.basket;
  const floating = sh.pos.reduce((a, p) => a + mark(p, q), 0);
  const res = step(b, s.cfg, {
    now: ctx.now, bid: q.bid, ask: q.ask, ind: ctx.ind, barTime: ctx.barTime, floating,
    alive: new Set(sh.pos.map((p) => p.id)), enabled: true, newsBlock: ctx.newsBlock, rules: ctx.rules, decimals: ctx.decimals,
  });
  for (const a of res.actions) {
    if (a.type === 'open') {
      const level = px(a.dir, q, true);
      const id = `V${++sh.seq}`;
      sh.pos.push({ id, dir: a.dir, size: a.size, level });
      onFilled(b, s.cfg, a, { dealId: id, level, size: a.size, time: ctx.now }, ctx.ind, ctx.rules);
      if (a.layer === 1) openRecord(sh, s, preds, ctx, a.dir, a.size, level);
      else layerAdded(sh, s, preds, ctx, a.size, level);
    } else if (a.type === 'closeAll') {
      closeRecord(sh, preds, ctx, floating, (q.bid + q.ask) / 2, a.reason);
      sh.pos = [];
      onClosed(b, s.cfg, ctx.now);
    }
  }
}

function layerAdded(sh, s, preds, ctx, size, level) {
  const r = preds.find((p) => p.id === sh.cur);
  if (!r) return;
  r.layers = sh.pos.length;
  sh.used += size * level * (MARGIN_RATE[s.epic] ?? 0.2);
  r.marginNeed = +sh.used.toFixed(2);
  const free = ctx.account?.available;
  if (Number.isFinite(free) && free < r.marginNeed && !r.marginShort) {
    r.marginShort = true;
    r.note = r.note || `marge insuffisante dès la couche L${r.layers}`;
    if (r.exec === 'executed' && ctx.robotOn) r.note = `couche L${r.layers} : marge libre insuffisante`;
  }
}

// ---------- tendance (Turtle) ----------
function trendShadow(sh, s, preds, ctx) {
  const q = ctx.quote;
  const tr = sh.trend;
  const res = trendStep(tr, s.cfg, {
    now: ctx.now, days: ctx.days, bid: q.bid, ask: q.ask, alive: null, enabled: true,
    equity: ctx.account?.equity ?? 0, rules: ctx.rules, maxSpread: s.cfg.maxSpread,
  });
  for (const a of res.actions) {
    if (a.type === 'open') {
      const level = px(a.dir, q, true);
      const id = `V${++sh.seq}`;
      sh.pos = [{ id, dir: a.dir, size: a.size, level }];
      tr.pos = { dealId: id, dir: a.dir, size: a.size, level, stop: a.stop, brokerStop: false, time: ctx.now };
      tr.want = null;
      openRecord(sh, s, preds, ctx, a.dir, a.size, level);
    } else if (a.type === 'close' && tr.pos) {
      const p = tr.pos;
      const exit = px(p.dir, q, false);
      closeRecord(sh, preds, ctx, p.dir * (exit - p.level) * p.size, exit, a.reason);
      tr.pos = null;
      sh.pos = [];
    }
  }
}

// ---------- Smart Money (FVG / OTE) ----------
// Courtier virtuel : chaque morceau se ferme à son TP ou au stop (remonté à l'entrée après TP1).
function ictShadow(sh, s, preds, ctx) {
  const q = ctx.quote;
  const st = sh.ict;
  const p = st.pos;
  if (p) {
    for (const l of sh.pos.slice()) {
      const x = px(p.dir, q, false);
      const exit = p.dir * (x - p.stop) <= 0 ? p.stop : p.dir * (x - l.tp) >= 0 ? l.tp : null;
      if (exit === null) continue;
      sh.real += p.dir * (exit - p.entry) * l.size;
      sh.pos = sh.pos.filter((y) => y !== l);
    }
  }
  const res = ictStep(st, s.cfg, {
    now: ctx.now, m5: s.m5, h1: s.h1, bid: q.bid, ask: q.ask, alive: new Set(sh.pos.map((l) => l.id)), enabled: true,
    equity: ctx.account?.equity ?? 0, rules: ctx.rules, maxSpread: s.cfg.maxSpread,
  });
  if (res.gone) {
    closeRecord(sh, preds, ctx, sh.real, res.gone.legs.some((l) => l.closed === 'tp') ? res.gone.legs.filter((l) => l.closed === 'tp').pop().tp : res.gone.stop, res.gone.legs.some((l) => l.closed === 'tp') ? 'tp' : 'stop');
    sh.real = 0;
  }
  for (const a of res.actions) {
    if (a.type === 'open') {
      const level = px(a.dir, q, true);
      const legs = a.legs.map((l) => ({ ...l, dealId: `V${++sh.seq}`, closed: null }));
      st.pos = { strat: a.strat, dir: a.dir, entry: level, stop: a.stop, target: a.target, legs, brokerStop: true, be: false, time: ctx.now };
      sh.pos = legs.map((l) => ({ id: l.dealId, dir: a.dir, size: l.size, level, tp: l.tp }));
      sh.real = 0;
      const r = openRecord(sh, s, preds, ctx, a.dir, legs.reduce((x, l) => x + l.size, 0), level);
      Object.assign(r, { layers: legs.length, strat: a.strat, stop: a.stop, target: a.target });
    } else if (a.type === 'close' && st.pos) {
      const exit = px(st.pos.dir, q, false);
      for (const l of sh.pos) sh.real += st.pos.dir * (exit - st.pos.entry) * l.size;
      closeRecord(sh, preds, ctx, sh.real, exit, a.reason);
      st.pos = null;
      sh.pos = [];
      sh.real = 0;
    }
  }
}

// ---------- Tendance lente (or) ----------
function gtShadow(sh, s, preds, ctx) {
  const q = ctx.quote;
  const st = sh.gt;
  const res = gtStep(st, s.cfg, {
    now: ctx.now, days: ctx.days, bid: q.bid, ask: q.ask, alive: null, enabled: true,
    equity: ctx.account?.equity ?? 0, rules: ctx.rules, maxSpread: s.cfg.maxSpread,
  });
  const closeLegs = () => {
    const exit = px(1, q, false);
    for (const l of sh.pos) sh.real += (exit - l.level) * l.size;
    sh.pos = [];
    st.legs = [];
    return exit;
  };
  const add = (size) => {
    const level = px(1, q, true);
    const id = `V${++sh.seq}`;
    sh.pos.push({ id, dir: 1, size, level });
    st.legs.push({ dealId: id, size, level, time: ctx.now });
    st.want = null;
    if (!sh.cur) { sh.real = 0; openRecord(sh, s, preds, ctx, 1, size, level); } else layerAdded(sh, s, preds, ctx, size, level);
  };
  for (const a of res.actions) {
    if (a.type === 'add') add(a.size);
    else if (a.type === 'rebuild') { closeLegs(); add(a.size); }
    else if (a.type === 'closeAll' && sh.cur) {
      const exit = closeLegs();
      closeRecord(sh, preds, ctx, sh.real, exit, a.reason);
      sh.real = 0;
    }
  }
}
