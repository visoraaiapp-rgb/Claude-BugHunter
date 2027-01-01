// Mode « Tendance (Turtle) » : suivi de tendance lent sur bougies journalières, sans couverture
// ni martingale. Moteur pur, comme strategy.js : il reçoit l'état du marché et renvoie des actions.
//
// Règles (Turtle Traders, système 1, sans pyramidage), validées par backtest BTC 2018-2026 :
//  - Chaque jour à la clôture (00:00 UTC) : si la clôture dépasse le plus haut des N jours
//    précédents → achat ; si elle passe sous le plus bas → vente.
//  - Sortie quand la clôture casse le plus bas (achat) / plus haut (vente) des M jours précédents.
//  - Stop de protection à k × ATR(20 jours) posé chez le courtier dès l'ouverture.
//  - Taille : risque = x % des capitaux si le stop est touché.

export const TREND = { entryDays: 20, exitDays: 10, stopAtr: 2, riskPct: 1, maxRiskPct: 2, atrDays: 20 };
export const DAY = 86400e3;

export function newTrend() {
  return { pos: null, lastDay: 0, signal: null, want: null, failUntil: 0 };
}

/** Niveaux du jour à partir des bougies journalières closes (triées, la dernière = hier). */
export function levels(days, cfg) {
  const n = days.length;
  const need = Math.max(cfg.entryDays, cfg.exitDays, cfg.atrDays) + 1;
  if (n < need) return null;
  const d = days[n - 1];
  const prev = (k) => days.slice(n - 1 - k, n - 1);
  const hi = (a) => Math.max(...a.map((x) => x.h));
  const lo = (a) => Math.min(...a.map((x) => x.l));
  let tr = 0;
  for (let i = n - cfg.atrDays; i < n; i++) {
    const pc = days[i - 1].c;
    tr += Math.max(days[i].h - days[i].l, Math.abs(days[i].h - pc), Math.abs(days[i].l - pc));
  }
  return { t: d.t, c: d.c, hh: hi(prev(cfg.entryDays)), ll: lo(prev(cfg.entryDays)), eh: hi(prev(cfg.exitDays)), el: lo(prev(cfg.exitDays)), atr: tr / cfg.atrDays };
}

/** Taille pour risquer riskPct % des capitaux sur une distance de stop donnée. */
export function trendSize(equity, stopDist, cfg, rules = {}) {
  if (!(equity > 0) || !(stopDist > 0)) return { size: 0, riskPct: 0, reason: 'données insuffisantes' };
  const step = rules.step || rules.minSize || 0.01;
  const min = rules.minSize || step;
  const dec = Math.max(0, (String(step).split('.')[1] || '').length);
  let size = +(Math.floor(((equity * cfg.riskPct) / 100 / stopDist) / step + 1e-9) * step).toFixed(dec);
  if (size < min) size = min;
  if (rules.maxSize) size = Math.min(size, rules.maxSize);
  const riskPct = ((size * stopDist) / equity) * 100;
  if (riskPct > cfg.maxRiskPct) return { size: 0, riskPct, reason: `taille minimale ${min} → risque ${riskPct.toFixed(1)} % > ${cfg.maxRiskPct} % max.` };
  return { size, riskPct };
}

const D = (dir) => (dir > 0 ? 'ACHAT' : 'VENTE');
const f = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');

/**
 * ctx = { now, days (bougies journalières closes), bid, ask, alive:Set|null, enabled, equity, rules, maxSpread }
 * Renvoie { actions:[{type:'open',dir,size,stop} | {type:'close',reason}], events, gone }.
 * gone : position disparue hors du robot (stop du courtier touché, clôture manuelle).
 */
export function trendStep(tr, cfg, ctx) {
  const actions = [];
  const events = [];
  const ev = (kind, text) => events.push({ kind, text });
  let gone = null;

  // (30 s de grâce : une position toute neuve peut tarder à apparaître dans la liste)
  if (tr.pos && ctx.alive && !ctx.alive.has(tr.pos.dealId) && ctx.now - (tr.pos.time || 0) > 30e3) {
    gone = tr.pos;
    tr.pos = null;
    ev('stop', gone.trailed ? `Stop suiveur touché @ ${f(gone.stop)} · position ${D(gone.dir)} ${gone.size} clôturée (gain protégé)` : `Position ${D(gone.dir)} ${gone.size} fermée chez le courtier (stop @ ${f(gone.stop)} ou clôture manuelle)`);
  }

  const lv = levels(ctx.days || [], cfg);
  if (lv && lv.t !== tr.lastDay) {
    tr.lastDay = lv.t;
    let exiting = false;
    if (tr.pos) {
      const p = tr.pos;
      if ((p.dir > 0 && lv.c < lv.el) || (p.dir < 0 && lv.c > lv.eh)) {
        exiting = true;
        actions.push({ type: 'close', reason: 'exit' });
        ev('tp', `Sortie de tendance : clôture ${f(lv.c)} ${p.dir > 0 ? `< plus bas ${cfg.exitDays} j ${f(lv.el)}` : `> plus haut ${cfg.exitDays} j ${f(lv.eh)}`}`);
      }
    }
    const dir = lv.c > lv.hh ? 1 : lv.c < lv.ll ? -1 : 0;
    tr.signal = { dir, c: lv.c, hh: lv.hh, ll: lv.ll, atr: lv.atr, t: ctx.now };
    tr.want = dir && (!tr.pos || exiting) ? { dir, day: lv.t, atr: lv.atr } : null;
    tr.spreadWarned = false;
    ev('signal', `Clôture du jour ${f(lv.c)} · canal ${cfg.entryDays} j ${f(lv.ll)} – ${f(lv.hh)} · ATR ${f(lv.atr)} → ${dir ? `CASSURE ${D(dir)}` : 'pas de cassure'}`);
  }

  // stop virtuel de secours si le stop du courtier n'a pas pu être posé
  if (tr.pos && !tr.pos.brokerStop && !actions.length) {
    const p = tr.pos;
    if ((p.dir > 0 && ctx.bid <= p.stop) || (p.dir < 0 && ctx.ask >= p.stop)) {
      actions.push({ type: 'close', reason: 'stop' });
      ev('stop', `Stop virtuel touché @ ${f(p.dir > 0 ? ctx.bid : ctx.ask)} (stop ${f(p.stop)})`);
    }
  }

  const w = tr.want;
  if (w && !tr.pos && ctx.enabled && ctx.now >= (tr.failUntil || 0) && ctx.now - w.day < 2 * DAY) {
    const spread = ctx.ask - ctx.bid;
    if (ctx.maxSpread && spread > ctx.maxSpread) {
      if (!tr.spreadWarned) { ev('warn', `Entrée différée · écart ${f(spread)} > ${ctx.maxSpread}`); tr.spreadWarned = true; }
    } else {
      const entry = w.dir > 0 ? ctx.ask : ctx.bid;
      const dist = cfg.stopAtr * w.atr;
      const z = trendSize(ctx.equity, dist, cfg, ctx.rules);
      if (!z.size) {
        ev('warn', `Entrée ${D(w.dir)} annulée : ${z.reason}`);
        tr.want = null;
      } else {
        actions.push({ type: 'open', dir: w.dir, size: z.size, stop: entry - w.dir * dist });
        ev('order', `Entrée ${D(w.dir)} ${z.size} · stop ${f(entry - w.dir * dist)} (${cfg.stopAtr} ATR) · risque ${f(z.riskPct, 2)} %`);
      }
    }
  }
  return { actions, events, gone };
}
