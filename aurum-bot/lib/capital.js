// Courtier réel : API REST Capital.com (compte démo ou réel), côté serveur uniquement.
// Identifiants lus dans les variables d'environnement, jamais envoyés au navigateur :
//   CAPITAL_API_KEY, CAPITAL_IDENTIFIER (e-mail), CAPITAL_PASSWORD (mot de passe de la clé API)
//   CAPITAL_ENV = demo | live, CAPITAL_ACCOUNT_ID (facultatif : sous-compte à utiliser)

const HOSTS = {
  demo: 'https://demo-api-capital.backend-capital.com',
  live: 'https://api-capital.backend-capital.com',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function capitalConfigured(env = process.env) {
  return Boolean(env.CAPITAL_API_KEY && env.CAPITAL_IDENTIFIER && env.CAPITAL_PASSWORD);
}

export class CapitalBroker {
  constructor(env = process.env, fetchImpl = globalThis.fetch) {
    this.env = env.CAPITAL_ENV === 'live' ? 'live' : 'demo';
    this.name = 'capital';
    this.base = `${env.CAPITAL_BASE_URL || HOSTS[this.env]}/api/v1`;
    this.key = env.CAPITAL_API_KEY;
    this.identifier = env.CAPITAL_IDENTIFIER;
    this.password = env.CAPITAL_PASSWORD;
    this.accountId = env.CAPITAL_ACCOUNT_ID || '';
    this.fetch = fetchImpl;
    this.tokens = null;
    this.loginAt = 0;
    this.rulesCache = {};
    this.queue = Promise.resolve();
  }

  async login() {
    const r = await this.fetch(`${this.base}/session`, {
      method: 'POST',
      headers: { 'X-CAP-API-KEY': this.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: this.identifier, password: this.password, encryptedPassword: false }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`Connexion Capital.com refusée (${r.status}) : ${await errorText(r)}`);
    const cst = r.headers.get('CST');
    const sec = r.headers.get('X-SECURITY-TOKEN');
    if (!cst || !sec) throw new Error('Capital.com n\'a pas renvoyé les jetons de session.');
    this.tokens = { CST: cst, 'X-SECURITY-TOKEN': sec };
    this.loginAt = Date.now();
    const j = await r.json().catch(() => ({}));
    if (this.accountId && j.currentAccountId && j.currentAccountId !== this.accountId) {
      await this.raw('PUT', '/session', { accountId: this.accountId });
    }
  }

  /** Les requêtes passent l'une après l'autre (limite Capital.com : 10 req/s). */
  request(method, path, body) {
    const run = () => this.raw(method, path, body);
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  async raw(method, path, body, attempt = 0) {
    // Session valable 10 min d'inactivité : on la renouvelle par précaution toutes les 8 min.
    if (!this.tokens || Date.now() - this.loginAt > 8 * 60e3) {
      if (path !== '/session') await this.login();
    }
    const r = await this.fetch(`${this.base}${path}`, {
      method,
      headers: { ...this.tokens, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    if ((r.status === 401 || r.status === 403) && attempt === 0 && path !== '/session') {
      this.tokens = null;
      return this.raw(method, path, body, 1);
    }
    if (r.status === 429 && attempt < 3) {
      await sleep(800 * (attempt + 1));
      return this.raw(method, path, body, attempt + 1);
    }
    if (!r.ok) {
      const e = new Error(`Capital.com ${method} ${path.split('?')[0]} → ${r.status} : ${await errorText(r)}`);
      e.status = r.status;
      throw e;
    }
    this.loginAt = Date.now();
    const txt = await r.text();
    return txt ? JSON.parse(txt) : {};
  }

  async init() {
    if (!this.tokens) await this.login();
    return this.account();
  }

  async quotes(epics) {
    const j = await this.request('GET', `/markets?epics=${epics.map(encodeURIComponent).join(',')}`);
    const out = {};
    for (const m of j.marketDetails || []) {
      const epic = m.instrument?.epic;
      if (!epic) continue;
      const rules = m.dealingRules || {};
      this.rulesCache[epic] = {
        minSize: +(rules.minDealSize?.value ?? 0.01),
        step: +(rules.minSizeIncrement?.value ?? rules.minDealSize?.value ?? 0.01),
        maxSize: +(rules.maxDealSize?.value ?? 1e9),
      };
      out[epic] = {
        bid: +m.snapshot?.bid,
        ask: +m.snapshot?.offer,
        status: m.snapshot?.marketStatus || '',
        time: Date.now(),
      };
    }
    return out;
  }

  rules(epic) {
    return this.rulesCache[epic] || { minSize: 0.01, step: 0.01 };
  }

  dailyCandles(epic, max = 80) { return this.candles(epic, max, 'DAY'); }

  async candles(epic, max = 300, resolution = 'MINUTE') {
    const j = await this.request('GET', `/prices/${encodeURIComponent(epic)}?resolution=${resolution}&max=${max}`);
    const mid = (p) => (p?.bid !== undefined && p?.ask !== undefined ? (+p.bid + +p.ask) / 2 : +(p?.bid ?? p?.ask));
    return (j.prices || []).map((p) => ({
      t: Date.parse(`${(p.snapshotTimeUTC || p.snapshotTime).replace(/Z$/, '')}Z`),
      o: mid(p.openPrice), h: mid(p.highPrice), l: mid(p.lowPrice), c: mid(p.closePrice),
    })).filter((c) => Number.isFinite(c.t) && Number.isFinite(c.c));
  }

  async account() {
    const j = await this.request('GET', '/accounts');
    const list = j.accounts || [];
    const a = list.find((x) => x.accountId === this.accountId) || list.find((x) => x.preferred) || list[0];
    if (!a) throw new Error('Aucun compte Capital.com trouvé.');
    const balance = +(a.balance?.balance ?? 0);
    const pnl = +(a.balance?.profitLoss ?? 0);
    const available = +(a.balance?.available ?? 0);
    const equity = balance + pnl;
    return {
      id: a.accountId, name: a.accountName, currency: a.currency || 'USD',
      balance, equity, floating: pnl, available, margin: Math.max(0, equity - available),
    };
  }

  async positions() {
    const j = await this.request('GET', '/positions');
    return (j.positions || []).map(({ position: p = {}, market: m = {} }) => ({
      dealId: p.dealId,
      epic: m.epic,
      dir: p.direction === 'BUY' ? 1 : -1,
      size: +p.size,
      level: +p.level,
      upl: +(p.upl ?? 0),
      time: Date.parse(p.createdDateUTC ? `${p.createdDateUTC.replace(/Z$/, '')}Z` : p.createdDate || '') || 0,
      bid: +m.bid, ask: +m.offer,
      stop: p.stopLevel != null ? +p.stopLevel : null,
      tp: p.profitLevel != null ? +p.profitLevel : null,
    }));
  }

  async confirm(ref, tries = 6) {
    for (let k = 0; k < tries; k++) {
      try {
        const c = await this.request('GET', `/confirms/${encodeURIComponent(ref)}`);
        if (c.dealStatus) return c;
      } catch (e) {
        if (k === tries - 1) throw e;
      }
      await sleep(250 * (k + 1));
    }
    throw new Error(`Confirmation introuvable pour ${ref}`);
  }

  async open(epic, dir, size, stopLevel, profitLevel) {
    const body = { epic, direction: dir > 0 ? 'BUY' : 'SELL', size, guaranteedStop: false };
    if (Number.isFinite(stopLevel)) body.stopLevel = stopLevel;
    if (Number.isFinite(profitLevel)) body.profitLevel = profitLevel;
    const j = await this.request('POST', '/positions', body);
    const c = await this.confirm(j.dealReference);
    if (c.dealStatus !== 'ACCEPTED') throw new Error(`Ordre refusé : ${c.reason || c.dealStatus}`);
    const deal = (c.affectedDeals || []).find((d) => /OPEN/i.test(d.status || '')) || c.affectedDeals?.[0] || {};
    return { dealId: deal.dealId || c.dealId, level: +c.level, size: +c.size || size, time: Date.now() };
  }

  /** Déplace le stop (et l'objectif) d'une position ouverte. */
  async updatePosition(dealId, stopLevel, profitLevel) {
    const body = { guaranteedStop: false };
    if (Number.isFinite(stopLevel)) body.stopLevel = stopLevel;
    if (Number.isFinite(profitLevel)) body.profitLevel = profitLevel;
    const j = await this.request('PUT', `/positions/${encodeURIComponent(dealId)}`, body);
    if (j.dealReference) {
      const c = await this.confirm(j.dealReference);
      if (c.dealStatus !== 'ACCEPTED') throw new Error(`Modification refusée : ${c.reason || c.dealStatus}`);
    }
  }

  /**
   * Clôture groupée la plus rapide possible : toutes les demandes partent en parallèle, espacées de
   * 105 ms (limite Capital.com : 10 ordres par seconde), sans attendre la confirmation de chacune.
   * L'appelant relit ensuite les positions pour savoir lesquelles sont vraiment fermées.
   */
  async closeMany(ids, gap = 105) {
    if (!this.tokens || Date.now() - this.loginAt > 8 * 60e3) await this.login();
    return Promise.all(ids.map(async (id, i) => {
      await sleep(i * gap);
      try { await this.raw('DELETE', `/positions/${encodeURIComponent(id)}`); return { id, ok: true }; } catch (e) { return { id, ok: false, error: e.message }; }
    }));
  }

  async close(dealId) {
    const j = await this.request('DELETE', `/positions/${encodeURIComponent(dealId)}`);
    if (j.dealReference) {
      const c = await this.confirm(j.dealReference);
      if (c.dealStatus !== 'ACCEPTED') throw new Error(`Clôture refusée : ${c.reason || c.dealStatus}`);
      return { profit: c.profit !== undefined ? +c.profit : null };
    }
    return { profit: null };
  }

  // ----- ordres STOP (couvertures posées chez le courtier) -----
  async workingOrders() {
    const j = await this.request('GET', '/workingorders');
    return (j.workingOrders || []).map(({ workingOrderData: w = {}, marketData: m = {} }) => ({
      orderId: w.dealId,
      epic: w.epic || m.epic,
      dir: w.direction === 'BUY' ? 1 : -1,
      size: +(w.orderSize ?? w.size),
      level: +(w.orderLevel ?? w.level),
      type: w.orderType || '',
    }));
  }

  async placeStop(epic, dir, size, level) {
    const j = await this.request('POST', '/workingorders', { epic, direction: dir > 0 ? 'BUY' : 'SELL', size, level, type: 'STOP', guaranteedStop: false });
    const c = await this.confirm(j.dealReference);
    if (c.dealStatus !== 'ACCEPTED') throw new Error(`Ordre STOP refusé : ${c.reason || c.dealStatus}`);
    return { orderId: c.dealId || c.affectedDeals?.[0]?.dealId };
  }

  async updateStop(orderId, level) {
    const j = await this.request('PUT', `/workingorders/${encodeURIComponent(orderId)}`, { level });
    if (j.dealReference) {
      const c = await this.confirm(j.dealReference);
      if (c.dealStatus !== 'ACCEPTED') throw new Error(`Modification refusée : ${c.reason || c.dealStatus}`);
    }
  }

  async cancelStop(orderId) {
    await this.request('DELETE', `/workingorders/${encodeURIComponent(orderId)}`);
  }

  // ----- session conservée entre deux exécutions serverless -----
  toJSON() { return { tokens: this.tokens, loginAt: this.loginAt, rules: this.rulesCache }; }
  restore(s) {
    if (!s) return;
    if (s.tokens && Date.now() - (s.loginAt || 0) < 8 * 60e3) { this.tokens = s.tokens; this.loginAt = s.loginAt; }
    if (s.rules) this.rulesCache = s.rules;
  }

  async hedging() {
    const j = await this.request('GET', '/accounts/preferences');
    return !!j.hedgingMode;
  }

  async enableHedging() {
    await this.request('PUT', '/accounts/preferences', { hedgingMode: true });
    return this.hedging();
  }
}

async function errorText(r) {
  const t = await r.text().catch(() => '');
  try {
    const j = JSON.parse(t);
    return j.errorCode || j.message || t.slice(0, 200);
  } catch {
    return t.slice(0, 200) || 'sans détail';
  }
}
