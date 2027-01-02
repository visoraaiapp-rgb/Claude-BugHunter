// Robot : un « cycle » (tick) lit le marché, exécute les décisions du moteur et synchronise les
// ordres STOP de couverture chez le courtier. L'état complet s'exporte en JSON entre deux cycles,
// ce qui permet de tourner en serverless (Vercel) aussi bien qu'en boucle locale.

import { snapshot } from './indicators.js';
import { SYMBOLS, MODES, defaultConfig, newBasket, step, onFilled, onOpenFailed, onClosed, tpTarget } from './strategy.js';
import { TREND, DAY, newTrend, trendStep } from './turtle.js';
import { GTREND, newGtrend, gtStep, held } from './goldtrend.js';
import { newShadow, shadowStep } from './shadow.js';
import { TRAIL, PIP, trailLevel } from './trail.js';
import { vapidKeys, sendPush, cleanSub } from './push.js';
import { fetchActual, specFor, versus, checkSources } from './actuals.js';
// Garde-fous des signaux automatiques (modes Tendance et Tendance lente) :
//  noSignalClose : aucun signal ne clôture un trade en cours (seuls les stops et le bouton Clôturer le font) ;
//  sameDirOnly : une entrée est bloquée si au moins un trade du même marché est ouvert dans le sens inverse
//                (compte vide ou trades dans le même sens : l'entrée est envoyée).
export const GUARD = { noSignalClose: true, sameDirOnly: true };

export const EPICS = Object.keys(SYMBOLS);
const MAGIC = 7773961;
const MISSING_GRACE_MS = 20e3;
const D = (dir) => (dir > 0 ? 'ACHAT' : 'VENTE');
const hm = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const EV_FR = [[/Non-Farm Employment Change/i, 'Emplois non agricoles (NFP)'], [/Unemployment Rate/i, 'Taux de chômage'], [/Core CPI/i, 'Inflation sous-jacente (CPI core)'], [/CPI/i, 'Inflation (CPI)'], [/Core PCE/i, 'PCE sous-jacent'], [/PPI/i, 'Prix à la production (PPI)'], [/Federal Funds Rate/i, 'Taux directeur de la Fed'], [/FOMC Statement/i, 'Communiqué de la Fed (FOMC)'], [/FOMC Meeting Minutes/i, 'Compte rendu de la Fed (FOMC)'], [/FOMC Press Conference/i, 'Conférence de presse de la Fed'], [/Fed Chair .* Speaks/i, 'Discours du président de la Fed'], [/Advance GDP|GDP/i, 'Croissance (PIB)'], [/Retail Sales/i, 'Ventes au détail'], [/ISM Manufacturing PMI/i, 'ISM manufacturier'], [/ISM Services PMI/i, 'ISM services'], [/JOLTS/i, 'Offres d\'emploi (JOLTS)'], [/Unemployment Claims/i, 'Inscriptions au chômage']];
const evName = (t) => { for (const [re, fr] of EV_FR) if (re.test(t)) return fr; return t; };
export const MODE_NAMES = { auto: 'Couverture auto', volatile: 'Marché volatil', trend: 'Tendance (Turtle)', gtrend: 'Tendance lente (EMA 50/200)' };
// Le mode Tendance n'est proposé que là où il a tenu en backtest (bitcoin, 2018-2026).
export const TREND_EPICS = ['BTCUSD'];
// Tendance lente EMA 50/200 achat seul : validée sur l'or (PAXG 2020-2026).
export const GT_EPICS = ['GOLD'];

export class Bot {
  constructor({ broker, calendar, env = {} }) {
    this.env = env;
    this.broker = broker;
    this.calendar = calendar;
    this.feed = [];
    this.history = [];
    this.preds = [];
    this.account = null;
    this.positions = [];
    this.orders = [];
    this.hedgingMode = null;
    this.hedgingAt = 0;
    this.status = 'starting';
    this.lastError = null;
    this.lastTick = 0;
    this.lastCron = 0;
    this.global = { liveArmed: false, dailyLossUsd: 300, newsBefore: 15, newsAfter: 15, dayKey: '', dayStart: null, halted: false, newsAlerts: false };
    // notifications : clés VAPID (créées une fois), appareils abonnés, annonces déjà signalées
    this.push = { keys: null, subs: [], sent: [] };
    this.sym = {};
    for (const epic of EPICS) {
      this.sym[epic] = { epic, cfg: { ...defaultConfig(epic), ...TRAIL, pipUsd: PIP[epic], ...GUARD }, enabled: false, basket: newBasket(epic), trend: newTrend(), gt: newGtrend(), shadow: newShadow(epic), attempt: null, days: [], daysAt: 0, m5: [], m5At: 0, h1: [], h1At: 0, quote: null, candles: [], ind: null, barTime: 0, candlesAt: 0 };
    }
  }

  // ---------- état ----------
  importState(s) {
    if (!s || typeof s !== 'object') return this;
    Object.assign(this.global, s.global || {});
    for (const epic of EPICS) {
      const x = s.sym?.[epic];
      if (!x) continue;
      const t = this.sym[epic];
      t.cfg = { ...t.cfg, ...x.cfg };
      t.enabled = !!x.enabled;
      if (t.cfg.mode === 'ict') {
        // mode Smart Money supprimé : l'or passe en Tendance lente, robot arrêté
        for (const k of ['minRR', 'legAtr', 'stratA', 'stratB', 'closeHour', 'bStart', 'tokyoStart', 'tokyoEnd', 'riskPct', 'maxRiskPct']) delete t.cfg[k];
        Object.assign(t.cfg, GTREND, { mode: 'gtrend', maxSpread: Math.max(t.cfg.maxSpread || 0, 2) });
        t.enabled = false;
        t.migrated = true;
      }
      if (x.basket) {
        t.basket = { ...newBasket(epic), ...x.basket };
        // un cycle interrompu en pleine ouverture / clôture reprend dans un état stable
        if (['opening', 'closing'].includes(t.basket.phase) && Date.now() - (s.lastTick || 0) > 60e3) t.basket.phase = t.basket.layers.length ? 'active' : 'idle';
      }
      if (x.trend) t.trend = { ...newTrend(), ...x.trend };
      if (x.gt) t.gt = { ...newGtrend(), ...x.gt };
      if (x.shadow) t.shadow = { ...newShadow(epic), ...x.shadow };
      t.days = x.days || [];
      t.daysAt = x.daysAt || 0;
      Object.assign(t, { quote: x.quote || null, candles: x.candles || [], ind: x.ind || null, barTime: x.barTime || 0, candlesAt: x.candlesAt || 0 });
    }
    for (const k of ['feed', 'history', 'preds', 'positions', 'orders']) if (Array.isArray(s[k])) this[k] = s[k];
    for (const k of ['account', 'hedgingMode', 'hedgingAt', 'status', 'lastError', 'lastTick', 'lastCron']) if (s[k] !== undefined) this[k] = s[k];
    this.broker.restore?.(s.broker);
    this.calendar.restore?.(s.calendar);
    if (s.push) this.push = { keys: s.push.keys || null, subs: s.push.subs || [], sent: s.push.sent || [], src: s.push.src || null, srcAt: s.push.srcAt || 0 };
    for (const t of Object.values(this.sym)) if (t.migrated) { delete t.migrated; this.log(t.epic, 'warn', 'Mode Smart Money supprimé : robot passé en Tendance lente et arrêté'); }
    if (this.broker.env === 'live' && !this.global.liveArmed) for (const t of Object.values(this.sym)) t.enabled = false;
    return this;
  }

  exportState() {
    return {
      v: 2,
      global: this.global,
      sym: Object.fromEntries(EPICS.map((e) => {
        const t = this.sym[e];
        return [e, { cfg: t.cfg, enabled: t.enabled, basket: t.basket, trend: t.trend, gt: t.gt, shadow: t.shadow, days: t.days.slice(t.cfg.mode === 'gtrend' ? -320 : -80), daysAt: t.daysAt, quote: t.quote, candles: t.candles.slice(-240), ind: t.ind, barTime: t.barTime, candlesAt: t.candlesAt }];
      })),
      feed: this.feed.slice(-300),
      history: this.history.slice(-200),
      preds: this.preds.slice(-300),
      positions: this.positions,
      orders: this.orders,
      account: this.account,
      hedgingMode: this.hedgingMode,
      hedgingAt: this.hedgingAt,
      status: this.status,
      lastError: this.lastError,
      lastTick: this.lastTick,
      lastCron: this.lastCron,
      broker: this.broker.toJSON?.() || null,
      calendar: this.calendar.toJSON?.() || null,
      push: this.push,
    };
  }

  log(epic, kind, text) {
    const cur = this.account?.currency;
    if (cur && cur !== 'USD') text = text.replace(/\bUSD\b/g, cur);
    this.feed.push({ t: Date.now(), epic, kind, text });
    if (this.feed.length > 300) this.feed.splice(0, this.feed.length - 300);
  }

  // ---------- cycle ----------
  async tick() {
    try {
      await this.cycle();
      if (this.status !== 'running') this.log(null, 'info', `Connecté · ${this.broker.name === 'sim' ? 'SIMULATION' : `Capital.com ${this.broker.env === 'live' ? 'RÉEL' : 'DÉMO'}`}${this.account?.name ? ` · ${this.account.name}` : ''}`);
      this.status = 'running';
      this.lastError = null;
    } catch (e) {
      if (this.lastError !== e.message) this.log(null, 'error', e.message);
      this.status = 'error';
      this.lastError = e.message;
    }
    this.lastTick = Date.now();
  }

  async cycle() {
    const now = Date.now();
    await this.calendar.refresh().catch(() => {});
    await this.newsAlerts(now).catch(() => {});
    // sources des chiffres réels vérifiées toutes les 6 h quand les alertes sont actives
    if (this.global.newsAlerts && !(now - (this.push.srcAt || 0) < 6 * 3600e3)) {
      this.push.srcAt = now;
      this.push.src = { ...(await checkSources({ env: this.env, fetchImpl: this.fetchImpl }).catch((e) => ({ error: e.message }))), at: now };
    }
    if (now - this.hedgingAt > 10 * 60e3) {
      const before = this.hedgingMode;
      this.hedgingMode = await this.broker.hedging().catch(() => this.hedgingMode);
      this.hedgingAt = now;
      if (this.hedgingMode === false && before !== false) this.log(null, 'warn', 'Mode couverture désactivé sur le compte : active-le (Réglages) avant de lancer le robot.');
    }

    const quotes = await this.broker.quotes(EPICS);
    for (const epic of EPICS) if (quotes[epic]) this.sym[epic].quote = quotes[epic];

    for (const s of Object.values(this.sym)) {
      const minute = Math.floor(now / 60e3) * 60e3;
      const lastT = s.candles.length ? s.candles[s.candles.length - 1].t : 0;
      if (now - s.candlesAt > 20e3 || minute > lastT) {
        try { s.candles = await this.broker.candles(s.epic, 300); } catch (e) { this.log(s.epic, 'error', `Bougies : ${e.message}`); }
        s.candlesAt = now;
      }
      const last = s.candles[s.candles.length - 1];
      if (last && s.quote) {
        const mid = (s.quote.bid + s.quote.ask) / 2;
        if (minute > last.t) s.candles.push({ t: minute, o: last.c, h: mid, l: mid, c: mid });
        else { last.c = mid; last.h = Math.max(last.h, mid); last.l = Math.min(last.l, mid); }
      }
      if (s.candles.length > 300) s.candles.splice(0, s.candles.length - 300);
      const closed = s.candles.filter((c) => c.t + 60e3 <= now);
      s.ind = snapshot(closed);
      s.barTime = closed.length ? closed[closed.length - 1].t : 0;
      if ((s.cfg.mode === 'trend' || s.cfg.mode === 'gtrend') && (now - s.daysAt > 15 * 60e3 || Math.floor(now / DAY) !== Math.floor(s.daysAt / DAY))) {
        try { s.days = await this.broker.dailyCandles(s.epic, s.cfg.mode === 'gtrend' ? 320 : 80); s.daysAt = now; } catch (e) { this.log(s.epic, 'error', `Bougies journalières : ${e.message}`); s.daysAt = now - 14 * 60e3; }
      }
    }

    // ordres d'abord, positions ensuite : un STOP déclenché entre les deux appels est vu au cycle suivant
    this.orders = await this.broker.workingOrders();
    this.positions = await this.broker.positions();
    this.account = await this.broker.account();
    this.dayCheck(now);
    const alive = new Set(this.positions.map((p) => p.dealId));
    const block = this.calendar.block(now, this.global.newsBefore, this.global.newsAfter);

    for (const s of Object.values(this.sym)) {
      s.attempt = null;
      if (!s.quote || !Number.isFinite(s.quote.bid)) continue;
      if (s.cfg.mode === 'trend') { await this.trendCycle(s, now, alive); continue; }
      if (s.cfg.mode === 'gtrend') { await this.gtCycle(s, now, alive); continue; }
      const b = s.basket;
      this.detectFill(s);
      const ids = new Set(b.layers.map((l) => l.dealId));
      const floating = this.positions.filter((p) => ids.has(p.dealId)).reduce((a, p) => a + p.upl, 0);
      const tradeable = !s.quote.status || s.quote.status === 'TRADEABLE';
      const res = step(b, s.cfg, {
        now, bid: s.quote.bid, ask: s.quote.ask, ind: s.ind, barTime: s.barTime, floating, alive,
        enabled: s.enabled && tradeable && !this.global.halted && this.canTrade(),
        newsBlock: s.cfg.newsGuard && !!block,
        rules: this.broker.rules(s.epic), decimals: SYMBOLS[s.epic].decimals,
      });
      const signal = res.events.some((e) => e.kind === 'signal');
      for (const e of res.events) {
        if (e.kind === 'signal' && !s.enabled && b.phase !== 'active') continue;
        this.log(s.epic, e.kind, e.text);
      }
      if (signal && (s.enabled || b.phase === 'active')) {
        const m = this.account.margin > 0 ? (this.account.equity / this.account.margin) * 100 : 0;
        this.log(s.epic, 'equity', `Capitaux ${this.account.equity.toFixed(2)} USD • marge ${m ? `${Math.round(m)}%` : '—'}`);
      }
      for (const a of res.actions) await this.execute(s, a, floating);
      await this.syncStop(s);
    }
    await this.trailStops();

    // robot fantôme : ce que la stratégie aurait fait, exécuté ou non en réel
    for (const s of Object.values(this.sym)) {
      try {
        shadowStep(s.shadow, s, this.preds, {
          now, quote: s.quote, ind: s.ind, barTime: s.barTime, days: s.days.filter((d) => d.t + DAY <= now),
          newsBlock: s.cfg.newsGuard && !!block, rules: this.broker.rules(s.epic), decimals: SYMBOLS[s.epic].decimals,
          account: this.account, attempt: s.attempt, robotOn: s.enabled, halted: this.global.halted, canTrade: this.canTrade(),
        });
      } catch (e) { this.log(s.epic, 'error', `Prédictions : ${e.message}`); }
    }
  }

  // ---------- mode Tendance ----------
  async trendCycle(s, now, alive) {
    const tr = s.trend;
    const tradeable = !s.quote.status || s.quote.status === 'TRADEABLE';
    const res = trendStep(tr, s.cfg, {
      now, days: s.days.filter((d) => d.t + DAY <= now), bid: s.quote.bid, ask: s.quote.ask, alive,
      enabled: s.enabled && tradeable && !this.global.halted && this.canTrade(),
      equity: this.account.equity, rules: this.broker.rules(s.epic), maxSpread: s.cfg.maxSpread,
    });
    for (const e of res.events) {
      if (e.kind === 'signal' && !s.enabled && !tr.pos) continue;
      this.log(s.epic, e.kind, e.text);
    }
    if (res.gone) {
      const g = res.gone;
      const est = g.dir * ((g.dir > 0 ? s.quote.bid : s.quote.ask) - g.level) * g.size;
      this.history.push({ t: now, epic: s.epic, layers: 1, reason: g.trailed ? 'trend-trail' : 'trend-stop', profit: g.lastUpl ?? est, start: g.time });
    }
    if (tr.pos) {
      const p = this.positions.find((x) => x.dealId === tr.pos.dealId);
      if (p) tr.pos.lastUpl = p.upl;
    }
    for (const a of res.actions) {
      if (a.type === 'open') { if (this.sameDirOk(s, a.dir, tr)) await this.trendOpen(s, a); }
      else if (a.type === 'close') {
        // un stop virtuel (protection) reste exécuté ; un signal de sortie, non
        if (a.reason !== 'stop' && s.cfg.noSignalClose) { this.signalCloseSkipped(s, tr); continue; }
        await this.trendClose(s, a.reason);
      }
    }
  }

  /** Bloque l'entrée si un trade du même marché est ouvert dans le sens inverse (journal une fois). */
  sameDirOk(s, dir, st) {
    if (!s.cfg.sameDirOnly) return true;
    const against = this.positions.filter((p) => p.epic === s.epic && p.dir === -dir).length;
    if (!against) return true;
    const key = `${st.signal?.t || st.want?.day || ''}:${dir}`;
    if (st.sameDirWarned !== key) {
      st.sameDirWarned = key;
      this.log(s.epic, 'warn', `Signal ${D(dir)} bloqué : ${against} trade(s) ${D(-dir)} ${SYMBOLS[s.epic].label} en cours sur le compte (réglage « jamais contre un trade en cours »)`);
    }
    return false;
  }

  signalCloseSkipped(s, st) {
    const key = st.signal?.t || st.lastDay || 0;
    if (st.closeWarned === key) return;
    st.closeWarned = key;
    this.log(s.epic, 'warn', 'Signal de sortie ignoré : aucun signal ne clôture un trade en cours (réglage). Sortie par le stop ou le bouton Clôturer.');
  }

  async trendOpen(s, a) {
    const tr = s.trend;
    const stop = +a.stop.toFixed(SYMBOLS[s.epic].decimals);
    let fill;
    let brokerStop = true;
    let lastErr = '';
    try {
      fill = await this.broker.open(s.epic, a.dir, a.size, stop);
    } catch (e) {
      lastErr = e.message;
      this.log(s.epic, 'error', `Ouverture avec stop refusée : ${e.message}`);
      if (e.status && e.status < 500 && /stop/i.test(e.message)) {
        try { fill = await this.broker.open(s.epic, a.dir, a.size); brokerStop = false; } catch (e2) { lastErr = e2.message; this.log(s.epic, 'error', `Ouverture impossible : ${e2.message}`); }
      }
    }
    if (!fill) { tr.failUntil = Date.now() + 5 * 60e3; s.attempt = { ok: false, error: lastErr }; return; }
    s.attempt = { ok: true };
    tr.pos = { dealId: fill.dealId, dir: a.dir, size: fill.size, level: fill.level, stop, brokerStop, time: fill.time };
    tr.want = null;
    this.log(s.epic, 'order', `Tendance ${D(a.dir)} ${fill.size} @ ${fill.level.toFixed(2)} · stop ${stop.toFixed(2)}${brokerStop ? ' chez le courtier' : ' (surveillance virtuelle)'} · ticket ${fill.dealId}`);
  }

  async trendClose(s, reason) {
    const tr = s.trend;
    const p = tr.pos;
    if (!p) return;
    try {
      const r = await this.broker.close(p.dealId);
      const profit = Number.isFinite(r.profit) ? r.profit : (p.lastUpl ?? 0);
      this.history.push({ t: Date.now(), epic: s.epic, layers: 1, reason: `trend-${reason}`, profit, start: p.time });
      tr.pos = null;
      this.log(s.epic, profit >= 0 ? 'tp' : 'stop', `Position tendance clôturée · ${profit >= 0 ? '+' : ''}${profit.toFixed(2)} USD`);
    } catch (e) {
      this.log(s.epic, 'error', `Clôture tendance ${p.dealId} : ${e.message}`);
    }
  }

  // ---------- stop suiveur sur gain ----------
  /** Positions automatiques concernées : Tendance (une position) et Tendance lente (morceaux). */
  trailLegs(s) {
    if (s.cfg.mode === 'trend') return s.trend.pos ? [s.trend.pos] : [];
    if (s.cfg.mode === 'gtrend') return s.gt.legs;
    return [];
  }

  /** Remonte les stops d'après les positions lues (this.positions). Appelé à chaque cycle et toutes les 5 s. */
  async trailStops() {
    for (const s of Object.values(this.sym)) {
      const c = s.cfg;
      if (!c.trailOn || !(c.trailPips > 0)) continue;
      for (const l of this.trailLegs(s)) {
        const p = this.positions.find((x) => x.dealId === l.dealId);
        if (!p) continue;
        const dir = l.dir ?? 1;
        const cur = Number.isFinite(l.stop) ? l.stop : (Number.isFinite(p.stop) ? p.stop : null);
        const lvl = trailLevel({ dir, entry: l.level ?? p.level, price: dir > 0 ? p.bid : p.ask, stop: cur, pip: c.pipUsd || PIP[s.epic], startPips: c.trailPips, keepPct: c.trailKeep, decimals: SYMBOLS[s.epic].decimals });
        if (lvl === null) continue;
        try {
          await this.broker.updatePosition(l.dealId, lvl, Number.isFinite(p.tp) ? p.tp : undefined);
          const first = !l.trailed;
          l.stop = lvl;
          l.trailed = true;
          if (s.trend.pos === l) l.brokerStop = true;
          const kept = ((lvl - (l.level ?? p.level)) * dir) / (c.pipUsd || PIP[s.epic]);
          if (first) this.log(s.epic, 'order', `Stop suiveur activé · stop remonté à ${lvl.toFixed(2)} (+${Math.round(kept)} pips garantis)`);
          else if (Date.now() - (l.trailLogAt || 0) > 5 * 60e3) this.log(s.epic, 'info', `Stop suiveur remonté à ${lvl.toFixed(2)} (+${Math.round(kept)} pips garantis)`);
          if (first || Date.now() - (l.trailLogAt || 0) > 5 * 60e3) l.trailLogAt = Date.now();
        } catch (e) {
          if (Date.now() - (l.trailErrAt || 0) > 60e3) { l.trailErrAt = Date.now(); this.log(s.epic, 'error', `Stop suiveur refusé (${l.dealId}) : ${e.message}`); }
        }
      }
    }
  }

  /** Passage rapide (toutes les 5 s) : positions du courtier, puis stops. Rien d'autre. */
  async trailPass() {
    if (!Object.values(this.sym).some((s) => s.cfg.trailOn && this.trailLegs(s).length)) return false;
    this.positions = await this.broker.positions();
    await this.trailStops();
    return true;
  }

  // ---------- mode Tendance lente (or) ----------
  async gtCycle(s, now, alive) {
    const st = s.gt;
    const tradeable = !s.quote.status || s.quote.status === 'TRADEABLE';
    const res = gtStep(st, s.cfg, {
      now, days: s.days.filter((d) => d.t + DAY <= now), bid: s.quote.bid, ask: s.quote.ask, alive,
      enabled: s.enabled && tradeable && !this.global.halted && this.canTrade(),
      equity: this.account.equity, rules: this.broker.rules(s.epic), maxSpread: s.cfg.maxSpread,
    });
    for (const e of res.events) {
      if (e.kind === 'signal' && !s.enabled && !st.legs.length) continue;
      this.log(s.epic, e.kind, e.text);
    }
    for (const l of res.gone) this.history.push({ t: now, epic: s.epic, layers: 1, reason: l.trailed ? 'gt-trail' : 'gt-manual', profit: l.lastUpl ?? 0, start: l.time });
    for (const l of st.legs) {
      const p = this.positions.find((x) => x.dealId === l.dealId);
      if (p) l.lastUpl = p.upl;
    }
    if (!tradeable && res.actions.length) return; // marché fermé : l'ordre attendra la réouverture
    for (const a of res.actions) {
      if (a.type === 'add') { if (this.sameDirOk(s, 1, st)) await this.gtAdd(s, a.size); }
      else if (a.type === 'closeAll') { if (s.cfg.noSignalClose) { st.want = null; this.signalCloseSkipped(s, st); continue; } await this.gtCloseAll(s, a.reason); }
      // une réduction de taille ne défait pas un stop suiveur déjà remonté
      else if (a.type === 'rebuild') { if (st.legs.some((l) => l.trailed) || s.cfg.noSignalClose) { st.want = null; continue; } if (await this.gtCloseAll(s, 'rebal')) await this.gtAdd(s, a.size); }
    }
  }

  async gtAdd(s, size) {
    const st = s.gt;
    try {
      const fill = await this.broker.open(s.epic, 1, size);
      st.legs.push({ dealId: fill.dealId, size: fill.size, level: fill.level, time: fill.time });
      st.want = null;
      s.attempt = { ok: true };
      this.log(s.epic, 'order', `Tendance lente ACHAT ${fill.size} @ ${fill.level.toFixed(2)} · total ${held(st)} · ticket ${fill.dealId}`);
    } catch (e) {
      st.failUntil = Date.now() + 15 * 60e3;
      s.attempt = { ok: false, error: e.message };
      this.log(s.epic, 'error', `Achat tendance lente refusé : ${e.message}`);
    }
  }

  async gtCloseAll(s, reason) {
    const st = s.gt;
    if (!st.legs.length) return true;
    let profit = 0;
    const start = Math.min(...st.legs.map((l) => l.time || Date.now()));
    const n = st.legs.length;
    for (const l of st.legs.slice()) {
      try {
        const r = await this.broker.close(l.dealId);
        profit += Number.isFinite(r.profit) ? r.profit : (l.lastUpl ?? 0);
        st.legs = st.legs.filter((x) => x !== l);
      } catch (e) { this.log(s.epic, 'error', `Clôture ${l.dealId} : ${e.message}`); }
    }
    if (st.legs.length) { st.failUntil = Date.now() + 5 * 60e3; return false; }
    this.history.push({ t: Date.now(), epic: s.epic, layers: n, reason: `gt-${reason}`, profit, start });
    this.log(s.epic, profit >= 0 ? 'tp' : 'stop', `Tendance lente clôturée (${reason === 'exit' ? 'sortie de tendance' : reason === 'rebal' ? 'ajustement de taille' : 'manuel'}) · ${profit >= 0 ? '+' : ''}${profit.toFixed(2)} USD`);
    return true;
  }

  /** Le STOP de couverture a disparu : déclenché (nouvelle position) ou annulé hors du robot. */
  detectFill(s) {
    const b = s.basket;
    const p = b.pending;
    if (!p?.orderId || this.orders.some((o) => o.orderId === p.orderId)) return;
    const known = new Set(b.layers.map((l) => l.dealId));
    // Le compte peut porter d'autres positions (autres robots, trades manuels) : on n'adopte qu'une
    // position nouvelle (absente quand le STOP a été posé), du même sens et de la même taille. Le prix
    // ne sert qu'à départager : un STOP peut être rempli loin de son niveau (glissement, ouverture en gap).
    const pre = new Set(p.preIds || []);
    const cand = this.positions
      .filter((x) => x.epic === s.epic && !known.has(x.dealId) && !pre.has(x.dealId) && x.dir === p.dir
        && Math.abs(x.size - p.size) < 1e-9 && (!x.time || x.time >= (p.placedAt || 0) - 120e3))
      .sort((x, y) => Math.abs(x.level - p.level) - Math.abs(y.level - p.level))[0];
    if (!cand) {
      // La position peut apparaître avec un temps de retard : on patiente avant de conclure, sans
      // rien rouvrir entre-temps (l'ordre est toujours considéré comme posé).
      p.missingSince ||= Date.now();
      if (Date.now() - p.missingSince < MISSING_GRACE_MS) return;
    }
    p.missingSince = 0;
    if (cand) {
      onFilled(b, s.cfg, { dir: cand.dir, size: cand.size, layer: p.layer }, { dealId: cand.dealId, level: cand.level, size: cand.size, time: cand.time || Date.now() }, s.ind, this.broker.rules(s.epic));
      this.log(s.epic, 'order', `L${p.layer} ${D(p.dir)} STOP déclenché ${cand.size} @ ${cand.level.toFixed(2)} · ticket ${cand.dealId}`);
      if (!b.pending) this.log(s.epic, 'warn', `Couches max. (${s.cfg.maxLayers}) atteintes · attente de l'objectif ou de la perte max.`);
    } else {
      p.orderId = null;
      b.fixes++;
      this.log(s.epic, 'guard', `Garde : STOP L${p.layer} disparu · nouveau placement`);
    }
  }

  /** Pose ou ajuste l'ordre STOP correspondant à la couverture en attente. */
  async syncStop(s) {
    const b = s.basket;
    const p = b.pending;
    if (!p || b.phase !== 'active') return;
    const lvl = +p.level.toFixed(SYMBOLS[s.epic].decimals);
    if (p.orderId) {
      if (p.dirty) {
        try { await this.broker.updateStop(p.orderId, lvl); p.dirty = false; } catch (e) { this.log(s.epic, 'error', `Ajustement STOP L${p.layer} : ${e.message}`); p.dirty = false; }
      }
      return;
    }
    if (p.failUntil && Date.now() < p.failUntil) return;
    try {
      const r = await this.broker.placeStop(s.epic, p.dir, p.size, lvl);
      const preIds = this.positions.filter((x) => x.epic === s.epic).map((x) => x.dealId);
      Object.assign(p, { orderId: r.orderId, placedAt: Date.now(), dirty: false, failUntil: 0, preIds });
      this.log(s.epic, 'zone', `L${p.layer} ${D(p.dir)} STOP ${p.size} @ ${lvl.toFixed(2)} • en attente de déclenchement`);
    } catch (e) {
      p.failUntil = Date.now() + 60e3;
      this.log(s.epic, 'error', `STOP L${p.layer} refusé (${e.message}) · surveillance virtuelle`);
    }
  }

  canTrade() {
    if (this.broker.env === 'live' && !this.global.liveArmed) return false;
    if (this.broker.name === 'capital' && this.hedgingMode === false) return false;
    return true;
  }

  dayCheck(now) {
    // Nouveau compte (passage simulation → Capital.com, autre sous-compte…) : rien de l'ancien
    // compte ne doit servir (solde de départ, historique, paniers).
    const acct = `${this.broker.name}:${this.broker.env}:${this.account.id}`;
    if (this.global.accountKey !== acct) {
      const first = !this.global.accountKey;
      this.global.accountKey = acct;
      this.global.dayStart = null;
      this.global.halted = false;
      this.history = [];
      this.preds = [];
      for (const s of Object.values(this.sym)) { s.basket = newBasket(s.epic); s.trend = newTrend(); s.gt = newGtrend(); s.shadow = newShadow(s.epic); }
      if (!first || this.broker.name !== 'sim') this.log(null, 'info', `Compte ${this.account.name || this.account.id} (${this.account.currency}) · compteurs remis à zéro`);
    }
    const key = new Date(now).toISOString().slice(0, 10);
    if (this.global.dayKey !== key || this.global.dayStart === null) {
      this.global.dayKey = key;
      this.global.dayStart = this.account.balance;
      this.global.halted = false;
    }
    const pnl = this.account.equity - this.global.dayStart;
    if (!this.global.halted && this.global.dailyLossUsd > 0 && pnl <= -this.global.dailyLossUsd) {
      this.global.halted = true;
      this.log(null, 'stop', `Perte journalière ${pnl.toFixed(2)} USD ≤ -${this.global.dailyLossUsd} : plus de nouveau panier aujourd'hui`);
    }
  }

  async execute(s, a, floating) {
    const b = s.basket;
    if (a.type === 'open') {
      try {
        const fill = await this.broker.open(s.epic, a.dir, a.size);
        if (a.layer === 1) s.attempt = { ok: true };
        onFilled(b, s.cfg, a, fill, s.ind, this.broker.rules(s.epic));
        this.log(s.epic, 'order', `L${a.layer} ${D(a.dir)} ${fill.size} @ ${fill.level.toFixed(2)} · ticket ${fill.dealId}`);
        if (!b.pending) this.log(s.epic, 'warn', `Couches max. (${s.cfg.maxLayers}) atteintes · attente de l'objectif ou de la perte max.`);
      } catch (e) {
        onOpenFailed(b);
        if (a.layer === 1) s.attempt = { ok: false, error: e.message };
        this.log(s.epic, 'error', `Ouverture L${a.layer} impossible : ${e.message}`);
        if (!b.layers.length) { b.phase = 'cooldown'; b.cooldownUntil = Date.now() + 60e3; }
      }
    } else if (a.type === 'closeAll') {
      await this.closeBasket(s, a.reason, floating);
    }
  }

  async closeBasket(s, reason, floating) {
    const b = s.basket;
    b.phase = 'closing';
    if (b.pending?.orderId) {
      try { await this.broker.cancelStop(b.pending.orderId); } catch (e) { this.log(s.epic, 'error', `Annulation STOP : ${e.message}`); }
    }
    let profit = 0;
    const failed = [];
    for (const l of [...b.layers].reverse()) {
      try {
        const r = await this.broker.close(l.dealId);
        if (Number.isFinite(r.profit)) profit += r.profit;
      } catch (e) {
        failed.push(l);
        this.log(s.epic, 'error', `Clôture ${l.dealId} : ${e.message}`);
      }
    }
    if (failed.length) {
      b.layers = failed;
      b.phase = 'active';
      if (b.pending) b.pending.orderId = null;
      return;
    }
    const n = b.layers.length;
    const realized = profit || floating;
    this.history.push({ t: Date.now(), epic: s.epic, layers: n, reason, profit: realized, start: b.startedAt });
    onClosed(b, s.cfg, Date.now());
    this.log(s.epic, reason === 'tp' ? 'tp' : 'stop', `Panier clôturé · ${n} couche(s) · ${realized >= 0 ? '+' : ''}${realized.toFixed(2)} USD`);
  }

  // ---------- commandes ----------
  setEnabled(epic, on) {
    const s = this.sym[epic];
    if (!s) throw new Error('Symbole inconnu');
    if (on && this.broker.env === 'live' && !this.global.liveArmed) throw new Error('Compte RÉEL : arme d\'abord le trading réel dans les Réglages.');
    if (on && this.broker.name === 'capital' && this.hedgingMode === false) throw new Error('Active le mode couverture (hedging) du compte Capital.com dans les Réglages.');
    s.enabled = !!on;
    this.log(epic, 'info', on ? `Robot démarré · mode ${MODE_NAMES[s.cfg.mode] || s.cfg.mode}` : 'Robot arrêté (les positions ouvertes restent gérées)');
  }

  setConfig(epic, patch) {
    const s = this.sym[epic];
    if (!s) throw new Error('Symbole inconnu');
    const next = { ...s.cfg };
    if (patch.mode && patch.mode !== s.cfg.mode && (MODES[patch.mode] || ['trend', 'gtrend'].includes(patch.mode))) {
      if (patch.mode === 'trend' && !TREND_EPICS.includes(epic)) throw new Error('Mode Tendance réservé au bitcoin : il n\'a pas été rentable sur l\'or en backtest.');
      if (patch.mode === 'gtrend' && !GT_EPICS.includes(epic)) throw new Error('Tendance lente réservée à l\'or.');
      if (s.gt.legs.length) throw new Error('Une position tendance lente est ouverte : clôture-la avant de changer de mode.');
      if (s.basket.layers.length) throw new Error('Un panier est ouvert : clôture-le avant de changer de mode.');
      if (s.trend.pos) throw new Error('Une position tendance est ouverte : clôture-la avant de changer de mode.');
      // une entrée par jour : l'écart compte peu, on tolère un écart plus large qu'en scalping
      // les réglages Tendance déjà personnalisés (risque max., canaux…) sont conservés
      const keep = (o) => Object.fromEntries(Object.keys(o).filter((k) => s.cfg[k] !== undefined).map((k) => [k, s.cfg[k]]));
      if (patch.mode === 'gtrend') Object.assign(next, GTREND, keep(GTREND), { mode: 'gtrend', maxSpread: Math.max(next.maxSpread, 2) });
      else if (patch.mode === 'trend') Object.assign(next, TREND, Object.fromEntries(Object.keys(TREND).filter((k) => Number.isFinite(s.cfg[k])).map((k) => [k, s.cfg[k]])), { mode: 'trend', maxSpread: Math.max(next.maxSpread, 150) });
      else Object.assign(next, MODES[patch.mode], { mode: patch.mode }, s.cfg.mode === 'trend' ? { maxSpread: SYMBOLS[epic].maxSpread } : {});
      s.trend = newTrend();
      s.gt = newGtrend();
      s.daysAt = 0;
    }
    const nums = { baseLot: [0.01, 100], maxLot: [0.01, 1000], lotMult: [1, 3], maxLayers: [1, 10], tpUsd: [0.1, 100000], adxMin: [5, 60], diGap: [0, 40], zoneAtr: [0.3, 10], minZone: [0.01, 1e6], maxZone: [0.01, 1e6], maxSpread: [0, 1e6], maxBasketLossUsd: [1, 1e7], cooldownSec: [0, 3600], entryDays: [10, 100], exitDays: [5, 60], stopAtr: [0.5, 5], riskPct: [0.1, 3], maxRiskPct: [0.1, 5], fast: [10, 100], slow: [50, 300], volTarget: [5, 30], maxLev: [0.5, 5], rebalPct: [5, 50], trailPips: [0, 100000], trailKeep: [5, 95], pipUsd: [0.0001, 100] };
    for (const [k, [lo, hi]] of Object.entries(nums)) {
      if (patch[k] === undefined || patch[k] === '') continue;
      const v = +String(patch[k]).replace(',', '.');
      if (!Number.isFinite(v)) throw new Error(`Valeur invalide pour ${k}`);
      next[k] = Math.min(hi, Math.max(lo, ['maxLayers', 'entryDays', 'exitDays', 'fast', 'slow', 'trailPips'].includes(k) ? Math.round(v) : v));
    }
    if (next.fast !== undefined && next.slow <= next.fast) throw new Error('L\'EMA lente doit être plus longue que la rapide.');
    if (patch.tpMode && ['FIXED', 'SCALED'].includes(patch.tpMode)) next.tpMode = patch.tpMode;
    for (const k of ['emaFilter', 'zoneAdaptive', 'newsGuard', 'trailOn', 'noSignalClose', 'sameDirOnly']) if (typeof patch[k] === 'boolean') next[k] = patch[k];
    s.cfg = next;
    this.log(epic, 'info', 'Réglages mis à jour');
  }

  setGlobal(patch) {
    if (patch.liveArmed !== undefined) {
      this.global.liveArmed = patch.liveArmed === true;
      if (!this.global.liveArmed) for (const s of Object.values(this.sym)) s.enabled = false;
      this.log(null, 'warn', this.global.liveArmed ? 'Trading RÉEL armé' : 'Trading réel désarmé · robots arrêtés');
    }
    for (const k of ['dailyLossUsd', 'newsBefore', 'newsAfter']) {
      if (patch[k] !== undefined && Number.isFinite(+patch[k])) this.global[k] = Math.max(0, +patch[k]);
    }
    if (patch.resetHalt) this.global.halted = false;
    if (patch.newsAlerts !== undefined) {
      this.global.newsAlerts = patch.newsAlerts === true;
      // les annonces déjà publiées ne sont pas signalées d'un coup à l'activation
      if (this.global.newsAlerts) for (const e of this.calendar.justReleased?.(Date.now(), 30 * 60e3) || []) { this.markSent(e); this.markSent(e, '|act'); }
      this.log(null, 'info', this.global.newsAlerts ? 'Alertes des annonces majeures activées' : 'Alertes des annonces majeures désactivées');
    }
  }

  // ---------- alertes des annonces majeures ----------
  pushKeys() {
    if (!this.push.keys) this.push.keys = vapidKeys();
    return this.push.keys;
  }

  subscribe(sub) {
    const s = cleanSub(sub);
    if (!s) throw new Error('Abonnement aux notifications invalide');
    this.push.subs = [...this.push.subs.filter((x) => x.endpoint !== s.endpoint), { ...s, at: Date.now() }].slice(-10);
    this.log(null, 'info', `Notifications activées sur cet appareil (${this.push.subs.length} appareil(s))`);
  }

  unsubscribe(endpoint) {
    this.push.subs = this.push.subs.filter((x) => x.endpoint !== endpoint);
  }

  markSent(e, suffix = '') {
    const k = `${e.time}|${e.title}${suffix}`;
    if (!this.push.sent.includes(k)) this.push.sent.push(k);
    this.push.sent = this.push.sent.filter((x) => +x.split('|')[0] > Date.now() - 48 * 3600e3).slice(-200);
  }

  async notify(msg) {
    if (!this.push.subs.length) return { sent: 0, gone: [], errors: [] };
    const r = await sendPush(this.push.subs, msg, this.pushKeys());
    if (r.gone.length) this.push.subs = this.push.subs.filter((x) => !r.gone.includes(x.endpoint));
    if (r.errors.length) this.log(null, 'warn', `Notification non remise : ${r.errors[0]}`);
    return r;
  }

  /** Chiffre réel lu à la source officielle (BLS, Fed) dans les 30 min qui suivent la publication. */
  async fillActual(e, now = Date.now()) {
    if (e.act || !specFor(e.title) || now < e.time || now - e.time > 30 * 60e3) return;
    if (e.actTry && now - e.actTry < 4000) return; // au plus une lecture toutes les 4 s
    e.actTry = now;
    try {
      const a = await fetchActual(e, { env: this.env, fetchImpl: this.fetchImpl });
      if (a) { e.act = a; delete e.actErr; }
    } catch (err) {
      e.actErr = err.message;
    }
  }

  /**
   * Alerte pour chaque annonce à fort impact publiée (une seule fois par annonce). Si la source officielle
   * donne le chiffre, l'alerte l'attend jusqu'à 2 min ; sinon elle part sans, et le chiffre suit dans une
   * seconde alerte dès qu'il est lu (jusqu'à 30 min après).
   */
  async newsAlerts(now = Date.now()) {
    if (!this.global.newsAlerts) return 0;
    let n = 0;
    for (const e of this.calendar.justReleased?.(now, 30 * 60e3) || []) {
      const k = `${e.time}|${e.title}`;
      const mapped = !!specFor(e.title);
      await this.fillActual(e, now);
      const sent = this.push.sent.includes(k);
      if (!sent) {
        if (now - e.time > 10 * 60e3) continue;
        if (mapped && !e.act && now - e.time < 120e3) continue; // le chiffre arrive en général en quelques secondes
        this.markSent(e);
        if (e.act) this.markSent(e, '|act');
        const title = `📢 ${evName(e.title)} : ${e.act || 'publié'}`;
        const body = [e.act ? versus(e.act, e.fcst) : (mapped ? 'chiffre pas encore lu à la source officielle' : ''), e.fcst ? `prévu ${e.fcst}` : '', e.prev ? `précédent ${e.prev}` : '', `publié à ${hm(e.time)}`].filter(Boolean).join(' · ');
        this.log(null, 'news', `${title} — ${body}`);
        await this.notify({ title, body: `${body}. Forte volatilité possible sur l'or et le bitcoin.`, tag: k, url: './#calendar' });
        n++;
      } else if (mapped && e.act && !this.push.sent.includes(`${k}|act`)) {
        this.markSent(e, '|act');
        const title = `📊 ${evName(e.title)} : ${e.act}`;
        const body = [versus(e.act, e.fcst), e.fcst ? `prévu ${e.fcst}` : '', e.prev ? `précédent ${e.prev}` : ''].filter(Boolean).join(' · ');
        this.log(null, 'news', `${title} — ${body}`);
        await this.notify({ title, body, tag: k, url: './#calendar' });
        n++;
      }
    }
    return n;
  }

  async closeAll(epic) {
    const s = this.sym[epic];
    if (!s) throw new Error('Symbole inconnu');
    if (s.trend.pos) return this.trendClose(s, 'manual');
    if (s.gt.legs.length) { s.gt.want = null; return this.gtCloseAll(s, 'manual'); }
    if (!s.basket.layers.length) return;
    const ids = new Set(s.basket.layers.map((l) => l.dealId));
    const floating = this.positions.filter((p) => ids.has(p.dealId)).reduce((a, p) => a + p.upl, 0);
    await this.closeBasket(s, 'manual', floating);
  }

  async closePosition(dealId) {
    await this.broker.close(dealId);
    this.positions = this.positions.filter((p) => p.dealId !== dealId);
    this.log(null, 'order', `Position ${dealId} clôturée manuellement`);
  }

  /** dealId des positions ouvertes par le robot (paniers, Tendance, Tendance lente). */
  robotIds() {
    return new Set(Object.values(this.sym).flatMap((s) => [
      ...(s.basket?.layers || []).map((l) => l.dealId),
      ...(s.trend?.pos ? [s.trend.pos.dealId] : []),
      ...(s.gt?.legs || []).map((l) => l.dealId),
    ]));
  }

  /**
   * Clôture manuelle groupée. which : 'win' (positions en gain) ou 'all' ; scope : 'all' | 'bot' | 'ext'.
   * Lit d'abord les positions à jour chez le courtier (gain réel du moment), puis clôture une par une
   * dans la limite de `budgetMs` ; `left` indique ce qu'il reste à clôturer (l'app relance).
   */
  async closeBulk({ which = 'win', scope = 'all' } = {}) {
    if (!['win', 'all'].includes(which)) throw new Error('Choix de clôture inconnu');
    if (!['all', 'bot', 'ext'].includes(scope)) throw new Error('Filtre inconnu');
    const t0 = Date.now();
    this.positions = await this.broker.positions();
    const mine = this.robotIds();
    const pick = this.positions.filter((p) => (scope === 'all' || (scope === 'bot') === mine.has(p.dealId)) && (which === 'all' || p.upl > 0));
    const fire = async (ps) => (this.broker.closeMany
      ? this.broker.closeMany(ps.map((p) => p.dealId))
      : Promise.all(ps.map((p) => this.broker.close(p.dealId).then(() => ({ id: p.dealId, ok: true }), (e) => ({ id: p.dealId, ok: false, error: e.message })))));
    let res = await fire(pick);
    // relecture : une position encore ouverte (refus, limite de débit) est relancée une fois
    let still = new Set((await this.broker.positions().catch(() => this.positions)).map((p) => p.dealId));
    const again = pick.filter((p) => still.has(p.dealId));
    if (again.length) {
      res = res.filter((r) => !again.some((p) => p.dealId === r.id)).concat(await fire(again));
      this.positions = await this.broker.positions().catch(() => this.positions);
      still = new Set(this.positions.map((p) => p.dealId));
    } else {
      this.positions = this.positions.filter((p) => still.has(p.dealId));
    }
    const done = pick.filter((p) => !still.has(p.dealId));
    const closed = done.length;
    const pnl = done.reduce((a, p) => a + p.upl, 0);
    const errors = pick.filter((p) => still.has(p.dealId)).map((p) => `${p.dealId} : ${res.find((r) => r.id === p.dealId)?.error || 'toujours ouverte'}`);
    const left = 0;
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    const what = which === 'win' ? 'en gain' : 'gains et pertes';
    if (closed) this.log(null, 'order', `Clôture manuelle groupée (${what}) : ${closed} position(s) en ${secs} s, résultat ≈ ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} ${this.account?.currency || ''}`.trim());
    if (errors.length) this.log(null, 'error', `Clôture groupée : ${errors.length} refus (${errors[0]})`);
    return { found: pick.length, closed, pnl: +pnl.toFixed(2), left, errors: errors.length, secs: +secs };
  }

  async enableHedging() {
    this.hedgingMode = await this.broker.enableHedging();
    this.hedgingAt = Date.now();
    this.log(null, 'info', `Mode couverture : ${this.hedgingMode ? 'activé' : 'toujours désactivé'}`);
    return this.hedgingMode;
  }

  // ---------- état pour l'interface ----------
  snapshot() {
    const now = Date.now();
    const a = this.account || { balance: 0, equity: 0, floating: 0, margin: 0, available: 0, currency: 'USD' };
    const block = this.calendar.block(now, this.global.newsBefore, this.global.newsAfter);
    const today = this.history.filter((h) => new Date(h.t).toISOString().slice(0, 10) === this.global.dayKey);
    return {
      t: now,
      broker: this.broker.name, env: this.broker.env, status: this.status, error: this.lastError,
      lastTick: this.lastTick, lastCron: this.lastCron,
      magic: MAGIC, hedging: this.hedgingMode,
      license: { plan: 'lifetime' },
      account: a,
      todayPnl: this.global.dayStart !== null ? a.equity - this.global.dayStart : 0,
      todayBaskets: today.length,
      global: this.global,
      positions: this.positions,
      orders: this.orders,
      history: this.history.slice(-50).reverse(),
      preds: this.preds.slice(-300),
      calendar: { events: this.calendar.upcoming(now), all: this.calendar.recent?.(now) || [], next: this.calendar.nextHigh(now), block, error: this.calendar.error, devices: this.push.subs.length, src: this.push.src || null },
      symbols: Object.fromEntries(Object.values(this.sym).map((s) => {
        const ids = new Set(s.basket.layers.map((l) => l.dealId));
        const floating = this.positions.filter((p) => ids.has(p.dealId)).reduce((x, p) => x + p.upl, 0);
        return [s.epic, {
          epic: s.epic, ...SYMBOLS[s.epic], cfg: s.cfg, enabled: s.enabled, quote: s.quote, ind: s.ind,
          basket: { ...s.basket, floating, target: tpTarget(s.cfg, s.basket.layers.length) },
          trend: { ...s.trend, floating: s.trend.pos ? (this.positions.find((p) => p.dealId === s.trend.pos.dealId)?.upl ?? 0) : 0 },
          gt: { ...s.gt, held: held(s.gt), floating: s.gt.legs.reduce((x, l) => x + (this.positions.find((p) => p.dealId === l.dealId)?.upl ?? 0), 0) },
        }];
      })),
    };
  }

  candles(epic) { return this.sym[epic]?.candles.slice(-200) || []; }
}
