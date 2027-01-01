// Robot : un « cycle » (tick) lit le marché, exécute les décisions du moteur et synchronise les
// ordres STOP de couverture chez le courtier. L'état complet s'exporte en JSON entre deux cycles,
// ce qui permet de tourner en serverless (Vercel) aussi bien qu'en boucle locale.

import { snapshot } from './indicators.js';
import { SYMBOLS, MODES, defaultConfig, newBasket, step, onFilled, onOpenFailed, onClosed, tpTarget } from './strategy.js';
import { TREND, DAY, newTrend, trendStep } from './turtle.js';
import { ICT, newIct, ictStep } from './ict.js';
import { GTREND, newGtrend, gtStep, held } from './goldtrend.js';
import { newShadow, shadowStep } from './shadow.js';

export const EPICS = Object.keys(SYMBOLS);
const MAGIC = 7773961;
const MISSING_GRACE_MS = 20e3;
const D = (dir) => (dir > 0 ? 'ACHAT' : 'VENTE');
export const MODE_NAMES = { auto: 'Couverture auto', volatile: 'Marché volatil', trend: 'Tendance (Turtle)', ict: 'Smart Money (FVG / OTE)', gtrend: 'Tendance lente (EMA 50/200)' };
// Le mode Tendance n'est proposé que là où il a tenu en backtest (bitcoin, 2018-2026).
export const TREND_EPICS = ['BTCUSD'];
// Setups Smart Money de la vidéo D.A.B (FVG H1 / OTE H1 + IFVG M5) : or uniquement.
export const ICT_EPICS = ['GOLD'];
// Tendance lente EMA 50/200 achat seul : validée sur l'or (PAXG 2020-2026).
export const GT_EPICS = ['GOLD'];
const HOUR = 3600e3;
const M5 = 300e3;

export class Bot {
  constructor({ broker, calendar }) {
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
    this.global = { liveArmed: false, dailyLossUsd: 300, newsBefore: 15, newsAfter: 15, dayKey: '', dayStart: null, halted: false };
    this.sym = {};
    for (const epic of EPICS) {
      this.sym[epic] = { epic, cfg: defaultConfig(epic), enabled: false, basket: newBasket(epic), trend: newTrend(), ict: newIct(), gt: newGtrend(), shadow: newShadow(epic), attempt: null, days: [], daysAt: 0, m5: [], m5At: 0, h1: [], h1At: 0, quote: null, candles: [], ind: null, barTime: 0, candlesAt: 0 };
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
      if (x.basket) {
        t.basket = { ...newBasket(epic), ...x.basket };
        // un cycle interrompu en pleine ouverture / clôture reprend dans un état stable
        if (['opening', 'closing'].includes(t.basket.phase) && Date.now() - (s.lastTick || 0) > 60e3) t.basket.phase = t.basket.layers.length ? 'active' : 'idle';
      }
      if (x.trend) t.trend = { ...newTrend(), ...x.trend };
      if (x.ict) t.ict = { ...newIct(), ...x.ict };
      if (x.gt) t.gt = { ...newGtrend(), ...x.gt };
      Object.assign(t, { m5: x.m5 || [], m5At: x.m5At || 0, h1: x.h1 || [], h1At: x.h1At || 0 });
      if (x.shadow) t.shadow = { ...newShadow(epic), ...x.shadow };
      t.days = x.days || [];
      t.daysAt = x.daysAt || 0;
      Object.assign(t, { quote: x.quote || null, candles: x.candles || [], ind: x.ind || null, barTime: x.barTime || 0, candlesAt: x.candlesAt || 0 });
    }
    for (const k of ['feed', 'history', 'preds', 'positions', 'orders']) if (Array.isArray(s[k])) this[k] = s[k];
    for (const k of ['account', 'hedgingMode', 'hedgingAt', 'status', 'lastError', 'lastTick', 'lastCron']) if (s[k] !== undefined) this[k] = s[k];
    this.broker.restore?.(s.broker);
    this.calendar.restore?.(s.calendar);
    if (this.broker.env === 'live' && !this.global.liveArmed) for (const t of Object.values(this.sym)) t.enabled = false;
    return this;
  }

  exportState() {
    return {
      v: 2,
      global: this.global,
      sym: Object.fromEntries(EPICS.map((e) => {
        const t = this.sym[e];
        return [e, { cfg: t.cfg, enabled: t.enabled, basket: t.basket, trend: t.trend, ict: t.ict, gt: t.gt, shadow: t.shadow, days: t.days.slice(t.cfg.mode === 'gtrend' ? -320 : -80), daysAt: t.daysAt, m5: t.m5.slice(-300), m5At: t.m5At, h1: t.h1.slice(-100), h1At: t.h1At, quote: t.quote, candles: t.candles.slice(-240), ind: t.ind, barTime: t.barTime, candlesAt: t.candlesAt }];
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
      if (s.cfg.mode === 'ict') {
        // M5 juste après chaque clôture de bougie (25 h d'historique), H1 à chaque heure (≈ 4 jours)
        if (Math.floor(now / M5) !== Math.floor(s.m5At / M5) || now - s.m5At > 5 * 60e3) {
          try { s.m5 = await this.broker.candles(s.epic, 300, 'MINUTE_5'); s.m5At = now; } catch (e) { this.log(s.epic, 'error', `Bougies M5 : ${e.message}`); }
        }
        if (Math.floor(now / HOUR) !== Math.floor(s.h1At / HOUR) || now - s.h1At > 15 * 60e3) {
          try { s.h1 = await this.broker.candles(s.epic, 100, 'HOUR'); s.h1At = now; } catch (e) { this.log(s.epic, 'error', `Bougies H1 : ${e.message}`); }
        }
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
      if (s.cfg.mode === 'ict') { await this.ictCycle(s, now, alive); continue; }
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
      this.history.push({ t: now, epic: s.epic, layers: 1, reason: 'trend-stop', profit: g.lastUpl ?? est, start: g.time });
    }
    if (tr.pos) {
      const p = this.positions.find((x) => x.dealId === tr.pos.dealId);
      if (p) tr.pos.lastUpl = p.upl;
    }
    for (const a of res.actions) {
      if (a.type === 'open') await this.trendOpen(s, a);
      else if (a.type === 'close') await this.trendClose(s, a.reason);
    }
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
    for (const l of res.gone) this.history.push({ t: now, epic: s.epic, layers: 1, reason: 'gt-manual', profit: l.lastUpl ?? 0, start: l.time });
    for (const l of st.legs) {
      const p = this.positions.find((x) => x.dealId === l.dealId);
      if (p) l.lastUpl = p.upl;
    }
    if (!tradeable && res.actions.length) return; // marché fermé : l'ordre attendra la réouverture
    for (const a of res.actions) {
      if (a.type === 'add') await this.gtAdd(s, a.size);
      else if (a.type === 'closeAll') await this.gtCloseAll(s, a.reason);
      else if (a.type === 'rebuild') { if (await this.gtCloseAll(s, 'rebal')) await this.gtAdd(s, a.size); }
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

  // ---------- mode Smart Money (FVG / OTE) ----------
  async ictCycle(s, now, alive) {
    const st = s.ict;
    const tradeable = !s.quote.status || s.quote.status === 'TRADEABLE';
    const res = ictStep(st, s.cfg, {
      now, m5: s.m5, h1: s.h1, bid: s.quote.bid, ask: s.quote.ask, alive,
      enabled: s.enabled && tradeable && !this.global.halted && this.canTrade(),
      equity: this.account.equity, rules: this.broker.rules(s.epic), maxSpread: s.cfg.maxSpread,
    });
    for (const e of res.events) {
      if (e.kind === 'signal' && !s.enabled && !st.pos) continue;
      this.log(s.epic, e.kind, e.text);
    }
    if (res.gone) this.ictDone(s, res.gone, res.gone.legs.some((l) => l.closed === 'tp') ? 'tp' : 'stop');
    if (st.pos) {
      for (const l of st.pos.legs) {
        const p = this.positions.find((x) => x.dealId === l.dealId);
        if (p) l.lastUpl = p.upl;
      }
    }
    for (const a of res.actions) {
      if (a.type === 'open') await this.ictOpen(s, a);
      else if (a.type === 'move') await this.ictMove(s, a.stop);
      else if (a.type === 'close') await this.ictClose(s, a.reason);
    }
  }

  /** Résultat d'un morceau fermé chez le courtier (TP ou stop) : estimé au niveau touché. */
  legProfit(p, l) {
    if (Number.isFinite(l.profit)) return l.profit;
    const exit = l.closed === 'tp' ? l.tp : p.stop;
    return l.closed ? p.dir * (exit - p.entry) * l.size : (l.lastUpl ?? 0);
  }

  ictDone(s, p, reason) {
    const profit = p.legs.reduce((a, l) => a + this.legProfit(p, l), 0);
    this.history.push({ t: Date.now(), epic: s.epic, layers: p.legs.length, reason: `ict-${reason}`, profit, start: p.time, strat: p.strat });
    this.log(s.epic, profit >= 0 ? 'tp' : 'stop', `Trade ${p.strat} terminé · ${p.legs.filter((l) => l.closed === 'tp').length}/${p.legs.length} TP · ${profit >= 0 ? '+' : ''}${profit.toFixed(2)} USD`);
  }

  async ictOpen(s, a) {
    const st = s.ict;
    const dec = SYMBOLS[s.epic].decimals;
    const stop = +a.stop.toFixed(dec);
    const legs = [];
    let brokerStop = true;
    let lastErr = '';
    for (const l of a.legs) {
      const tp = +l.tp.toFixed(dec);
      let fill;
      try {
        fill = await this.broker.open(s.epic, a.dir, l.size, stop, tp);
      } catch (e) {
        lastErr = e.message;
        this.log(s.epic, 'error', `TP${l.n} : ouverture avec stop/objectif refusée : ${e.message}`);
        if (e.status && e.status < 500 && /stop|profit|limit|level/i.test(e.message)) {
          try { fill = await this.broker.open(s.epic, a.dir, l.size); brokerStop = false; } catch (e2) { lastErr = e2.message; }
        }
      }
      if (fill) legs.push({ n: l.n, dealId: fill.dealId, size: fill.size, tp, level: fill.level, closed: null });
    }
    if (!legs.length) { st.failUntil = Date.now() + 5 * 60e3; s.attempt = { ok: false, error: lastErr }; this.log(s.epic, 'error', `Trade ${a.strat} non ouvert : ${lastErr}`); return; }
    s.attempt = { ok: true };
    const entry = legs.reduce((x, l) => x + l.level * l.size, 0) / legs.reduce((x, l) => x + l.size, 0);
    st.pos = { strat: a.strat, dir: a.dir, entry, stop, target: a.target, legs, brokerStop, be: false, time: Date.now() };
    this.log(s.epic, 'order', `Smart Money ${a.strat} · ${D(a.dir)} ${legs.length} morceau(x) @ ${entry.toFixed(2)} · stop ${stop.toFixed(2)}${brokerStop ? ' et TP chez le courtier' : ' (surveillance virtuelle)'}`);
  }

  async ictMove(s, stop) {
    const p = s.ict.pos;
    if (!p) return;
    const lvl = +stop.toFixed(SYMBOLS[s.epic].decimals);
    for (const l of p.legs.filter((x) => !x.closed)) {
      try { await this.broker.updatePosition(l.dealId, lvl, l.tp); } catch (e) {
        p.brokerStop = false;
        this.log(s.epic, 'error', `Stop à l'entrée refusé pour ${l.dealId} (${e.message}) · surveillance virtuelle`);
      }
    }
  }

  async ictClose(s, reason) {
    const p = s.ict.pos;
    if (!p) return;
    let ok = true;
    for (const l of p.legs.filter((x) => !x.closed)) {
      try {
        const r = await this.broker.close(l.dealId);
        l.profit = Number.isFinite(r.profit) ? r.profit : (l.lastUpl ?? 0);
        l.closed = reason;
      } catch (e) { ok = false; this.log(s.epic, 'error', `Clôture ${l.dealId} : ${e.message}`); }
    }
    if (!ok) return;
    s.ict.pos = null;
    this.ictDone(s, p, reason);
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
      for (const s of Object.values(this.sym)) { s.basket = newBasket(s.epic); s.trend = newTrend(); s.ict = newIct(); s.gt = newGtrend(); s.shadow = newShadow(s.epic); }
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
    if (patch.mode && patch.mode !== s.cfg.mode && (MODES[patch.mode] || ['trend', 'ict', 'gtrend'].includes(patch.mode))) {
      if (patch.mode === 'trend' && !TREND_EPICS.includes(epic)) throw new Error('Mode Tendance réservé au bitcoin : il n\'a pas été rentable sur l\'or en backtest.');
      if (patch.mode === 'ict' && !ICT_EPICS.includes(epic)) throw new Error('Mode Smart Money réservé à l\'or.');
      if (s.ict.pos) throw new Error('Un trade Smart Money est ouvert : clôture-le avant de changer de mode.');
      if (patch.mode === 'gtrend' && !GT_EPICS.includes(epic)) throw new Error('Tendance lente réservée à l\'or.');
      if (s.gt.legs.length) throw new Error('Une position tendance lente est ouverte : clôture-la avant de changer de mode.');
      if (s.basket.layers.length) throw new Error('Un panier est ouvert : clôture-le avant de changer de mode.');
      if (s.trend.pos) throw new Error('Une position tendance est ouverte : clôture-la avant de changer de mode.');
      // une entrée par jour : l'écart compte peu, on tolère un écart plus large qu'en scalping
      // les réglages Tendance déjà personnalisés (risque max., canaux…) sont conservés
      const keep = (o) => Object.fromEntries(Object.keys(o).filter((k) => s.cfg[k] !== undefined).map((k) => [k, s.cfg[k]]));
      if (patch.mode === 'gtrend') Object.assign(next, GTREND, keep(GTREND), { mode: 'gtrend', maxSpread: Math.max(next.maxSpread, 2) });
      else if (patch.mode === 'ict') Object.assign(next, ICT, keep(ICT), { mode: 'ict' }, s.cfg.mode === 'trend' ? { maxSpread: SYMBOLS[epic].maxSpread } : {});
      else if (patch.mode === 'trend') Object.assign(next, TREND, Object.fromEntries(Object.keys(TREND).filter((k) => Number.isFinite(s.cfg[k])).map((k) => [k, s.cfg[k]])), { mode: 'trend', maxSpread: Math.max(next.maxSpread, 150) });
      else Object.assign(next, MODES[patch.mode], { mode: patch.mode }, s.cfg.mode === 'trend' ? { maxSpread: SYMBOLS[epic].maxSpread } : {});
      s.trend = newTrend();
      s.ict = newIct();
      s.gt = newGtrend();
      s.daysAt = 0;
      s.m5At = 0;
      s.h1At = 0;
    }
    const nums = { baseLot: [0.01, 100], maxLot: [0.01, 1000], lotMult: [1, 3], maxLayers: [1, 10], tpUsd: [0.1, 100000], adxMin: [5, 60], diGap: [0, 40], zoneAtr: [0.3, 10], minZone: [0.01, 1e6], maxZone: [0.01, 1e6], maxSpread: [0, 1e6], maxBasketLossUsd: [1, 1e7], cooldownSec: [0, 3600], entryDays: [10, 100], exitDays: [5, 60], stopAtr: [0.5, 5], riskPct: [0.1, 3], maxRiskPct: [0.1, 5], minRR: [1, 5], legAtr: [1, 8], closeHour: [12, 23], bStart: [11, 16], tokyoStart: [0, 5], tokyoEnd: [3, 8], fast: [10, 100], slow: [50, 300], volTarget: [5, 30], maxLev: [0.5, 5], rebalPct: [5, 50] };
    for (const [k, [lo, hi]] of Object.entries(nums)) {
      if (patch[k] === undefined || patch[k] === '') continue;
      const v = +String(patch[k]).replace(',', '.');
      if (!Number.isFinite(v)) throw new Error(`Valeur invalide pour ${k}`);
      next[k] = Math.min(hi, Math.max(lo, ['maxLayers', 'entryDays', 'exitDays', 'closeHour', 'bStart', 'tokyoStart', 'tokyoEnd', 'fast', 'slow'].includes(k) ? Math.round(v) : v));
    }
    if (next.fast !== undefined && next.slow <= next.fast) throw new Error('L\'EMA lente doit être plus longue que la rapide.');
    if (next.tokyoEnd !== undefined && next.tokyoEnd <= next.tokyoStart) throw new Error('La session de Tokyo doit finir après son début.');
    if (patch.tpMode && ['FIXED', 'SCALED'].includes(patch.tpMode)) next.tpMode = patch.tpMode;
    for (const k of ['emaFilter', 'zoneAdaptive', 'newsGuard', 'stratA', 'stratB']) if (typeof patch[k] === 'boolean') next[k] = patch[k];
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
  }

  async closeAll(epic) {
    const s = this.sym[epic];
    if (!s) throw new Error('Symbole inconnu');
    if (s.trend.pos) return this.trendClose(s, 'manual');
    if (s.ict.pos) return this.ictClose(s, 'manual');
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
      calendar: { events: this.calendar.upcoming(now), next: this.calendar.nextHigh(now), block, error: this.calendar.error },
      symbols: Object.fromEntries(Object.values(this.sym).map((s) => {
        const ids = new Set(s.basket.layers.map((l) => l.dealId));
        const floating = this.positions.filter((p) => ids.has(p.dealId)).reduce((x, p) => x + p.upl, 0);
        return [s.epic, {
          epic: s.epic, ...SYMBOLS[s.epic], cfg: s.cfg, enabled: s.enabled, quote: s.quote, ind: s.ind,
          basket: { ...s.basket, floating, target: tpTarget(s.cfg, s.basket.layers.length) },
          trend: { ...s.trend, floating: s.trend.pos ? (this.positions.find((p) => p.dealId === s.trend.pos.dealId)?.upl ?? 0) : 0 },
          gt: { ...s.gt, held: held(s.gt), floating: s.gt.legs.reduce((x, l) => x + (this.positions.find((p) => p.dealId === l.dealId)?.upl ?? 0), 0) },
          ict: { ...s.ict, floating: s.ict.pos ? s.ict.pos.legs.reduce((x, l) => x + (l.closed ? this.legProfit(s.ict.pos, l) : (this.positions.find((p) => p.dealId === l.dealId)?.upl ?? 0)), 0) : 0 },
        }];
      })),
    };
  }

  candles(epic) { return this.sym[epic]?.candles.slice(-200) || []; }
}
