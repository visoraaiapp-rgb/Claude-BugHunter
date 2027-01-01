// Mode « Smart Money » (or) : les 2 setups de la vidéo D.A.B Academy du 30 décembre, sur bougies
// M5 et H1. Moteur pur, comme turtle.js : il reçoit l'état du marché et renvoie des actions.
// Mêmes règles que scripts/ict.py (backtest), heures en UTC (Paris = UTC+1 en hiver).
//
// A — FVG H1 + Asian High liquidé + IFVG M5 (trade 1 de la vidéo, 7h35 Paris)
//  1. Un FVG H1 baissier formé dans les 48 h, intact jusqu'à l'ouverture de l'Asie (00:00).
//  2. Le plus haut de la session de Tokyo (00:00-06:00 UTC = 9h-15h Tokyo) est juste sous ce FVG (à moins de 0,5 ATR H1) ou dedans.
//  3. Londres (06:00-11:00) dépasse l'Asian High et entre dans le FVG, sans clôture M5 au-dessus.
//  4. Un FVG M5 haussier de la poussée est cassé en clôture (IFVG M5) → VENTE.
//  Stop au-dessus du plus haut de la chasse, objectif final l'Asian Low. Symétrique à l'achat.
//
// B — OTE H1 + IFVG M5 (trade 2 de la vidéo, 16h20 Paris)
//  1. Jambe du jour : du plus haut de Londres au plus bas suivant, d'au moins 3 ATR H1.
//  2. Fibonacci : le prix remonte dans l'OTE 62-79 % sans dépasser le plus haut.
//  3. Un FVG M5 haussier de la remontée est cassé en clôture (IFVG M5) → VENTE, 12:00-17:00.
//  Stop au-dessus du plus haut de la remontée, objectif final le bas de la jambe. Symétrique.
//
// Gestion : 3 morceaux, TP1 / TP2 / TP3 au tiers, aux deux tiers et à l'objectif (posés chez le
// courtier), stop remis à l'entrée après TP1, gain/risque ≥ 1,5, un trade par setup et par jour,
// clôture de ce qui reste à 20:00 UTC.

import { trendSize } from './turtle.js';

// tokyoStart / tokyoEnd : session de Tokyo en heures UTC (1-6 = 02h-07h Paris en hiver).
export const ICT = { riskPct: 1, maxRiskPct: 2, minRR: 1.5, legAtr: 3, stratA: true, stratB: true, closeHour: 20, bStart: 12, tokyoStart: 1, tokyoEnd: 6 };
const H = 3600e3;
const M5 = 300e3;
const BUF = 0.5;
const hourOf = (t) => new Date(t).getUTCHours();
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const D = (dir) => (dir > 0 ? 'ACHAT' : 'VENTE');
const f = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');

export function newIct() {
  return { pos: null, done: {}, lastBar: 0, radar: null, failUntil: 0 };
}

/** ATR(14) des bougies H1 closes avant l'instant t. */
export function atrH1(h1, t, n = 14) {
  const lim = t - (t % H);
  let i = -1;
  for (let k = h1.length - 1; k >= 0; k--) if (h1[k].t + H <= lim) { i = k; break; }
  if (i < n) return null;
  let s = 0;
  for (let j = i - n + 1; j <= i; j++) {
    const pc = h1[j - 1].c;
    s += Math.max(h1[j].h - h1[j].l, Math.abs(h1[j].h - pc), Math.abs(h1[j].l - pc));
  }
  return s / n;
}

/** FVG H1 : { t (formé à), dir (-1 baissier), lo, hi }. */
export function fvgsH1(h1) {
  const out = [];
  for (let i = 2; i < h1.length; i++) {
    const a = h1[i - 2];
    const c = h1[i];
    if (a.l > c.h) out.push({ t: c.t + H, dir: -1, lo: c.h, hi: a.l });
    else if (a.h < c.l) out.push({ t: c.t + H, dir: 1, lo: a.h, hi: c.l });
  }
  return out;
}

function untouched(fv, h1, until) {
  for (const b of h1) {
    if (b.t < fv.t) continue;
    if (b.t >= until) break;
    if ((fv.dir < 0 && b.h >= fv.lo) || (fv.dir > 0 && b.l <= fv.hi)) return false;
  }
  return true;
}

/** FVG M5 de sens want dans bars : [{ i, lo, hi }]. */
function m5Fvgs(bars, want) {
  const out = [];
  for (let i = 2; i < bars.length; i++) {
    const a = bars[i - 2];
    const c = bars[i];
    if (want > 0 && a.h < c.l) out.push({ i, lo: a.h, hi: c.l });
    if (want < 0 && a.l > c.h) out.push({ i, lo: c.h, hi: a.l });
  }
  return out;
}

const signal = (strat, dir, b, stop, target, minRR) => {
  const entry = b.c;
  const rr = Math.abs(target - entry) / Math.abs(entry - stop);
  if (dir * (target - entry) <= 0 || !(rr >= minRR)) return { strat, skip: true, t: b.t, why: `gain/risque ${f(rr, 1)} < ${minRR}` };
  return { strat, dir, t: b.t, close: b.c, stop, target, rr };
};

/**
 * Setup A sur les bougies M5 closes du jour (UTC) et les H1 closes.
 * Renvoie le premier déclenchement du jour { strat, dir, t, close, stop, target } (ou { skip })
 * ou null, avec radar.a = ce qu'on attend.
 */
export function scanA(bars, h1, cfg, radar = {}) {
  const t0 = cfg.tokyoStart ?? 0;
  const t1 = cfg.tokyoEnd ?? 6;
  const asia = bars.filter((b) => hourOf(b.t) >= t0 && hourOf(b.t) < t1);
  const lon = bars.filter((b) => hourOf(b.t) >= t1 && hourOf(b.t) < 11);
  if (asia.length < (t1 - t0) * 12 * 0.8 || !lon.length) { radar.a = `attente de la fin de la session de Tokyo (${t1 + 1} h Paris)`; return null; }
  const AH = Math.max(...asia.map((b) => b.h));
  const AL = Math.min(...asia.map((b) => b.l));
  const tLon = lon[0].t;
  const atr = atrH1(h1, tLon);
  if (!atr) { radar.a = 'historique H1 insuffisant'; return null; }
  const cands = fvgsH1(h1).filter((x) => x.t >= tLon - 48 * H && x.t <= tLon - H && x.hi - x.lo >= 0.15 * atr);
  const notes = [];
  for (const d of [-1, 1]) {
    const lvl = d < 0 ? AH : AL;
    let zones = cands.filter((x) => x.dir === d && (d < 0 ? x.lo - 0.5 * atr <= AH && AH < x.hi : x.lo < AL && AL <= x.hi + 0.5 * atr));
    zones = zones.filter((x) => untouched(x, h1, asia[0].t));
    if (!zones.length) continue;
    const fv = zones.reduce((p, x) => (Math.abs((x.dir < 0 ? x.lo : x.hi) - lvl) < Math.abs((p.dir < 0 ? p.lo : p.hi) - lvl) ? x : p));
    notes.push(`${d < 0 ? 'Asian High' : 'Asian Low'} ${f(lvl)} ${d < 0 ? 'sous' : 'sur'} FVG H1 ${f(fv.lo)}–${f(fv.hi)}`);
    const seq = [...asia.slice(-24), ...lon];
    let swept = false;
    let ext = null;
    let start = 0;
    for (let k = 24; k < seq.length; k++) {
      const b = seq[k];
      if (!swept && ((d < 0 && b.h > AH) || (d > 0 && b.l < AL))) { swept = true; ext = d < 0 ? b.h : b.l; start = k; }
      if (!swept) continue;
      ext = d < 0 ? Math.max(ext, b.h) : Math.min(ext, b.l);
      if ((d < 0 && b.c > fv.hi) || (d > 0 && b.c < fv.lo)) break;
      if ((d < 0 && ext < fv.lo) || (d > 0 && ext > fv.hi)) continue;
      const gaps = m5Fvgs(seq.slice(Math.max(0, start - 24), k), -d);
      if (!gaps.length) continue;
      const g = gaps[gaps.length - 1];
      if ((d < 0 && b.c < g.lo) || (d > 0 && b.c > g.hi)) {
        radar.a = notes.join(' · ');
        return signal('A', d, b, d < 0 ? ext + BUF : ext - BUF, d < 0 ? AL : AH, cfg.minRR);
      }
    }
  }
  radar.a = notes.length ? `${notes.join(' · ')} → attente de la chasse + IFVG M5 (06:00-11:00 UTC)` : `Tokyo ${f(AL)}–${f(AH)} : aucun FVG H1 intact juste au-dessus/au-dessous`;
  return null;
}

/** Setup B (jambe de Londres → OTE 62-79 % → IFVG M5). */
export function scanB(bars, cfg, radar = {}) {
  const lon = bars.filter((b) => hourOf(b.t) >= 6 && hourOf(b.t) < 11);
  const rest = bars.filter((b) => hourOf(b.t) >= 11 && hourOf(b.t) < 17);
  if (lon.length < 30 || !rest.length) { radar.b = 'attente de la fin de Londres (11:00 UTC)'; return null; }
  const atr = cfg._atrB;
  if (!atr) { radar.b = 'historique H1 insuffisant'; return null; }
  const notes = [];
  for (const d of [-1, 1]) {
    let k0 = 0;
    for (let k = 1; k < lon.length; k++) if (d < 0 ? lon[k].h > lon[k0].h : lon[k].l < lon[k0].l) k0 = k;
    const top = d < 0 ? lon[k0].h : lon[k0].l;
    const seq = [...lon.slice(k0), ...rest];
    let L = d < 0 ? seq[0].l : seq[0].h;
    let kL = 0;
    let ote = false;
    let ext = null;
    let dead = false;
    for (let k = 1; k < seq.length; k++) {
      const b = seq[k];
      if ((d < 0 && b.h > top) || (d > 0 && b.l < top)) { dead = true; break; }
      if ((d < 0 && b.l < L) || (d > 0 && b.h > L)) { L = d < 0 ? b.l : b.h; kL = k; ote = false; continue; }
      const leg = Math.abs(top - L);
      if (!ote) {
        if (leg >= cfg.legAtr * atr && ((d < 0 && b.h >= L + 0.62 * leg) || (d > 0 && b.l <= L - 0.62 * leg))) { ote = true; ext = d < 0 ? b.h : b.l; }
        continue;
      }
      ext = d < 0 ? Math.max(ext, b.h) : Math.min(ext, b.l);
      if (hourOf(b.t) < cfg.bStart) continue;
      const gaps = m5Fvgs(seq.slice(kL, k), -d);
      if (!gaps.length) continue;
      const g = gaps[gaps.length - 1];
      if ((d < 0 && b.c < g.lo) || (d > 0 && b.c > g.hi)) {
        radar.b = `jambe ${f(top)} → ${f(L)}`;
        return signal('B', d, b, d < 0 ? ext + BUF : ext - BUF, L + (d < 0 ? 0.2 : -0.2), cfg.minRR);
      }
    }
    if (!dead) {
      const leg = Math.abs(top - L);
      const z1 = L - d * 0.62 * leg;
      const z2 = L - d * 0.79 * leg;
      notes.push(`jambe ${d < 0 ? 'baissière' : 'haussière'} ${f(top)} → ${f(L)} (${f(leg / atr, 1)} ATR)${leg >= cfg.legAtr * atr ? ` · OTE ${f(Math.min(z1, z2))}–${f(Math.max(z1, z2))}${ote ? ' touchée' : ''}` : ''}`);
    }
  }
  radar.b = notes.length ? notes.join(' · ') : 'aucune jambe valide aujourd\'hui';
  return null;
}

/** Morceaux : 3 si la taille le permet (TP 1/3, 2/3, final), sinon 2 (1/3, final) ou 1 (final). */
export function splitLegs(total, rules = {}) {
  const step = rules.step || rules.minSize || 0.01;
  const min = rules.minSize || step;
  const dec = Math.max(0, (String(step).split('.')[1] || '').length);
  const n = Math.max(1, Math.min(3, Math.floor(total / min + 1e-9)));
  const part = +(Math.floor(total / n / step + 1e-9) * step).toFixed(dec);
  const sizes = Array(n).fill(part);
  sizes[n - 1] = +(total - part * (n - 1)).toFixed(dec);
  const fr = n === 3 ? [1 / 3, 2 / 3, 1] : n === 2 ? [1 / 3, 1] : [1];
  return sizes.map((size, i) => ({ size, frac: fr[i] }));
}

/**
 * ctx = { now, m5, h1, bid, ask, alive:Set|null, enabled, equity, rules, maxSpread }
 * Renvoie { actions, events, gone }.
 *  actions : { type:'open', strat, dir, stop, target, legs:[{size,tp}] } | { type:'move', stop } | { type:'close', reason }
 *  gone : position entièrement terminée chez le courtier (TP / stops), avec legs[].closed = 'tp' | 'stop'.
 */
export function ictStep(st, cfg, ctx) {
  const actions = [];
  const events = [];
  const ev = (kind, text) => events.push({ kind, text });
  let gone = null;
  const px = (dir) => (dir > 0 ? ctx.bid : ctx.ask); // cours de sortie
  const p = st.pos;

  if (p && ctx.alive && ctx.now - (p.time || 0) > 30e3) {
    for (const l of p.legs) {
      if (l.closed || ctx.alive.has(l.dealId)) continue;
      const x = px(p.dir);
      l.closed = p.dir * (x - p.entry) > 0 && Math.abs(x - l.tp) <= Math.abs(x - p.stop) ? 'tp' : 'stop';
      l.at = ctx.now;
      ev(l.closed === 'tp' ? 'tp' : 'stop', `${p.strat} · ${l.closed === 'tp' ? `TP${l.n} touché @ ${f(l.tp)}` : `stop touché @ ${f(p.stop)}`} (${l.size})`);
      if (l.closed === 'tp' && !p.be && p.legs.some((y) => !y.closed)) {
        p.be = true;
        p.stop = p.entry;
        actions.push({ type: 'move', stop: p.entry });
        ev('guard', `${p.strat} · stop remonté à l'entrée ${f(p.entry)} (trade sans risque)`);
      }
    }
    if (p.legs.every((l) => l.closed)) { gone = p; st.pos = null; }
  }

  const q = st.pos;
  if (q && !actions.length) {
    // stop virtuel si le stop n'a pas pu être posé / déplacé chez le courtier
    if (!q.brokerStop && ((q.dir > 0 && ctx.bid <= q.stop) || (q.dir < 0 && ctx.ask >= q.stop))) {
      actions.push({ type: 'close', reason: q.be ? 'be' : 'stop' });
      ev('stop', `${q.strat} · stop virtuel @ ${f(q.stop)}`);
    } else if (hourOf(ctx.now) >= cfg.closeHour || dayOf(ctx.now) !== dayOf(q.time)) {
      actions.push({ type: 'close', reason: 'time' });
      ev('info', `${q.strat} · clôture de fin de journée (${cfg.closeHour}:00 UTC)`);
    }
  }

  const m5 = (ctx.m5 || []).filter((b) => b.t + M5 <= ctx.now);
  const h1 = (ctx.h1 || []).filter((b) => b.t + H <= ctx.now);
  const last = m5[m5.length - 1];
  if (!last || last.t <= st.lastBar) return { actions, events, gone };
  st.lastBar = last.t;
  const day = dayOf(last.t);
  const d0 = Date.parse(`${day}T00:00:00Z`);
  const bars = m5.filter((b) => b.t >= d0);
  const radar = { t: ctx.now };
  const cfgB = { ...cfg, _atrB: atrH1(h1, d0 + 11 * H) };
  const found = [];
  if (cfg.stratA && st.done.A !== day) found.push(scanA(bars, h1, cfg, radar));
  else radar.a = cfg.stratA ? 'setup déjà joué aujourd\'hui' : 'désactivé';
  if (cfg.stratB && st.done.B !== day) found.push(scanB(bars, cfgB, radar));
  else radar.b = cfg.stratB ? 'setup déjà joué aujourd\'hui' : 'désactivé';
  st.radar = radar;

  for (const sg of found) {
    if (!sg) continue;
    st.done[sg.strat] = day;
    const name = sg.strat === 'A' ? 'FVG H1 + Asian liquidé + IFVG M5' : 'OTE H1 + IFVG M5';
    if (sg.skip) { ev('signal', `${name} : signal ignoré (${sg.why})`); continue; }
    if (sg.t !== last.t) { ev('warn', `${name} : signal ${D(sg.dir)} de ${new Date(sg.t + M5).toISOString().slice(11, 16)} UTC manqué (robot hors ligne)`); continue; }
    ev('signal', `${name} → ${D(sg.dir)} · stop ${f(sg.stop)} · objectif ${f(sg.target)} · gain/risque ${f(sg.rr, 1)}`);
    if (st.pos) { ev('warn', `${name} : une position ${st.pos.strat} est déjà ouverte, signal non joué`); continue; }
    if (!ctx.enabled || ctx.now < (st.failUntil || 0)) continue;
    const spread = ctx.ask - ctx.bid;
    if (ctx.maxSpread && spread > ctx.maxSpread) { ev('warn', `${name} : écart ${f(spread)} > ${ctx.maxSpread}, signal non joué`); continue; }
    const entry = sg.dir > 0 ? ctx.ask : ctx.bid;
    const dist = Math.abs(entry - sg.stop);
    if (sg.dir * (sg.stop - entry) >= 0 || Math.abs(sg.target - entry) < cfg.minRR * dist || sg.dir * (sg.target - entry) <= 0) { ev('warn', `${name} : le prix a bougé, gain/risque insuffisant au cours ${f(entry)}`); continue; }
    const z = trendSize(ctx.equity, dist, cfg, ctx.rules);
    if (!z.size) { ev('warn', `${name} : ${z.reason}`); continue; }
    const legs = splitLegs(z.size, ctx.rules).map((l, i) => ({ n: i + 1, size: l.size, tp: entry + (sg.target - entry) * l.frac }));
    actions.push({ type: 'open', strat: sg.strat, dir: sg.dir, entry, stop: sg.stop, target: sg.target, legs });
    ev('order', `${name} : ${D(sg.dir)} ${z.size} en ${legs.length} morceau(x) · TP ${legs.map((l) => f(l.tp)).join(' / ')} · stop ${f(sg.stop)} · risque ${f(z.riskPct)} %`);
  }
  return { actions, events, gone };
}
