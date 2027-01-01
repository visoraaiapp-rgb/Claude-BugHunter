// Mode « Tendance lente » (or) : momentum EMA 50/200 journalier, achat seul, taille à volatilité cible.
// Moteur pur, comme turtle.js. Règles validées par scripts/trend_gold.py (PAXG 09/2020-12/2026) :
//  - chaque jour à la clôture (00:00 UTC) : EMA 50 > EMA 200 des clôtures journalières → acheteur, sinon à plat ;
//  - taille = capitaux × volatilité cible / volatilité réalisée 30 jours ÷ prix, plafonnée à un levier max ;
//  - la position n'est ajustée que si la taille voulue s'écarte de plus de 20 % de la taille tenue.
// Pas de stop : la sortie se fait quand l'EMA 50 repasse sous l'EMA 200 (environ 2 entrées par an).

export const GTREND = { fast: 50, slow: 200, volTarget: 15, maxLev: 3, rebalPct: 20 };
const DAY = 86400e3;

export function newGtrend() {
  return { legs: [], lastDay: 0, signal: null, want: null, failUntil: 0 };
}

function ema(closes, n) {
  if (closes.length < n) return null;
  let e = closes.slice(0, n).reduce((a, x) => a + x, 0) / n; // amorce : moyenne simple
  for (let i = n; i < closes.length; i++) e += (closes[i] - e) * 2 / (n + 1);
  return e;
}

/** Signal du jour à partir des bougies journalières closes (triées, la dernière = hier). */
export function gtLevels(days, cfg) {
  const need = cfg.slow + 30;
  if (days.length < need) return null;
  const closes = days.map((d) => d.c);
  const ef = ema(closes, cfg.fast);
  const es = ema(closes, cfg.slow);
  const r = [];
  for (let i = closes.length - 30; i < closes.length; i++) r.push(Math.log(closes[i] / closes[i - 1]));
  const last = days[days.length - 1];
  const perYear = days.filter((d) => d.t > last.t - 365 * DAY).length; // ≈ 260 (or fermé le week-end)
  const vol = Math.sqrt(r.reduce((a, x) => a + x * x, 0) / r.length) * Math.sqrt(Math.max(perYear, 200));
  return { t: last.t, c: last.c, ef, es, vol, on: ef > es };
}

export function gtTarget(lv, equity, cfg, rules = {}) {
  if (!lv || !lv.on || !(equity > 0)) return 0;
  const step = rules.step || rules.minSize || 0.01;
  const dec = Math.max(0, (String(step).split('.')[1] || '').length);
  const raw = Math.min((equity * cfg.volTarget) / 100 / Math.max(lv.vol, 1e-6), equity * cfg.maxLev) / lv.c;
  let size = +(Math.floor(raw / step + 1e-9) * step).toFixed(dec);
  if (rules.maxSize) size = Math.min(size, rules.maxSize);
  return size < (rules.minSize || step) ? 0 : size;
}

const f = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');
export const held = (st) => +st.legs.reduce((a, l) => a + l.size, 0).toFixed(4);

/**
 * ctx = { now, days (closes), bid, ask, alive:Set|null, enabled, equity, rules, maxSpread }
 * Renvoie { actions, events, gone } :
 *  actions : { type:'add', size } | { type:'closeAll', reason } | { type:'rebuild', size } (tout clôturer puis rouvrir)
 *  gone : morceaux fermés hors du robot (clôture manuelle, appel de marge).
 */
export function gtStep(st, cfg, ctx) {
  const actions = [];
  const events = [];
  const ev = (kind, text) => events.push({ kind, text });
  const gone = [];
  if (ctx.alive) {
    for (const l of st.legs.slice()) {
      if (!ctx.alive.has(l.dealId) && ctx.now - (l.time || 0) > 30e3) {
        gone.push(l);
        st.legs = st.legs.filter((x) => x !== l);
        ev(l.trailed ? 'stop' : 'warn', l.trailed ? `Stop suiveur touché @ ${f(l.stop)} · position ${l.size} clôturée (gain protégé)` : `Position ${l.size} fermée hors du robot`);
      }
    }
  }

  const lv = gtLevels(ctx.days || [], cfg);
  if (lv && lv.t !== st.lastDay) {
    st.lastDay = lv.t;
    const target = gtTarget(lv, ctx.equity, cfg, ctx.rules);
    st.signal = { ...lv, target, at: ctx.now };
    st.want = { target, day: lv.t };
    st.spreadWarned = false;
    ev('signal', `Clôture ${f(lv.c)} · EMA ${cfg.fast} ${f(lv.ef)} ${lv.on ? '>' : '≤'} EMA ${cfg.slow} ${f(lv.es)} · volatilité ${f(lv.vol * 100, 1)} % → ${lv.on ? `acheteur, taille visée ${target}` : 'à plat'}`);
  }

  const w = st.want;
  if (w && ctx.now >= (st.failUntil || 0) && ctx.now - w.day < 3 * DAY) {
    const cur = held(st);
    const diff = w.target - cur;
    const big = cur === 0 ? w.target > 0 : Math.abs(diff) > (cfg.rebalPct / 100) * cur;
    if (!big) st.want = null;
    else if (w.target === 0) {
      actions.push({ type: 'closeAll', reason: 'exit' });
      ev('tp', `Sortie : EMA ${cfg.fast} repassée sous l'EMA ${cfg.slow}`);
      st.want = null;
    } else if (!ctx.enabled) {
      // robot arrêté : rien n'est ouvert ni agrandi (une sortie reste exécutée ci-dessus)
    } else if (ctx.maxSpread && ctx.ask - ctx.bid > ctx.maxSpread) {
      if (!st.spreadWarned) { ev('warn', `Ordre différé · écart ${f(ctx.ask - ctx.bid)} > ${ctx.maxSpread}`); st.spreadWarned = true; }
    } else if (diff > 0) {
      actions.push({ type: 'add', size: +diff.toFixed(4) });
      ev('order', cur ? `Renforcement +${f(diff, 2)} (volatilité en baisse) → ${w.target}` : `Entrée ACHAT ${w.target} (tendance haussière)`);
    } else {
      actions.push({ type: 'rebuild', size: w.target });
      ev('order', `Réduction ${cur} → ${w.target} (volatilité en hausse)`);
    }
  }
  return { actions, events, gone };
}
