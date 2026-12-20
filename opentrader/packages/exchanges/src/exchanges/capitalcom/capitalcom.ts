/**
 * Connecteur Capital.com pour OpenTrader.
 *
 * CCXT ne gère pas Capital.com : cette classe reproduit le sous-ensemble de
 * l'interface `ccxt.Exchange` qu'utilise OpenTrader (marchés, bougies, ticker,
 * ordres, solde), en s'appuyant sur l'API REST officielle :
 * https://open-api.capital.com/
 *
 * Correspondance des identifiants saisis dans OpenTrader :
 *   - Clé API     → clé API générée dans Capital.com (Paramètres > Intégrations API)
 *   - Clé secrète → identifiant de connexion Capital.com (adresse e-mail)
 *   - Mot de passe → mot de passe personnalisé défini pour la clé API
 *
 * Capital.com propose des CFD : les ordres ouvrent/ferment des positions avec
 * effet de levier. Le compte doit être en mode « netting » (hedging désactivé)
 * pour qu'un ordre de vente ferme une position acheteuse au lieu d'en ouvrir
 * une nouvelle en sens inverse.
 */
import {
  AuthenticationError,
  BadRequest,
  ExchangeClosedByUser,
  ExchangeError,
  ExchangeNotAvailable,
  InsufficientFunds,
  InvalidOrder,
  NetworkError,
  NotSupported,
  OrderNotFound,
  RateLimitExceeded,
  RequestTimeout,
} from "ccxt";
import type { MarketInterface, OHLCV, Order, OrderBook, Ticker, Trade } from "ccxt";

/** Marché au format CCXT, avec un identifiant (epic) toujours défini. */
export type CapitalMarket = MarketInterface & { id: string };

export const CAPITALCOM_LIVE_URL = "https://api-capital.backend-capital.com";
export const CAPITALCOM_DEMO_URL = "https://demo-api-capital.backend-capital.com";

/** Catégories d'instruments chargées comme marchés. */
const INSTRUMENT_TYPES = ["CRYPTOCURRENCIES", "CURRENCIES", "COMMODITIES", "INDICES"];

const KNOWN_QUOTES = ["USDT", "USDC", "USD", "EUR", "GBP", "JPY", "CHF", "AUD", "CAD", "NZD", "BTC", "ETH"];

const TIMEFRAMES: Record<string, { resolution: string; ms: number }> = {
  "1m": { resolution: "MINUTE", ms: 60_000 },
  "5m": { resolution: "MINUTE_5", ms: 5 * 60_000 },
  "15m": { resolution: "MINUTE_15", ms: 15 * 60_000 },
  "30m": { resolution: "MINUTE_30", ms: 30 * 60_000 },
  "1h": { resolution: "HOUR", ms: 60 * 60_000 },
  "4h": { resolution: "HOUR_4", ms: 4 * 60 * 60_000 },
  "1d": { resolution: "DAY", ms: 24 * 60 * 60_000 },
  "1w": { resolution: "WEEK", ms: 7 * 24 * 60 * 60_000 },
};

/** Intervalle minimal entre deux requêtes (limite Capital.com : 10 req/s par endpoint). */
const MIN_REQUEST_INTERVAL = 120;
/** Intervalle d'interrogation pour les méthodes watch* (pas de WebSocket ici). */
const WATCH_INTERVAL = 5_000;
/**
 * Distance du stop-loss garanti ajouté quand le compte l'exige
 * (error.vallidation.guaranteed-stop-loss.required) : 15 % du prix, ou la
 * distance minimale imposée par l'instrument si elle est plus grande.
 */
const GUARANTEED_STOP_PERCENT = 15;

export type CapitalcomCredentials = {
  apiKey?: string;
  secret?: string;
  password?: string;
};

export type ResolvedCredentials = {
  apiKey: string;
  identifier: string;
  password: string;
  /** Si défini, force l'environnement (démo ou réel) de ces identifiants. */
  demo?: boolean;
};

/**
 * Permet de retrouver des identifiants lorsque l'instance est « publique »
 * (sans compte) : l'API Capital.com exige une session même pour les prix.
 */
export type CredentialsResolver = (demo: boolean) => Promise<ResolvedCredentials | null>;

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

type TrackedOrder = {
  id: string;
  epic: string;
  symbol: string;
  side: "buy" | "sell";
  type: "market" | "limit" | "stop";
  amount: number;
  price?: number;
  average?: number;
  timestamp: number;
  status: "open" | "closed" | "canceled";
  lastTradeTimestamp?: number;
  info?: unknown;
};

type CapitalMarketSummary = {
  epic: string;
  symbol?: string;
  instrumentType: string;
  instrumentName?: string;
  tickSize?: number;
  pipPosition?: number;
  bid?: number;
  offer?: number;
};

type CapitalMarketDetails = {
  instrument: { epic: string; name?: string; type?: string; currency?: string; lotSize?: number };
  dealingRules?: {
    minDealSize?: { value?: number };
    maxDealSize?: { value?: number };
    minSizeIncrement?: { value?: number };
    minStepDistance?: { value?: number };
    minGuaranteedStopDistance?: { unit?: string; value?: number };
    maxStopOrProfitDistance?: { unit?: string; value?: number };
  };
  snapshot?: {
    marketStatus?: string;
    bid?: number;
    offer?: number;
    high?: number;
    low?: number;
    netChange?: number;
    percentageChange?: number;
    decimalPlacesFactor?: number;
    updateTime?: string;
  };
};

type WorkingOrderData = {
  dealId: string;
  direction: "BUY" | "SELL";
  epic: string;
  orderSize: number;
  orderLevel: number;
  orderType: "LIMIT" | "STOP";
  createdDateUTC?: string;
};

type Confirm = {
  date?: string;
  status?: string;
  dealStatus?: string;
  reason?: string;
  epic?: string;
  dealReference?: string;
  dealId?: string;
  affectedDeals?: Array<{ dealId: string; status?: string }>;
  level?: number;
  size?: number;
  direction?: string;
};

class CapitalApiError extends Error {
  constructor(
    public status: number,
    public errorCode: string,
  ) {
    super(`Capital.com ${status}: ${errorCode}`);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Date au format attendu par Capital.com : YYYY-MM-DDTHH:MM:SS (UTC). */
export function toCapitalDate(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 19);
}

/** Convertit une date UTC Capital.com (sans fuseau) en timestamp. */
export function parseCapitalDate(value?: string): number | undefined {
  if (!value) return undefined;
  const iso = /[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value}Z`;
  const time = Date.parse(iso);
  return Number.isNaN(time) ? undefined : time;
}

/** Nombre de décimales d'un pas (0.001 → 3). */
/** Arrondit au pas de cotation (prix) ou de taille (quantité) de l'instrument. */
export function roundToStep(value: number, step?: number): number {
  if (!step || !Number.isFinite(step) || step <= 0) return value;
  const decimals = decimalsOf(step);
  return Number((Math.round(value / step + 1e-9) * step).toFixed(decimals));
}

function decimalsOf(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 0;
  const text = step.toString();
  if (text.includes("e-")) return Number(text.split("e-")[1]);
  const [, fraction = ""] = text.split(".");
  return fraction.length;
}

/**
 * Construit un symbole OpenTrader (BASE/QUOTE) à partir d'un epic Capital.com.
 * Les symboles OpenTrader n'acceptent que [A-Z0-9].
 */
export function epicToSymbol(epic: string, currency?: string): { base: string; quote: string; symbol: string } {
  const clean = epic.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const quoteCurrency = (currency || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

  if (quoteCurrency && clean.length > quoteCurrency.length && clean.endsWith(quoteCurrency)) {
    const base = clean.slice(0, -quoteCurrency.length);
    return { base, quote: quoteCurrency, symbol: `${base}/${quoteCurrency}` };
  }

  if (!quoteCurrency) {
    const known = KNOWN_QUOTES.find((q) => clean.length > q.length && clean.endsWith(q));
    if (known) {
      const base = clean.slice(0, -known.length);
      return { base, quote: known, symbol: `${base}/${known}` };
    }
  }

  const quote = quoteCurrency || "USD";
  return { base: clean, quote, symbol: `${clean}/${quote}` };
}

export class capitalcom {
  id = "capitalcom";
  name = "Capital.com";

  apiKey?: string;
  secret?: string;
  password?: string;

  /** Compatibilité avec CCXTExchange (non utilisés ici). */
  verbose = false;
  fetchImplementation?: FetchLike;
  FetchError: unknown = TypeError;
  AbortError: unknown = undefined;

  has: Record<string, boolean | "emulated"> = {
    spot: true,
    fetchBalance: true,
    fetchMarkets: true,
    fetchOHLCV: true,
    fetchTicker: true,
    fetchTickers: false,
    fetchOrderBook: "emulated",
    fetchTrades: "emulated",
    fetchOrder: true,
    fetchOpenOrders: true,
    fetchClosedOrders: true,
    createOrder: true,
    createMarketOrder: true,
    createLimitOrder: true,
    createStopOrder: true,
    cancelOrder: true,
    watchOrders: false,
    watchTicker: false,
    watchTickers: "emulated",
    watchOHLCV: "emulated",
    watchTrades: false,
    watchOrderBook: false,
  };

  features = {
    spot: {
      createOrder: { marketBuyRequiresPrice: false },
    },
  };

  timeframes = Object.fromEntries(Object.keys(TIMEFRAMES).map((tf) => [tf, TIMEFRAMES[tf].resolution]));

  markets: Record<string, CapitalMarket> = {};
  marketsById: Record<string, CapitalMarket> = {};
  symbols: string[] = [];

  private demo = false;
  /**
   * Incrémenté à chaque close() : comme CCXT, close() n'interrompt que les
   * boucles watch* en cours ; l'instance reste utilisable pour les requêtes REST.
   */
  private closeGeneration = 0;
  private credentialsResolver?: CredentialsResolver;
  private resolvedCredentials?: ResolvedCredentials;

  private cst?: string;
  private securityToken?: string;
  private loginPromise?: Promise<void>;
  private lastLoginFailure?: { at: number; error: Error };

  private lastRequestAt = 0;
  private requestQueue: Promise<unknown> = Promise.resolve();

  private marketsPromise?: Promise<Record<string, CapitalMarket>>;
  private hedgingChecked = false;
  /** Le compte exige un stop-loss garanti sur chaque ordre. */
  private requiresGuaranteedStop = false;

  private orders: Record<string, TrackedOrder> = {};

  /** Fonction HTTP (remplaçable dans les tests). */
  httpFetch: FetchLike;

  constructor(
    config: CapitalcomCredentials & { credentialsResolver?: CredentialsResolver; fetch?: FetchLike } = {},
  ) {
    this.apiKey = config.apiKey;
    this.secret = config.secret;
    this.password = config.password;
    this.credentialsResolver = config.credentialsResolver;
    this.httpFetch = config.fetch ?? ((url, init) => fetch(url, init));
  }

  // ---------------------------------------------------------------------------
  // Configuration
  // ---------------------------------------------------------------------------

  setSandboxMode(enabled: boolean) {
    this.demo = !!enabled;
    this.resetSession();
  }

  get baseUrl() {
    const demo = this.resolvedCredentials?.demo ?? this.demo;
    return demo ? CAPITALCOM_DEMO_URL : CAPITALCOM_LIVE_URL;
  }

  async close() {
    this.closeGeneration++;
  }

  private resetSession() {
    this.cst = undefined;
    this.securityToken = undefined;
    this.loginPromise = undefined;
  }

  // ---------------------------------------------------------------------------
  // Session et requêtes HTTP
  // ---------------------------------------------------------------------------

  private async getCredentials(): Promise<ResolvedCredentials> {
    if (this.resolvedCredentials) return this.resolvedCredentials;

    if (this.apiKey && this.secret && this.password) {
      this.resolvedCredentials = { apiKey: this.apiKey, identifier: this.secret, password: this.password };
      return this.resolvedCredentials;
    }

    const resolved = this.credentialsResolver ? await this.credentialsResolver(this.demo) : null;
    if (!resolved) {
      throw new AuthenticationError(
        "Capital.com : aucun compte configuré. Ajoutez un compte Capital.com (clé API, e-mail, mot de passe de la clé) dans OpenTrader.",
      );
    }
    this.resolvedCredentials = resolved;
    return resolved;
  }

  private async login(): Promise<void> {
    if (this.lastLoginFailure && Date.now() - this.lastLoginFailure.at < 60_000) {
      // Évite de dépasser la limite de 20 connexions / 5 min en cas d'identifiants erronés.
      throw this.lastLoginFailure.error;
    }

    const credentials = await this.getCredentials();
    const response = await this.rawRequest("POST", "/api/v1/session", {
      headers: { "X-CAP-API-KEY": credentials.apiKey },
      body: { identifier: credentials.identifier, password: credentials.password, encryptedPassword: false },
    }).catch((err: unknown) => {
      const error = this.mapError(err, "session");
      if (error instanceof AuthenticationError) {
        this.lastLoginFailure = { at: Date.now(), error };
      }
      throw error;
    });

    const cst = response.headers.get("CST");
    const securityToken = response.headers.get("X-SECURITY-TOKEN");
    if (!cst || !securityToken) {
      throw new AuthenticationError("Capital.com : la session n'a pas renvoyé de jetons CST / X-SECURITY-TOKEN");
    }

    this.lastLoginFailure = undefined;
    this.cst = cst;
    this.securityToken = securityToken;
  }

  private async ensureSession() {
    if (this.cst && this.securityToken) return;
    if (!this.loginPromise) {
      this.loginPromise = this.login().finally(() => {
        this.loginPromise = undefined;
      });
    }
    await this.loginPromise;
  }

  /** Requête HTTP brute, avec étalement pour respecter la limite de débit. */
  private rawRequest(
    method: string,
    path: string,
    options: { headers?: Record<string, string>; body?: unknown; query?: Record<string, unknown> } = {},
  ): Promise<Response> {
    const run = async () => {
      const wait = this.lastRequestAt + MIN_REQUEST_INTERVAL - Date.now();
      if (wait > 0) await sleep(wait);
      this.lastRequestAt = Date.now();

      const url = new URL(path, this.baseUrl);
      for (const [key, value] of Object.entries(options.query ?? {})) {
        if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
      }

      const headers: Record<string, string> = { Accept: "application/json", ...options.headers };
      if (options.body !== undefined) headers["Content-Type"] = "application/json";

      let response: Response;
      try {
        response = await this.httpFetch(url.toString(), {
          method,
          headers,
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
          signal: AbortSignal.timeout(20_000),
        });
      } catch (err) {
        if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
          throw new RequestTimeout(`Capital.com : délai dépassé (${method} ${path})`);
        }
        throw new NetworkError(`Capital.com : erreur réseau (${method} ${path}) : ${(err as Error)?.message}`);
      }

      if (!response.ok) {
        let errorCode = response.statusText || "error";
        try {
          const data = (await response.json()) as { errorCode?: string };
          if (data?.errorCode) errorCode = data.errorCode;
        } catch {
          // corps vide ou non JSON
        }
        throw new CapitalApiError(response.status, errorCode);
      }

      return response;
    };

    const next = this.requestQueue.then(run, run);
    this.requestQueue = next.catch(() => undefined);
    return next;
  }

  /** Requête authentifiée, avec reconnexion automatique si la session a expiré. */
  async request<T = any>(
    method: string,
    path: string,
    options: { body?: unknown; query?: Record<string, unknown>; context?: string } = {},
  ): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt++) {
      await this.ensureSession();
      const credentials = await this.getCredentials();

      try {
        const response = await this.rawRequest(method, path, {
          ...options,
          headers: {
            "X-CAP-API-KEY": credentials.apiKey,
            CST: this.cst!,
            "X-SECURITY-TOKEN": this.securityToken!,
          },
        });
        const text = await response.text();
        return (text ? JSON.parse(text) : {}) as T;
      } catch (err) {
        const sessionExpired =
          err instanceof CapitalApiError &&
          err.status === 401 &&
          /session|token|unauthorized/i.test(err.errorCode) &&
          attempt === 0;

        if (sessionExpired) {
          this.resetSession();
          continue;
        }
        throw this.mapError(err, options.context);
      }
    }

    throw new AuthenticationError("Capital.com : impossible de rétablir la session");
  }

  /** Traduit une erreur Capital.com en erreur CCXT (gérée par OpenTrader). */
  private mapError(err: unknown, context?: string): Error {
    if (!(err instanceof CapitalApiError)) return err as Error;

    const { status, errorCode } = err;
    const message = `Capital.com : ${errorCode}`;

    if (status === 429) return new RateLimitExceeded(`${message} (trop de requêtes)`);
    if (status === 401 || status === 403) {
      if (errorCode.includes("api.key")) {
        return new AuthenticationError(`${message} : clé API invalide ou inactive (champ « Clé API »)`);
      }
      if (errorCode.includes("invalid.details")) {
        return new AuthenticationError(
          `${message} : e-mail (champ « Clé secrète ») ou mot de passe de la clé API (champ « Mot de passe ») incorrect`,
        );
      }
      return new AuthenticationError(message);
    }
    if (status === 404) {
      if (context === "order") return new OrderNotFound(message);
      return new BadRequest(message);
    }
    if (status >= 500) return new ExchangeNotAvailable(message);
    if (context === "order") {
      if (/insufficient|funds|margin/i.test(errorCode)) return new InsufficientFunds(message);
      return new InvalidOrder(message);
    }
    return new ExchangeError(message);
  }

  // ---------------------------------------------------------------------------
  // Marchés
  // ---------------------------------------------------------------------------

  async loadMarkets(reload = false): Promise<Record<string, CapitalMarket>> {
    if (!reload && Object.keys(this.markets).length > 0) return this.markets;
    if (!this.marketsPromise || reload) {
      this.marketsPromise = this.fetchMarkets()
        .then((list) => {
          this.setMarkets(list);
          return this.markets;
        })
        .catch((err) => {
          this.marketsPromise = undefined;
          throw err;
        });
    }
    return this.marketsPromise;
  }

  setMarkets(list: CapitalMarket[]) {
    this.markets = {};
    this.marketsById = {};
    for (const market of list) {
      if (this.markets[market.symbol]) continue; // symboles en double : on garde le premier
      this.markets[market.symbol] = market;
      this.marketsById[market.id] = market;
    }
    this.symbols = Object.keys(this.markets).sort();
  }

  async fetchMarkets(): Promise<CapitalMarket[]> {
    const data = await this.request<{ markets?: CapitalMarketSummary[] }>("GET", "/api/v1/markets");
    const summaries = (data.markets ?? []).filter((m) => INSTRUMENT_TYPES.includes(m.instrumentType));

    const details: Record<string, CapitalMarketDetails> = {};
    for (let i = 0; i < summaries.length; i += 50) {
      const epics = summaries.slice(i, i + 50).map((m) => m.epic);
      const batch = await this.request<{ marketDetails?: CapitalMarketDetails[] }>("GET", "/api/v1/markets", {
        query: { epics: epics.join(",") },
      });
      for (const detail of batch.marketDetails ?? []) {
        if (detail?.instrument?.epic) details[detail.instrument.epic] = detail;
      }
    }

    return summaries.map((summary) => this.parseMarket(summary, details[summary.epic]));
  }

  parseMarket(summary: CapitalMarketSummary, detail?: CapitalMarketDetails): CapitalMarket {
    const { base, quote, symbol } = epicToSymbol(summary.epic, detail?.instrument?.currency);

    const decimals = detail?.snapshot?.decimalPlacesFactor;
    const priceStep =
      summary.tickSize ||
      detail?.dealingRules?.minStepDistance?.value ||
      (decimals !== undefined ? Number((10 ** -decimals).toFixed(decimals)) : undefined);
    const amountStep = detail?.dealingRules?.minSizeIncrement?.value;
    const minSize = detail?.dealingRules?.minDealSize?.value;
    const maxSize = detail?.dealingRules?.maxDealSize?.value;

    return {
      id: summary.epic,
      symbol,
      base,
      quote,
      baseId: base,
      quoteId: quote,
      settle: undefined,
      settleId: undefined,
      type: "spot",
      spot: true,
      margin: true,
      swap: false,
      future: false,
      option: false,
      active: true,
      contract: false,
      linear: undefined,
      inverse: undefined,
      contractSize: undefined,
      expiry: undefined,
      expiryDatetime: undefined,
      strike: undefined,
      optionType: undefined,
      taker: 0,
      maker: 0,
      percentage: true,
      tierBased: false,
      feeSide: "quote",
      precision: {
        amount: amountStep,
        price: priceStep,
      },
      limits: {
        amount: { min: minSize, max: maxSize },
        price: { min: undefined, max: undefined },
        cost: { min: undefined, max: undefined },
        leverage: { min: undefined, max: undefined },
      },
      marginModes: { cross: true, isolated: false },
      created: undefined,
      info: { summary, detail, name: detail?.instrument?.name ?? summary.instrumentName },
    } as unknown as CapitalMarket;
  }

  async market(symbol: string): Promise<CapitalMarket> {
    await this.loadMarkets();
    const market = this.markets[symbol] ?? this.marketsById[symbol];
    if (!market) throw new BadRequest(`Capital.com : marché inconnu ${symbol}`);
    return market;
  }

  private async epicOf(symbol: string): Promise<string> {
    return (await this.market(symbol)).id;
  }

  // ---------------------------------------------------------------------------
  // Données de marché
  // ---------------------------------------------------------------------------

  async fetchTicker(symbol: string): Promise<Ticker> {
    const market = await this.market(symbol);
    const data = await this.request<CapitalMarketDetails>("GET", `/api/v1/markets/${encodeURIComponent(market.id)}`);
    return this.parseTicker(market.symbol, data.snapshot);
  }

  async fetchTickers(symbols?: string[]): Promise<Record<string, Ticker>> {
    await this.loadMarkets();
    const list = symbols ?? this.symbols;
    const result: Record<string, Ticker> = {};

    for (let i = 0; i < list.length; i += 50) {
      const chunk = list.slice(i, i + 50).filter((s) => this.markets[s]);
      if (chunk.length === 0) continue;
      const data = await this.request<{ marketDetails?: CapitalMarketDetails[] }>("GET", "/api/v1/markets", {
        query: { epics: chunk.map((s) => this.markets[s].id).join(",") },
      });
      for (const detail of data.marketDetails ?? []) {
        const market = this.marketsById[detail.instrument.epic];
        if (market) result[market.symbol] = this.parseTicker(market.symbol, detail.snapshot);
      }
    }
    return result;
  }

  parseTicker(symbol: string, snapshot?: CapitalMarketDetails["snapshot"]): Ticker {
    const bid = snapshot?.bid;
    const ask = snapshot?.offer;
    const last = bid !== undefined && ask !== undefined ? (bid + ask) / 2 : (bid ?? ask);
    const timestamp = parseCapitalDate(snapshot?.updateTime) ?? Date.now();

    return {
      symbol,
      timestamp,
      datetime: new Date(timestamp).toISOString(),
      high: snapshot?.high,
      low: snapshot?.low,
      bid,
      bidVolume: undefined,
      ask,
      askVolume: undefined,
      vwap: undefined,
      open: undefined,
      close: last,
      last,
      previousClose: undefined,
      change: snapshot?.netChange,
      percentage: snapshot?.percentageChange,
      average: undefined,
      baseVolume: 0,
      quoteVolume: 0,
      info: snapshot,
    } as unknown as Ticker;
  }

  async fetchOHLCV(symbol: string, timeframe = "1m", since?: number, limit?: number): Promise<OHLCV[]> {
    const tf = TIMEFRAMES[timeframe];
    if (!tf) {
      throw new NotSupported(
        `Capital.com : unité de temps ${timeframe} non disponible (${Object.keys(TIMEFRAMES).join(", ")})`,
      );
    }
    const epic = await this.epicOf(symbol);
    const max = Math.min(Math.max(limit ?? 100, 1), 1000);
    const now = Date.now();

    if (since === undefined) {
      return this.fetchPrices(epic, { resolution: tf.resolution, max });
    }

    // Rien à récupérer dans le futur (bougie pas encore ouverte).
    if (since > now - tf.ms) return [];

    // Capital.com refuse les plages trop courtes ou dépassant l'instant présent
    // (error.invalid.daterange) et renvoie error.prices.not-found si la plage
    // ne contient aucune bougie (marché fermé). On borne donc la plage, et en
    // cas de refus on se rabat sur les dernières bougies, filtrées localement.
    const from = Math.floor(since / 1000) * 1000;
    const to = Math.min(from + max * tf.ms, Math.floor(now / 1000) * 1000);

    try {
      const candles = await this.fetchPrices(epic, {
        resolution: tf.resolution,
        max,
        from: toCapitalDate(from),
        to: toCapitalDate(to),
      });
      return candles.filter((c) => c[0]! >= from).slice(0, max);
    } catch (err) {
      if (!(err instanceof Error) || !/prices\.not-found|invalid\.daterange|invalid\.from|invalid\.to/.test(err.message)) {
        throw err;
      }
      const latest = await this.fetchPrices(epic, { resolution: tf.resolution, max: 1000 }).catch((fallbackErr) => {
        if (fallbackErr instanceof Error && /prices\.not-found/.test(fallbackErr.message)) return [] as OHLCV[];
        throw fallbackErr;
      });
      return latest.filter((c) => c[0]! >= from).slice(0, max);
    }
  }

  private async fetchPrices(epic: string, query: Record<string, unknown>): Promise<OHLCV[]> {
    type Price = { bid?: number; ask?: number };
    const data = await this.request<{
      prices?: Array<{
        snapshotTimeUTC: string;
        openPrice: Price;
        closePrice: Price;
        highPrice: Price;
        lowPrice: Price;
        lastTradedVolume?: number;
      }>;
    }>("GET", `/api/v1/prices/${encodeURIComponent(epic)}`, { query });

    const mid = (p: Price) => (p.bid !== undefined && p.ask !== undefined ? (p.bid + p.ask) / 2 : (p.bid ?? p.ask)!);

    return (data.prices ?? [])
      .map(
        (p) =>
          [
            parseCapitalDate(p.snapshotTimeUTC)!,
            mid(p.openPrice),
            mid(p.highPrice),
            mid(p.lowPrice),
            mid(p.closePrice),
            p.lastTradedVolume ?? 0,
          ] as OHLCV,
      )
      .filter((candle) => candle[0] !== undefined)
      .sort((a, b) => a[0]! - b[0]!);
  }

  async fetchOrderBook(symbol: string): Promise<OrderBook> {
    const ticker = await this.fetchTicker(symbol);
    return {
      symbol,
      timestamp: ticker.timestamp,
      datetime: ticker.datetime,
      nonce: undefined,
      bids: ticker.bid !== undefined ? [[ticker.bid, 1_000_000]] : [],
      asks: ticker.ask !== undefined ? [[ticker.ask, 1_000_000]] : [],
    } as unknown as OrderBook;
  }

  async fetchTrades(symbol: string): Promise<Trade[]> {
    const ticker = await this.fetchTicker(symbol);
    return [
      {
        id: `${ticker.timestamp}`,
        symbol,
        timestamp: ticker.timestamp,
        datetime: ticker.datetime,
        price: ticker.last,
        amount: 0,
        cost: 0,
        side: "buy",
        takerOrMaker: "taker",
        info: ticker.info,
      } as unknown as Trade,
    ];
  }

  async watchTicker(symbol: string): Promise<Ticker> {
    await this.waitForNextPoll();
    return this.fetchTicker(symbol);
  }

  async watchTickers(symbols?: string[]): Promise<Record<string, Ticker>> {
    await this.waitForNextPoll();
    return this.fetchTickers(symbols);
  }

  async watchOHLCV(symbol: string, timeframe = "1m"): Promise<OHLCV[]> {
    await this.waitForNextPoll();
    return this.fetchOHLCV(symbol, timeframe, undefined, 2);
  }

  async watchOrders(): Promise<Order[]> {
    throw new NotSupported("Capital.com : watchOrders non disponible, synchronisation par interrogation");
  }

  async watchTrades(): Promise<Trade[]> {
    throw new NotSupported("Capital.com : watchTrades non disponible");
  }

  async watchOrderBook(): Promise<OrderBook> {
    throw new NotSupported("Capital.com : watchOrderBook non disponible");
  }

  private async waitForNextPoll() {
    const generation = this.closeGeneration;
    await sleep(WATCH_INTERVAL);
    if (generation !== this.closeGeneration) {
      throw new ExchangeClosedByUser("Capital.com : surveillance arrêtée");
    }
  }

  // ---------------------------------------------------------------------------
  // Compte
  // ---------------------------------------------------------------------------

  async fetchBalance(): Promise<any> {
    const [accounts, positions] = await Promise.all([
      this.request<{
        accounts?: Array<{
          currency: string;
          preferred?: boolean;
          balance?: { balance?: number; available?: number; deposit?: number; profitLoss?: number };
        }>;
      }>("GET", "/api/v1/accounts"),
      this.request<{ positions?: Array<{ position: { direction: string; size: number }; market: { epic: string } }> }>(
        "GET",
        "/api/v1/positions",
      ),
    ]);

    const result: any = { info: { accounts, positions }, free: {}, used: {}, total: {} };
    const add = (currency: string, free: number, total: number) => {
      const entry = result[currency] ?? { free: 0, used: 0, total: 0 };
      entry.free += free;
      entry.total += total;
      entry.used = entry.total - entry.free;
      result[currency] = entry;
      result.free[currency] = entry.free;
      result.used[currency] = entry.used;
      result.total[currency] = entry.total;
    };

    for (const account of accounts.accounts ?? []) {
      const total = account.balance?.balance ?? 0;
      const free = account.balance?.available ?? total;
      if (total || free) add(account.currency, free, total);
    }

    // Positions nettes exprimées dans l'actif de base (BTC, GOLD…).
    if ((positions.positions ?? []).length > 0) {
      await this.loadMarkets().catch(() => undefined);
    }
    for (const { position, market } of positions.positions ?? []) {
      const base = this.marketsById[market.epic]?.base ?? epicToSymbol(market.epic).base;
      const size = position.direction === "SELL" ? -position.size : position.size;
      add(base, size, size);
    }

    return result;
  }

  /** Le mode hedging ouvrirait une position inverse au lieu de fermer la position. */
  private async assertNettingMode() {
    if (this.hedgingChecked) return;
    const prefs = await this.request<{ hedgingMode?: boolean }>("GET", "/api/v1/accounts/preferences");
    if (prefs.hedgingMode) {
      throw new InvalidOrder(
        "Capital.com : le mode « hedging » est activé sur ce compte. Désactivez-le (Paramètres > Préférences de trading) pour que les ventes ferment les positions acheteuses.",
      );
    }
    this.hedgingChecked = true;
  }

  // ---------------------------------------------------------------------------
  // Ordres
  // ---------------------------------------------------------------------------

  private async waitConfirm(dealReference: string): Promise<Confirm> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const confirm = await this.request<Confirm>("GET", `/api/v1/confirms/${encodeURIComponent(dealReference)}`, {
          context: "order",
        });
        if (confirm.dealStatus === "REJECTED") {
          throw new InvalidOrder(`Capital.com : ordre refusé (${confirm.reason ?? "raison inconnue"})`);
        }
        return confirm;
      } catch (err) {
        if (!(err instanceof OrderNotFound)) throw err;
        lastError = err;
        await sleep(300 * (attempt + 1));
      }
    }
    throw lastError ?? new OrderNotFound(`Capital.com : confirmation introuvable (${dealReference})`);
  }

  async createOrder(
    symbol: string,
    type: string,
    side: string,
    amount: number,
    price?: number,
    params: Record<string, any> = {},
  ): Promise<Order> {
    const market = await this.market(symbol);
    const direction = side === "sell" ? "SELL" : "BUY";
    const stopPrice: number | undefined = params.stopPrice ?? params.triggerPrice;
    await this.assertNettingMode();

    if (type === "market" && stopPrice === undefined) {
      const dealReference = await this.submitOrder(
        "/api/v1/positions",
        { epic: market.id, direction, size: roundToStep(amount, market.precision.amount) },
        market,
        price,
      );
      const confirm = await this.waitConfirm(dealReference);
      const now = Date.now();
      const fillPrice = confirm.level || (await this.findFillPrice(market, confirm)) || price;
      const order: TrackedOrder = {
        id: confirm.dealId ?? dealReference,
        epic: market.id,
        symbol: market.symbol,
        side: direction === "SELL" ? "sell" : "buy",
        type: "market",
        amount: confirm.size ?? amount,
        price: fillPrice,
        average: fillPrice,
        timestamp: parseCapitalDate(confirm.date) ?? now,
        lastTradeTimestamp: parseCapitalDate(confirm.date) ?? now,
        status: "closed",
        info: confirm,
      };
      this.orders[order.id] = order;
      return this.toOrder(order);
    }

    let orderType: "LIMIT" | "STOP";
    let level: number | undefined;
    if (stopPrice !== undefined) {
      if (type === "limit") {
        throw new NotSupported("Capital.com : les ordres stop-limit ne sont pas disponibles (stop au marché uniquement)");
      }
      orderType = "STOP";
      level = stopPrice;
    } else if (type === "limit") {
      orderType = "LIMIT";
      level = price;
    } else {
      throw new NotSupported(`Capital.com : type d'ordre ${type} non disponible`);
    }
    if (level === undefined) throw new InvalidOrder("Capital.com : prix requis pour un ordre limite / stop");

    const dealReference = await this.submitOrder(
      "/api/v1/workingorders",
      {
        epic: market.id,
        direction,
        size: roundToStep(amount, market.precision.amount),
        level: roundToStep(level, market.precision.price),
        type: orderType,
      },
      market,
      level,
    );
    const confirm = await this.waitConfirm(dealReference);
    const order: TrackedOrder = {
      id: confirm.dealId ?? dealReference,
      epic: market.id,
      symbol: market.symbol,
      side: direction === "SELL" ? "sell" : "buy",
      type: orderType === "STOP" ? "stop" : "limit",
      amount,
      price: level,
      timestamp: parseCapitalDate(confirm.date) ?? Date.now(),
      status: "open",
      info: confirm,
    };
    this.orders[order.id] = order;
    return this.toOrder(order);
  }

  /**
   * Envoie l'ordre ; si le compte exige un stop-loss garanti, l'ajoute
   * (une seule fois refusé, ensuite ajouté d'office).
   */
  private async submitOrder(
    path: string,
    body: Record<string, unknown>,
    market: CapitalMarket,
    referencePrice?: number,
  ): Promise<string> {
    const send = async (withStop: boolean) => {
      const payload = withStop ? { ...body, ...(await this.guaranteedStop(market, referencePrice)) } : body;
      const { dealReference } = await this.request<{ dealReference: string }>("POST", path, {
        body: payload,
        context: "order",
      });
      return dealReference;
    };

    if (this.requiresGuaranteedStop) return send(true);
    try {
      return await send(false);
    } catch (err) {
      if (!(err instanceof Error) || !/guaranteed-stop/i.test(err.message)) throw err;
      this.requiresGuaranteedStop = true;
      return send(true);
    }
  }

  private async guaranteedStop(market: CapitalMarket, referencePrice?: number) {
    let price = referencePrice;
    if (!price) {
      const ticker = await this.fetchTicker(market.symbol);
      price = ticker.last ?? ticker.bid ?? ticker.ask;
    }
    if (!price) throw new InvalidOrder("Capital.com : prix inconnu, impossible de calculer le stop garanti");

    const rules = (market.info as { detail?: CapitalMarketDetails })?.detail?.dealingRules;
    let distance = (price * GUARANTEED_STOP_PERCENT) / 100;

    const min = rules?.minGuaranteedStopDistance;
    if (min?.value) {
      const minDistance = min.unit === "PERCENTAGE" ? (price * min.value) / 100 : min.value;
      distance = Math.max(distance, minDistance * 1.05);
    }
    const max = rules?.maxStopOrProfitDistance;
    if (max?.value) {
      const maxDistance = max.unit === "PERCENTAGE" ? (price * max.value) / 100 : max.value;
      distance = Math.min(distance, maxDistance * 0.95);
    }

    const step = market.precision.price;
    const rounded = step ? Math.ceil(distance / step) * step : distance;
    return { guaranteedStop: true, stopDistance: Number(rounded.toFixed(step ? decimalsOf(step) : 8)) };
  }

  /** Prix d'exécution d'un ordre au marché quand la confirmation ne le donne pas. */
  private async findFillPrice(market: CapitalMarket, confirm: Confirm): Promise<number | undefined> {
    for (const deal of confirm.affectedDeals ?? []) {
      const data = await this.request<{ position?: { level?: number } }>(
        "GET",
        `/api/v1/positions/${encodeURIComponent(deal.dealId)}`,
      ).catch(() => undefined);
      if (data?.position?.level) return data.position.level;
    }
    const ticker = await this.fetchTicker(market.symbol).catch(() => undefined);
    return confirm.direction === "SELL" ? ticker?.bid : ticker?.ask;
  }

  createMarketOrder(symbol: string, side: string, amount: number, price?: number, params?: Record<string, any>) {
    return this.createOrder(symbol, "market", side, amount, price, params);
  }

  createLimitOrder(symbol: string, side: string, amount: number, price: number, params?: Record<string, any>) {
    return this.createOrder(symbol, "limit", side, amount, price, params);
  }

  createStopOrder(
    symbol: string,
    type: string,
    side: string,
    amount: number,
    price?: number,
    triggerPrice?: number,
    params: Record<string, any> = {},
  ) {
    return this.createOrder(symbol, type, side, amount, price, { ...params, stopPrice: triggerPrice });
  }

  async cancelOrder(id: string): Promise<Order> {
    await this.request("DELETE", `/api/v1/workingorders/${encodeURIComponent(id)}`, { context: "order" });
    const tracked = this.orders[id];
    if (tracked) {
      tracked.status = "canceled";
      return this.toOrder(tracked);
    }
    return { id, status: "canceled", info: {} } as unknown as Order;
  }

  private async fetchWorkingOrders(): Promise<WorkingOrderData[]> {
    const data = await this.request<{ workingOrders?: Array<{ workingOrderData: WorkingOrderData }> }>(
      "GET",
      "/api/v1/workingorders",
    );
    return (data.workingOrders ?? []).map((w) => w.workingOrderData);
  }

  private trackWorkingOrder(data: WorkingOrderData): TrackedOrder {
    const market = this.marketsById[data.epic];
    const existing = this.orders[data.dealId];
    const order: TrackedOrder = {
      id: data.dealId,
      epic: data.epic,
      symbol: market?.symbol ?? epicToSymbol(data.epic).symbol,
      side: data.direction === "SELL" ? "sell" : "buy",
      type: data.orderType === "STOP" ? "stop" : "limit",
      amount: data.orderSize,
      price: data.orderLevel,
      timestamp: parseCapitalDate(data.createdDateUTC) ?? existing?.timestamp ?? Date.now(),
      status: "open",
      info: data,
    };
    this.orders[data.dealId] = order;
    return order;
  }

  /**
   * Détermine l'issue d'un ordre en attente qui n'est plus dans la liste des
   * ordres ouverts : exécuté ou annulé.
   */
  private async resolveDisappearedOrder(id: string): Promise<TrackedOrder> {
    const tracked = this.orders[id];

    type Activity = {
      dateUTC?: string;
      epic?: string;
      dealId?: string;
      type?: string;
      status?: string;
      details?: { level?: number; size?: number; direction?: string; workingOrderId?: string };
    };
    const history = await this.request<{ activities?: Activity[] }>("GET", "/api/v1/history/activity", {
      query: { dealId: id, detailed: true, lastPeriod: 86400 },
    }).catch(() => ({ activities: [] as Activity[] }));
    const activities = history.activities ?? [];

    const canceled = activities.find(
      (a) => a.type === "WORKING_ORDER" && ["CANCELLED", "EXPIRED", "REJECTED"].includes(a.status ?? ""),
    );
    if (canceled) {
      if (!tracked) {
        throw new OrderNotFound(`Capital.com : ordre ${id} annulé (détails inconnus)`);
      }
      tracked.status = "canceled";
      tracked.lastTradeTimestamp = parseCapitalDate(canceled.dateUTC);
      return tracked;
    }

    // Exécuté : la position ouverte garde la référence de l'ordre en attente.
    const positions = await this.request<{
      positions?: Array<{
        position: { dealId: string; workingOrderId?: string; level: number; size: number; createdDateUTC?: string };
      }>;
    }>("GET", "/api/v1/positions");
    const position = (positions.positions ?? []).find((p) => p.position.workingOrderId === id)?.position;

    const executed = activities.find((a) => a.status === "EXECUTED" || a.type === "POSITION");
    let level = position?.level || executed?.details?.level || tracked?.average || tracked?.price;
    if (!level && (executed || tracked)) {
      // Dernier recours : prix actuel (approximation) plutôt qu'un prix nul.
      const symbol = tracked?.symbol || (executed?.epic && this.marketsById[executed.epic]?.symbol);
      if (symbol) level = (await this.fetchTicker(symbol).catch(() => undefined))?.last;
    }

    if (!tracked && level === undefined) {
      throw new OrderNotFound(`Capital.com : ordre ${id} introuvable`);
    }

    const order: TrackedOrder = tracked ?? {
      id,
      epic: executed?.epic ?? "",
      symbol: (executed?.epic && this.marketsById[executed.epic]?.symbol) || "",
      side: executed?.details?.direction === "SELL" ? "sell" : "buy",
      type: "limit",
      amount: executed?.details?.size ?? position?.size ?? 0,
      price: level,
      timestamp: parseCapitalDate(executed?.dateUTC) ?? Date.now(),
      status: "open",
    };
    order.status = "closed";
    order.average = level;
    order.lastTradeTimestamp =
      parseCapitalDate(position?.createdDateUTC) ?? parseCapitalDate(executed?.dateUTC) ?? Date.now();
    this.orders[id] = order;
    return order;
  }

  async fetchOrder(id: string, symbol?: string): Promise<Order> {
    const tracked = this.orders[id];
    if (tracked && tracked.status !== "open") return this.toOrder(tracked);

    await this.loadMarkets().catch(() => undefined);
    const working = (await this.fetchWorkingOrders()).find((o) => o.dealId === id);
    if (working) return this.toOrder(this.trackWorkingOrder(working));

    const resolved = await this.resolveDisappearedOrder(id);
    if (symbol && !resolved.symbol) resolved.symbol = symbol;
    return this.toOrder(resolved);
  }

  async fetchOpenOrders(symbol?: string): Promise<Order[]> {
    await this.loadMarkets().catch(() => undefined);
    const epic = symbol ? await this.epicOf(symbol) : undefined;
    const working = await this.fetchWorkingOrders();
    return working
      .filter((o) => !epic || o.epic === epic)
      .map((o) => this.toOrder(this.trackWorkingOrder(o)));
  }

  async fetchClosedOrders(symbol?: string): Promise<Order[]> {
    await this.loadMarkets().catch(() => undefined);
    const epic = symbol ? await this.epicOf(symbol) : undefined;
    const openIds = new Set((await this.fetchWorkingOrders()).map((o) => o.dealId));

    const result: Order[] = [];
    for (const order of Object.values(this.orders)) {
      if (epic && order.epic !== epic) continue;
      if (order.status === "open") {
        if (openIds.has(order.id)) continue;
        try {
          await this.resolveDisappearedOrder(order.id);
        } catch {
          continue;
        }
      }
      result.push(this.toOrder(order));
    }
    return result;
  }

  private toOrder(order: TrackedOrder): Order {
    const filled = order.status === "closed" ? order.amount : 0;
    const average = order.status === "closed" ? (order.average ?? order.price) : undefined;
    return {
      id: order.id,
      clientOrderId: undefined,
      timestamp: order.timestamp,
      datetime: new Date(order.timestamp).toISOString(),
      lastTradeTimestamp: order.lastTradeTimestamp,
      lastUpdateTimestamp: order.lastTradeTimestamp,
      symbol: order.symbol,
      type: order.type === "stop" ? "market" : order.type,
      timeInForce: "GTC",
      side: order.side,
      price: order.price ?? average,
      triggerPrice: order.type === "stop" ? order.price : undefined,
      amount: order.amount,
      filled,
      remaining: order.amount - filled,
      cost: average !== undefined ? filled * average : 0,
      average,
      status: order.status,
      fee: { cost: 0, currency: undefined },
      trades: [],
      fees: [],
      reduceOnly: undefined,
      postOnly: false,
      info: order.info ?? {},
    } as unknown as Order;
  }
}
