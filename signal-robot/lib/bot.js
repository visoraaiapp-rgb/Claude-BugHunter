// Robot : surveille une liste de marchés, émet les signaux à la clôture de
// chaque bougie, les publie (écran, Telegram) et, selon le mode, les trade
// en simulation (« paper ») ou réellement sur Capital.com.

import { prepare, signalAt, formatSignal, guessDecimals, STRATEGIES } from './signals.js';
import { positionSize, preTradeChecks, DEFAULT_RISK } from './risk.js';
import { reviewSignal, aiConfigured } from './ai.js';
import { sendTelegram, telegramConfigured } from './telegram.js';
import { capitalEnv } from './capital.js';

export const RESOLUTIONS = {
  MINUTE: 60, MINUTE_5: 300, MINUTE_15: 900, MINUTE_30: 1800, HOUR: 3600, HOUR_4: 14400, DAY: 86400,
};
export const TF_LABEL = { MINUTE: 'M1', MINUTE_5: 'M5', MINUTE_15: 'M15', MINUTE_30: 'M30', HOUR: 'H1', HOUR_4: 'H4', DAY: 'D1' };

export const DEFAULT_SETTINGS = {
  running: false,
  mode: 'signals', // 'signals' : alertes seules ; 'paper' : trades simulés ; 'auto' : ordres réels
  liveConfirmed: false, // obligatoire pour 'auto' quand CAPITAL_ENV=live
  watchlist: [
    { epic: 'GOLD', name: 'Or (XAU/USD)' },
    { epic: 'EURUSD', name: 'EUR/USD' },
    { epic: 'US100', name: 'Nasdaq 100' },
    { epic: 'BTCUSD', name: 'Bitcoin' },
  ],
  tf: 'MINUTE_15',
  strategy: 'scalper',
  params: {},
  target: 2, // TP envoyé à Capital.com : 1, 2 ou 3
  breakeven: true, // stop remonté au prix d'entrée quand TP1 est atteint
  aiReview: false, // commentaire IA sur chaque signal
  aiFilter: false, // n'exécute que les signaux validés par l'IA
  aiMinConfidence: 60,
  telegram: true,
  paperBalance: 10000,
  risk: DEFAULT_RISK,
};

export const DEFAULT_STATE = {
  settings: DEFAULT_SETTINGS,
  signals: [],
  managed: [],
  lastBar: {},
  lastTradeAt: {},
  day: { date: '', startEquity: 0 },
  log: [],
};

const MAX_SIGNALS = 300, MAX_LOG = 300;

export class Bot {
  /**
   * @param store      JsonStore (data = DEFAULT_STATE)
   * @param getClient  () => CapitalClient (connecté à la demande)
   */
  constructor({ store, getClient, env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now() }) {
    this.store = store;
    this.getClient = getClient;
    this.env = env;
    this.fetch = fetchImpl;
    this.now = now;
    this.busy = false;
    this.listeners = new Set();
    this.lastError = null;
  }

  get s() { return this.store.data.settings; }
  get d() { return this.store.data; }

  log(msg, level = 'info') {
    const e = { time: this.now(), level, msg };
    this.d.log.unshift(e);
    this.d.log.length = Math.min(this.d.log.length, MAX_LOG);
    (level === 'error' ? console.error : console.log)(`[robot] ${msg}`);
    this.emit('log', e);
  }

  emit(type, payload) {
    for (const fn of this.listeners) { try { fn(type, payload); } catch { /* client fermé */ } }
  }

  isLive() { return capitalEnv(this.env) === 'live'; }

  /** Une passe complète. Ne se chevauche jamais avec la précédente. */
  async tick() {
    if (this.busy || !this.s.running) return;
    this.busy = true;
    try {
      const client = this.getClient();
      await this.rollDay(client);
      await this.manage(client);
      for (const w of this.s.watchlist) {
        try {
          await this.scanEpic(client, w);
        } catch (e) {
          this.log(`${w.epic} : ${e.message}`, 'error');
        }
      }
      this.lastError = null;
    } catch (e) {
      this.lastError = e.message;
      this.log(e.message, 'error');
    } finally {
      this.busy = false;
      this.store.save();
    }
  }

  async equity(client) {
    if (this.s.mode !== 'auto') {
      const realised = this.d.managed.filter((m) => m.paper && m.status === 'closed').reduce((s, m) => s + (m.pnl || 0), 0);
      return this.s.paperBalance + realised;
    }
    const accs = await client.accounts();
    const acc = accs.find((a) => a.preferred) || accs[0];
    return acc ? acc.balance + acc.pnl : 0;
  }

  async rollDay(client) {
    const today = new Date(this.now()).toISOString().slice(0, 10);
    if (this.d.day.date !== today) {
      this.d.day = { date: today, startEquity: await this.equity(client) };
      this.log(`Nouvelle journée : capital de départ ${this.d.day.startEquity.toFixed(2)}`);
    }
  }

  async dayPnlPct(client) {
    const start = this.d.day.startEquity;
    if (!start) return 0;
    return ((await this.equity(client)) - start) / start * 100;
  }

  /** Cherche un signal sur la dernière bougie clôturée d'un marché. */
  async scanEpic(client, w, { force = false } = {}) {
    const tfSec = RESOLUTIONS[this.s.tf];
    const candles = await client.prices(w.epic, this.s.tf, 400);
    if (candles.length < 50) throw new Error('pas assez de bougies');
    const nowSec = this.now() / 1000;
    const last = candles.length - 1;
    const idx = candles[last].time + tfSec <= nowSec ? last : last - 1;
    const barTime = candles[idx].time;
    const seen = this.d.lastBar[w.epic];
    if (!force && seen === barTime) return null;
    this.d.lastBar[w.epic] = barTime;
    // au démarrage, on n'agit pas sur une bougie déjà clôturée depuis longtemps
    if (!force && seen === undefined) return null;
    const ctx = prepare(candles, this.s.params);
    const sig = signalAt(ctx, idx, this.s.strategy);
    if (!sig) return null;
    return this.onSignal(client, w, sig, candles.slice(0, idx + 1));
  }

  async onSignal(client, w, sig, candles) {
    const decimals = guessDecimals(sig.entry);
    const rec = {
      id: `${w.epic}-${sig.time}-${this.s.strategy}`,
      epic: w.epic, name: w.name || w.epic, tf: TF_LABEL[this.s.tf], strategy: this.s.strategy,
      createdAt: this.now(), decimals, ...sig, status: 'nouveau',
    };
    if (this.d.signals.some((x) => x.id === rec.id)) return null;
    if ((this.s.aiReview || this.s.aiFilter) && aiConfigured(this.env)) {
      try {
        rec.ai = await reviewSignal(sig, candles, { epic: w.epic, name: rec.name, tf: rec.tf }, this.env, this.fetch);
      } catch (e) {
        this.log(`IA indisponible : ${e.message}`, 'error');
      }
    }
    this.d.signals.unshift(rec);
    this.d.signals.length = Math.min(this.d.signals.length, MAX_SIGNALS);
    this.log(`Signal ${rec.side} ${rec.name} ${rec.tf} à ${rec.entry.toFixed(decimals)} (score ${rec.score}/${rec.maxScore})`);
    this.emit('signal', rec);
    if (this.s.telegram && telegramConfigured(this.env)) {
      sendTelegram(formatSignal(rec, { ...rec, tf: rec.tf }), this.env, this.fetch).catch((e) => this.log(`Telegram : ${e.message}`, 'error'));
    }
    if (this.s.mode === 'paper' || this.s.mode === 'auto') {
      if (this.s.aiFilter && aiConfigured(this.env)) {
        if (!rec.ai || rec.ai.verdict !== 'VALIDER' || rec.ai.confidence < this.s.aiMinConfidence) {
          rec.status = 'rejeté par l\'IA';
          this.log(`${rec.name} : signal non exécuté (filtre IA)`);
          return rec;
        }
      }
      try {
        await this.execute(client, rec, { paper: this.s.mode === 'paper' });
      } catch (e) {
        rec.status = 'refusé';
        rec.refus = [e.message];
        this.log(`${rec.name} : ${e.message}`, 'error');
      }
    }
    return rec;
  }

  /**
   * Exécute un signal (robot ou bouton « Exécuter »). Toutes les règles de
   * risque s'appliquent, même en manuel.
   */
  async execute(client, rec, { paper = false, manual = false } = {}) {
    if (!paper && this.isLive() && !manual && !this.s.liveConfirmed) {
      throw new Error('Compte réel : le trading automatique n\'a pas été confirmé dans l\'onglet Robot.');
    }
    const m = await client.market(rec.epic);
    if (m.status && m.status !== 'TRADEABLE') throw new Error(`Marché fermé (${m.status})`);
    const spread = m.offer - m.bid;
    const refus = preTradeChecks({
      sig: rec, epic: rec.epic, spread, managed: this.d.managed,
      journalToday: this.d.managed.filter((x) => new Date(x.openedAt).toISOString().slice(0, 10) === this.d.day.date).length,
      dayPnlPct: await this.dayPnlPct(client), now: this.now(), lastTradeAt: this.d.lastTradeAt,
    }, this.s.risk);
    if (refus.length) { rec.status = 'refusé'; rec.refus = refus; this.log(`${rec.name} : ${refus.join(' ; ')}`); return null; }

    const dir = rec.dir;
    const price = dir > 0 ? m.offer : m.bid;
    const exitSide = dir > 0 ? m.bid : m.offer;
    const tp = rec[`tp${this.s.target}`];
    const dec = Number.isInteger(m.decimals) ? m.decimals : rec.decimals;
    const round = (v) => +(+v).toFixed(dec);
    // le prix a pu bouger depuis la clôture : on garde les niveaux du signal
    // s'ils restent valides, sinon on renonce (pas de poursuite du prix)
    if ((exitSide - rec.sl) * dir <= 0) throw new Error('Le prix a déjà atteint le stop du signal');
    if ((tp - price) * dir <= 0) throw new Error('Le prix a déjà atteint l\'objectif du signal');
    if (m.minStopDistance && Math.abs(price - rec.sl) < m.minStopDistance && m.minStopUnit !== 'PERCENTAGE') {
      throw new Error(`Stop trop proche (distance minimale ${m.minStopDistance})`);
    }
    const balance = await this.equity(client);
    const sz = positionSize({ balance, entry: price, sl: rec.sl, minSize: m.minSize, maxSize: m.maxSize }, this.s.risk);
    if (!sz.size) throw new Error(sz.reason);

    const trade = {
      id: `${rec.id}-${this.now()}`, signalId: rec.id, epic: rec.epic, name: rec.name, side: rec.side, dir,
      entry: price, sl: round(rec.sl), tp1: round(rec.tp1), tp: round(tp), target: this.s.target,
      size: sz.size, estLoss: sz.estLoss, status: 'open', beDone: false, paper, manual,
      openedAt: this.now(), env: paper ? 'simulation' : capitalEnv(this.env),
    };
    if (!paper) {
      const res = await client.open({ epic: rec.epic, dir, size: sz.size, stopLevel: trade.sl, profitLevel: trade.tp });
      trade.dealId = res.dealId;
      trade.entry = res.level || price;
      trade.size = res.size || sz.size;
    }
    this.d.managed.unshift(trade);
    this.d.lastTradeAt[rec.epic] = this.now();
    rec.status = paper ? 'simulé' : 'exécuté';
    this.log(`${paper ? '[SIMULATION] ' : `[${trade.env.toUpperCase()}] `}${trade.side} ${trade.size} ${trade.name} à ${trade.entry} — SL ${trade.sl} / TP ${trade.tp} (perte max. estimée ${sz.estLoss.toFixed(2)})`);
    this.emit('trade', trade);
    if (this.s.telegram && telegramConfigured(this.env)) {
      sendTelegram(`✅ ${paper ? 'Simulation' : 'Ordre exécuté'} : ${trade.side} ${trade.size} ${trade.name} à ${trade.entry}\nSL ${trade.sl} · TP ${trade.tp}`, this.env, this.fetch).catch(() => {});
    }
    this.store.save();
    return trade;
  }

  /** Suivi des positions du robot : break-even, clôtures. */
  async manage(client) {
    const open = this.d.managed.filter((t) => t.status === 'open');
    if (!open.length) return;
    const real = open.filter((t) => !t.paper);
    let positions = [];
    if (real.length) positions = await client.positions();
    const quotes = {};
    const quote = async (epic) => (quotes[epic] ||= await client.market(epic));
    for (const t of open) {
      if (!t.paper) {
        const p = positions.find((x) => x.dealId === t.dealId);
        if (!p) {
          const q = await quote(t.epic).catch(() => null);
          const exit = q ? (t.dir > 0 ? q.bid : q.offer) : NaN;
          this.closeRecord(t, exit, 'Fermée sur Capital.com (SL, TP ou manuel)');
          continue;
        }
        const px = t.dir > 0 ? p.bid : p.offer;
        if (this.s.breakeven && !t.beDone && t.target > 1 && (px - t.tp1) * t.dir >= 0) {
          await client.updateStops(t.dealId, { stopLevel: t.entry, profitLevel: t.tp });
          t.beDone = true;
          this.log(`${t.name} : TP1 atteint, stop remonté au prix d'entrée`);
        }
        continue;
      }
      const q = await quote(t.epic);
      const px = t.dir > 0 ? q.bid : q.offer;
      const stop = t.beDone ? t.entry : t.sl;
      if ((px - stop) * t.dir <= 0) this.closeRecord(t, px, t.beDone ? 'Break-even' : 'SL');
      else if ((px - t.tp) * t.dir >= 0) this.closeRecord(t, px, `TP${t.target}`);
      else if (this.s.breakeven && !t.beDone && t.target > 1 && (px - t.tp1) * t.dir >= 0) {
        t.beDone = true;
        this.log(`[SIMULATION] ${t.name} : TP1 atteint, stop au prix d'entrée`);
      }
    }
  }

  closeRecord(t, exit, why) {
    t.status = 'closed';
    t.closedAt = this.now();
    t.exit = exit;
    t.why = why;
    if (Number.isFinite(exit)) {
      t.pnl = (exit - t.entry) * t.dir * t.size;
      const risk = Math.abs(t.entry - t.sl);
      t.r = risk > 0 ? ((exit - t.entry) * t.dir) / risk : 0;
    }
    this.log(`${t.paper ? '[SIMULATION] ' : ''}${t.name} clôturée : ${why}${Number.isFinite(t.pnl) ? `, résultat ≈ ${t.pnl.toFixed(2)}` : ''}`);
    this.emit('trade', t);
  }

  /** Bouton d'urgence : arrête le robot et ferme ses positions (ou toutes). */
  async panic(client, { all = false } = {}) {
    this.s.running = false;
    const done = [], errors = [];
    if (all) {
      for (const p of await client.positions()) {
        try { await client.close(p.dealId); done.push(p.dealId); } catch (e) { errors.push(`${p.epic} : ${e.message}`); }
      }
    }
    for (const t of this.d.managed.filter((x) => x.status === 'open')) {
      if (t.paper) { this.closeRecord(t, NaN, 'Arrêt d\'urgence'); continue; }
      if (!all) {
        try { await client.close(t.dealId); done.push(t.dealId); } catch (e) { errors.push(`${t.epic} : ${e.message}`); }
      }
      this.closeRecord(t, NaN, 'Arrêt d\'urgence');
    }
    this.log(`ARRÊT D'URGENCE : robot arrêté, ${done.length} position(s) fermée(s)${errors.length ? `, ${errors.length} erreur(s)` : ''}`, errors.length ? 'error' : 'info');
    this.store.save();
    return { closed: done, errors };
  }

  /** Met à jour les réglages en validant chaque valeur. */
  updateSettings(patch) {
    const s = this.s;
    const num = (v, lo, hi, def) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : def);
    if ('mode' in patch && ['signals', 'paper', 'auto'].includes(patch.mode)) s.mode = patch.mode;
    if ('running' in patch) s.running = Boolean(patch.running);
    if ('tf' in patch && RESOLUTIONS[patch.tf]) s.tf = patch.tf;
    if ('strategy' in patch && STRATEGIES[patch.strategy]) s.strategy = patch.strategy;
    if ('target' in patch) s.target = num(patch.target, 1, 3, 2) | 0;
    for (const k of ['breakeven', 'aiReview', 'aiFilter', 'telegram']) if (k in patch) s[k] = Boolean(patch[k]);
    if ('aiMinConfidence' in patch) s.aiMinConfidence = num(patch.aiMinConfidence, 0, 100, 60);
    if ('paperBalance' in patch) s.paperBalance = num(patch.paperBalance, 100, 1e9, 10000);
    if (Array.isArray(patch.watchlist)) {
      s.watchlist = patch.watchlist
        .filter((w) => w && /^[A-Za-z0-9._-]{1,40}$/.test(w.epic))
        .slice(0, 30)
        .map((w) => ({ epic: w.epic, name: String(w.name || w.epic).slice(0, 60) }));
    }
    if (patch.params && typeof patch.params === 'object') {
      const p = {};
      for (const [k, v] of Object.entries(patch.params)) if (Number.isFinite(+v) && +v > 0 && +v < 1000) p[k] = +v;
      s.params = p;
    }
    if (patch.risk && typeof patch.risk === 'object') {
      const r = { ...DEFAULT_RISK, ...s.risk };
      const R = patch.risk;
      if (R.sizing === 'risk' || R.sizing === 'fixed') r.sizing = R.sizing;
      if ('riskPct' in R) r.riskPct = num(R.riskPct, 0.01, 5, r.riskPct); // jamais plus de 5 % par trade
      if ('fixedSize' in R) r.fixedSize = num(R.fixedSize, 0, 1e6, r.fixedSize);
      if ('maxNotional' in R) r.maxNotional = num(R.maxNotional, 0, 1e7, r.maxNotional);
      if ('maxPositions' in R) r.maxPositions = num(R.maxPositions, 1, 20, r.maxPositions) | 0;
      if ('maxPerEpic' in R) r.maxPerEpic = num(R.maxPerEpic, 1, 5, r.maxPerEpic) | 0;
      if ('maxDailyLossPct' in R) r.maxDailyLossPct = num(R.maxDailyLossPct, 0.1, 20, r.maxDailyLossPct);
      if ('maxTradesPerDay' in R) r.maxTradesPerDay = num(R.maxTradesPerDay, 1, 100, r.maxTradesPerDay) | 0;
      if ('maxSpreadAtr' in R) r.maxSpreadAtr = num(R.maxSpreadAtr, 0.01, 5, r.maxSpreadAtr);
      if ('cooldownMin' in R) r.cooldownMin = num(R.cooldownMin, 0, 1440, r.cooldownMin);
      s.risk = r;
    }
    // Compte réel : le mode automatique exige une confirmation écrite, perdue dès qu'on quitte ce mode
    if (s.mode !== 'auto') s.liveConfirmed = false;
    if (patch.liveConfirm === 'JE CONFIRME' && s.mode === 'auto') s.liveConfirmed = true;
    if (s.mode === 'auto' && this.isLive() && !s.liveConfirmed) s.running = false;
    this.store.save();
    return s;
  }
}
