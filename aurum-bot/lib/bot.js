// Orchestration : boucle de marché, exécution des actions du moteur, garde-fous de compte,
// journal en direct et persistance de l'état.

import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { snapshot } from './indicators.js';
import { FREE, isLifetimeCode } from './license.js';
import { SYMBOLS, MODES, defaultConfig, newBasket, step, onFilled, onOpenFailed, onClosed, tpTarget } from './strategy.js';

const EPICS = Object.keys(SYMBOLS);
const MAGIC = 7773961;

export class Bot extends EventEmitter {
  constructor({ broker, calendar, dataDir = './data', loopMs = 2000, licenseCode = '' }) {
    super();
    this.broker = broker;
    this.calendar = calendar;
    this.loopMs = loopMs;
    this.file = path.join(dataDir, 'state.json');
    fs.mkdirSync(dataDir, { recursive: true });
    this.feed = [];
    this.history = [];
    this.account = null;
    this.positions = [];
    this.hedgingMode = null;
    this.status = 'starting';
    this.lastError = null;
    this.global = { license: { plan: 'free', activatedAt: 0 }, liveArmed: false, dailyLossUsd: 300, newsBefore: 15, newsAfter: 15, dayKey: '', dayStart: null, halted: false };
    this.sym = {};
    for (const epic of EPICS) {
      this.sym[epic] = { epic, cfg: defaultConfig(epic), enabled: false, basket: newBasket(epic), quote: null, candles: [], ind: null, barTime: 0, candlesAt: 0 };
    }
    this.load();
    // Code fourni par variable d'environnement (AURUM_LICENSE) : licence conservée même si
    // le disque du serveur est effacé lors d'un redéploiement.
    if (licenseCode && isLifetimeCode(licenseCode) && this.global.license.plan !== 'lifetime') {
      this.global.license = { plan: 'lifetime', activatedAt: Date.now() };
    }
    this.enforceLicense();
  }

  get lifetime() { return this.global.license?.plan === 'lifetime'; }

  /** Version FREE : ramène l'état dans les limites autorisées. */
  enforceLicense() {
    if (this.lifetime) return;
    this.global.liveArmed = false;
    for (const s of Object.values(this.sym)) {
      if (!FREE.epics.includes(s.epic)) s.enabled = false;
      if (!FREE.modes.includes(s.cfg.mode)) s.cfg = { ...s.cfg, ...MODES.auto, mode: 'auto' };
    }
  }

  requireLifetime(feature) {
    if (!this.lifetime) throw new Error(`${feature} : réservé à la version LIFETIME. Entre ton code d'activation dans Settings.`);
  }

  activate(code) {
    if (!isLifetimeCode(code)) throw new Error('Code d\'activation invalide');
    if (!this.lifetime) this.global.license = { plan: 'lifetime', activatedAt: Date.now() };
    this.log(null, 'tp', 'Licence LIFETIME activée · toutes les fonctionnalités débloquées');
    this.save();
  }

  // ---------- persistance ----------
  load() {
    try {
      const s = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      Object.assign(this.global, s.global || {});
      for (const epic of EPICS) {
        const x = s.sym?.[epic];
        if (!x) continue;
        this.sym[epic].cfg = { ...this.sym[epic].cfg, ...x.cfg };
        this.sym[epic].enabled = !!x.enabled;
        if (x.basket) {
          this.sym[epic].basket = { ...newBasket(epic), ...x.basket };
          if (['opening', 'closing'].includes(this.sym[epic].basket.phase)) this.sym[epic].basket.phase = this.sym[epic].basket.layers.length ? 'active' : 'idle';
        }
      }
      this.history = s.history || [];
    } catch { /* premier démarrage */ }
    if (this.broker.env === 'live' && !this.global.liveArmed) for (const s of Object.values(this.sym)) s.enabled = false;
  }

  save() {
    const data = {
      global: this.global,
      sym: Object.fromEntries(EPICS.map((e) => [e, { cfg: this.sym[e].cfg, enabled: this.sym[e].enabled, basket: this.sym[e].basket }])),
      history: this.history.slice(-200),
    };
    fs.writeFile(this.file, JSON.stringify(data), () => {});
  }

  log(epic, kind, text) {
    const e = { t: Date.now(), epic, kind, text };
    this.feed.push(e);
    if (this.feed.length > 300) this.feed.splice(0, this.feed.length - 300);
    this.emit('feed', e);
  }

  // ---------- démarrage ----------
  async start() {
    try {
      this.account = await this.broker.init();
      this.hedgingMode = await this.broker.hedging().catch(() => null);
      this.status = 'running';
      this.log(null, 'info', `Connecté · ${this.broker.name === 'sim' ? 'SIMULATION' : `Capital.com ${this.broker.env.toUpperCase()}`} · ${this.account.name || ''}`);
      if (this.hedgingMode === false) this.log(null, 'warn', 'Mode couverture désactivé sur le compte : active-le (Réglages) avant de lancer le robot.');
    } catch (e) {
      this.status = 'error';
      this.lastError = e.message;
      this.log(null, 'error', e.message);
    }
    this.calendar.refresh().catch(() => {});
    const loop = async () => {
      const t0 = Date.now();
      try { await this.tick(); this.lastError = null; if (this.status !== 'running') this.status = 'running'; } catch (e) {
        if (this.lastError !== e.message) this.log(null, 'error', e.message);
        this.lastError = e.message;
      }
      this.emit('state');
      this.timer = setTimeout(loop, Math.max(250, this.loopMs - (Date.now() - t0)));
    };
    loop();
  }

  stop() { clearTimeout(this.timer); }

  // ---------- boucle ----------
  async tick() {
    const now = Date.now();
    this.calendar.refresh().catch(() => {});
    const quotes = await this.broker.quotes(EPICS);
    for (const epic of EPICS) if (quotes[epic]) this.sym[epic].quote = quotes[epic];

    for (const s of Object.values(this.sym)) {
      if (now - s.candlesAt > 15e3 || (s.candles.length && Math.floor(now / 60e3) * 60e3 > s.candles[s.candles.length - 1].t)) {
        try {
          s.candles = await this.broker.candles(s.epic, 300);
          s.candlesAt = now;
        } catch (e) { this.log(s.epic, 'error', `Bougies : ${e.message}`); s.candlesAt = now; }
      }
      // bougie en cours mise à jour avec le dernier prix
      const last = s.candles[s.candles.length - 1];
      if (last && s.quote) {
        const mid = (s.quote.bid + s.quote.ask) / 2;
        const minute = Math.floor(now / 60e3) * 60e3;
        if (minute > last.t) s.candles.push({ t: minute, o: last.c, h: mid, l: mid, c: mid });
        else { last.c = mid; last.h = Math.max(last.h, mid); last.l = Math.min(last.l, mid); }
      }
      const closed = s.candles.filter((c) => c.t + 60e3 <= now);
      s.ind = snapshot(closed);
      s.barTime = closed.length ? closed[closed.length - 1].t : 0;
    }

    this.positions = await this.broker.positions();
    this.account = await this.broker.account();
    this.dayCheck(now);
    const alive = new Set(this.positions.map((p) => p.dealId));
    const block = this.calendar.block(now, this.global.newsBefore, this.global.newsAfter);

    for (const s of Object.values(this.sym)) {
      if (!s.quote || !Number.isFinite(s.quote.bid)) continue;
      const b = s.basket;
      const ids = new Set(b.layers.map((l) => l.dealId));
      const floating = this.positions.filter((p) => ids.has(p.dealId)).reduce((a, p) => a + p.upl, 0);
      const tradeable = !s.quote.status || s.quote.status === 'TRADEABLE';
      const res = step(b, s.cfg, {
        now, bid: s.quote.bid, ask: s.quote.ask, ind: s.ind, barTime: s.barTime, floating, alive,
        enabled: s.enabled && tradeable && !this.global.halted && this.canTrade(),
        newsBlock: s.cfg.newsGuard && !!block,
        rules: this.broker.rules(s.epic), decimals: SYMBOLS[s.epic].decimals,
      });
      for (const e of res.events) {
        if (e.kind === 'signal' && !s.enabled && b.phase !== 'active') continue; // radar silencieux quand le robot est arrêté
        this.log(s.epic, e.kind, e.text);
      }
      if (res.events.length && s.barTime && res.events.some((e) => e.kind === 'signal')) {
        const m = this.account.margin > 0 ? (this.account.equity / this.account.margin) * 100 : 0;
        if (s.enabled || b.phase === 'active') this.log(s.epic, 'equity', `Equity ${this.account.equity.toFixed(2)} • margin ${m ? `${Math.round(m)}%` : '—'}`);
      }
      for (const a of res.actions) await this.execute(s, a, floating);
      if (res.actions.length) this.save();
    }
  }

  canTrade() {
    if (this.broker.env === 'live' && !this.global.liveArmed) return false;
    if (this.broker.name === 'capital' && this.hedgingMode === false) return false;
    return true;
  }

  dayCheck(now) {
    const key = new Date(now).toISOString().slice(0, 10);
    if (this.global.dayKey !== key || this.global.dayStart === null) {
      this.global.dayKey = key;
      this.global.dayStart = this.account.balance;
      this.global.halted = false;
      this.save();
    }
    const pnl = this.account.equity - this.global.dayStart;
    if (!this.global.halted && this.global.dailyLossUsd > 0 && pnl <= -this.global.dailyLossUsd) {
      this.global.halted = true;
      this.log(null, 'stop', `Perte journalière ${pnl.toFixed(2)} USD ≤ -${this.global.dailyLossUsd} : plus de nouveau panier aujourd'hui`);
      this.save();
    }
  }

  async execute(s, a, floating) {
    const b = s.basket;
    if (a.type === 'open') {
      try {
        const fill = await this.broker.open(s.epic, a.dir, a.size);
        const pend = onFilled(b, s.cfg, a, fill, s.ind, this.broker.rules(s.epic));
        this.log(s.epic, 'order', `L${a.layer} ${a.dir > 0 ? 'BUY' : 'SELL'} ${fill.size} @ ${fill.level.toFixed(2)} · ticket ${fill.dealId}`);
        if (pend) this.log(s.epic, 'zone', `L${pend.layer} ${pend.dir > 0 ? 'BUY' : 'SELL'} STOP ${pend.size} @ ${pend.level.toFixed(2)} • waiting for trigger`);
        else this.log(s.epic, 'warn', `Couches max. (${s.cfg.maxLayers}) atteintes · attente de l'objectif ou de la perte max.`);
      } catch (e) {
        onOpenFailed(b);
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
      return;
    }
    const n = b.layers.length;
    const realized = profit || floating;
    this.history.push({ t: Date.now(), epic: s.epic, layers: n, reason, profit: realized, start: b.startedAt });
    onClosed(b, s.cfg, Date.now());
    this.log(s.epic, reason === 'tp' ? 'tp' : 'stop', `Panier clôturé · ${n} couche(s) · ${realized >= 0 ? '+' : ''}${realized.toFixed(2)} USD`);
    this.save();
  }

  // ---------- commandes ----------
  setEnabled(epic, on) {
    const s = this.sym[epic];
    if (!s) throw new Error('Symbole inconnu');
    if (on && !FREE.epics.includes(epic)) this.requireLifetime(`Robot ${SYMBOLS[epic].label}`);
    if (on && this.broker.env === 'live' && !this.global.liveArmed) throw new Error('Compte RÉEL : arme d\'abord le trading réel dans les Réglages.');
    if (on && this.broker.name === 'capital' && this.hedgingMode === false) throw new Error('Active le mode couverture (hedging) du compte Capital.com dans les Réglages.');
    s.enabled = !!on;
    this.log(epic, 'info', on ? `Robot démarré · mode ${s.cfg.mode === 'auto' ? 'Couverture auto' : 'Marché volatil'}` : 'Robot arrêté (les positions ouvertes restent gérées)');
    this.save();
  }

  setConfig(epic, patch) {
    const s = this.sym[epic];
    if (!s) throw new Error('Symbole inconnu');
    const next = { ...s.cfg };
    if (patch.mode && !FREE.modes.includes(patch.mode)) this.requireLifetime('Mode Marché volatil');
    if (patch.mode && MODES[patch.mode] && patch.mode !== s.cfg.mode) Object.assign(next, MODES[patch.mode], { mode: patch.mode });
    const nums = { baseLot: [0.01, 100], maxLot: [0.01, 1000], lotMult: [1, 3], maxLayers: [1, 10], tpUsd: [0.1, 100000], adxMin: [5, 60], diGap: [0, 40], zoneAtr: [0.3, 10], minZone: [0.01, 1e6], maxZone: [0.01, 1e6], maxSpread: [0, 1e6], maxBasketLossUsd: [1, 1e7], cooldownSec: [0, 3600] };
    for (const [k, [lo, hi]] of Object.entries(nums)) {
      if (patch[k] === undefined || patch[k] === '') continue;
      const v = +String(patch[k]).replace(',', '.');
      if (!Number.isFinite(v)) throw new Error(`Valeur invalide pour ${k}`);
      next[k] = Math.min(hi, Math.max(lo, k === 'maxLayers' ? Math.round(v) : v));
    }
    if (patch.tpMode && ['FIXED', 'SCALED'].includes(patch.tpMode)) next.tpMode = patch.tpMode;
    for (const k of ['emaFilter', 'zoneAdaptive', 'newsGuard']) if (typeof patch[k] === 'boolean') next[k] = patch[k];
    s.cfg = next;
    this.log(epic, 'info', 'Réglages mis à jour');
    this.save();
  }

  setGlobal(patch) {
    if (patch.liveArmed === true) this.requireLifetime('Trading réel');
    if (patch.liveArmed !== undefined) {
      this.global.liveArmed = patch.liveArmed === true;
      if (!this.global.liveArmed) for (const s of Object.values(this.sym)) s.enabled = false;
      this.log(null, 'warn', this.global.liveArmed ? 'Trading RÉEL armé' : 'Trading réel désarmé · robots arrêtés');
    }
    for (const k of ['dailyLossUsd', 'newsBefore', 'newsAfter']) {
      if (patch[k] !== undefined && Number.isFinite(+patch[k])) this.global[k] = Math.max(0, +patch[k]);
    }
    if (patch.resetHalt) this.global.halted = false;
    this.save();
  }

  async closeAll(epic) {
    const s = this.sym[epic];
    if (!s) throw new Error('Symbole inconnu');
    if (!s.basket.layers.length) return;
    const ids = new Set(s.basket.layers.map((l) => l.dealId));
    const floating = this.positions.filter((p) => ids.has(p.dealId)).reduce((a, p) => a + p.upl, 0);
    await this.closeBasket(s, 'manual', floating);
  }

  async closePosition(dealId) {
    await this.broker.close(dealId);
    this.log(null, 'order', `Position ${dealId} clôturée manuellement`);
  }

  async enableHedging() {
    this.hedgingMode = await this.broker.enableHedging();
    this.log(null, 'info', `Mode couverture : ${this.hedgingMode ? 'activé' : 'toujours désactivé'}`);
    return this.hedgingMode;
  }

  // ---------- état pour l'interface ----------
  snapshot() {
    const now = Date.now();
    const a = this.account || { balance: 0, equity: 0, floating: 0, margin: 0, available: 0, currency: 'USD' };
    const next = this.calendar.nextHigh(now);
    const block = this.calendar.block(now, this.global.newsBefore, this.global.newsAfter);
    const today = this.history.filter((h) => new Date(h.t).toISOString().slice(0, 10) === this.global.dayKey);
    return {
      t: now,
      broker: this.broker.name, env: this.broker.env, status: this.status, error: this.lastError,
      magic: MAGIC, hedging: this.hedgingMode,
      license: { plan: this.global.license.plan, activatedAt: this.global.license.activatedAt, free: FREE },
      account: a,
      todayPnl: this.global.dayStart !== null ? a.equity - this.global.dayStart : 0,
      todayBaskets: today.length,
      global: this.global,
      positions: this.positions,
      history: this.history.slice(-50).reverse(),
      calendar: { events: this.calendar.upcoming(now), next, block, error: this.calendar.error },
      symbols: Object.fromEntries(Object.values(this.sym).map((s) => {
        const ids = new Set(s.basket.layers.map((l) => l.dealId));
        const floating = this.positions.filter((p) => ids.has(p.dealId)).reduce((x, p) => x + p.upl, 0);
        return [s.epic, {
          epic: s.epic, ...SYMBOLS[s.epic], cfg: s.cfg, enabled: s.enabled, quote: s.quote, ind: s.ind,
          basket: { ...s.basket, floating, target: tpTarget(s.cfg, s.basket.layers.length) },
        }];
      })),
    };
  }

  candles(epic) { return this.sym[epic]?.candles.slice(-200) || []; }
}
