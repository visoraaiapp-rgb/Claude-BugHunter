import { describe, expect, it } from "vitest";
import { AuthenticationError, InvalidOrder } from "ccxt";
import { capitalcom, epicToSymbol, CAPITALCOM_DEMO_URL, CAPITALCOM_LIVE_URL } from "./capitalcom.js";

type Call = { method: string; url: URL; headers: Record<string, string>; body?: any };
type Handler = (call: Call) => { status?: number; body?: unknown; headers?: Record<string, string> } | undefined;

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(body === undefined ? "" : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function mockApi(handler: Handler) {
  const calls: Call[] = [];
  const fetch = async (input: string, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? "GET",
      url: new URL(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body ? JSON.parse(init.body as string) : undefined,
    };
    calls.push(call);

    if (call.url.pathname === "/api/v1/session" && call.method === "POST") {
      const custom = handler(call);
      if (custom) return json(custom.status ?? 200, custom.body ?? {}, custom.headers);
      return json(200, {}, { CST: "cst-1", "X-SECURITY-TOKEN": "xst-1" });
    }
    if (call.url.pathname === "/api/v1/accounts/preferences") {
      const custom = handler(call);
      if (custom) return json(custom.status ?? 200, custom.body);
      return json(200, { hedgingMode: false });
    }

    const res = handler(call);
    if (!res) return json(404, { errorCode: "error.not-found" });
    return json(res.status ?? 200, res.body, res.headers);
  };
  return { fetch, calls };
}

const MARKETS = {
  markets: [
    { epic: "BTCUSD", instrumentType: "CRYPTOCURRENCIES", tickSize: 0.01, bid: 100, offer: 101 },
    { epic: "GOLD", instrumentType: "COMMODITIES", tickSize: 0.01 },
    { epic: "OIL_CRUDE", instrumentType: "COMMODITIES", tickSize: 0.01 },
    { epic: "AAPL", instrumentType: "SHARES", tickSize: 0.01 },
  ],
};

const DETAILS = {
  marketDetails: [
    {
      instrument: { epic: "BTCUSD", currency: "USD", name: "Bitcoin/USD" },
      dealingRules: { minDealSize: { value: 0.01 }, minSizeIncrement: { value: 0.01 }, maxDealSize: { value: 100 } },
      snapshot: { bid: 100, offer: 101, decimalPlacesFactor: 2 },
    },
    {
      instrument: { epic: "GOLD", currency: "USD" },
      dealingRules: { minDealSize: { value: 1 }, minSizeIncrement: { value: 1 } },
      snapshot: { bid: 2000, offer: 2001 },
    },
    {
      instrument: { epic: "OIL_CRUDE", currency: "USD" },
      dealingRules: { minDealSize: { value: 1 }, minSizeIncrement: { value: 0.1 } },
      snapshot: { bid: 70, offer: 70.1 },
    },
  ],
};

function marketsHandler(call: Call) {
  if (call.url.pathname === "/api/v1/markets" && call.method === "GET") {
    return { body: call.url.searchParams.get("epics") ? DETAILS : MARKETS };
  }
  return undefined;
}

function createClient(handler: Handler, demo = false) {
  const api = mockApi((call) => marketsHandler(call) ?? handler(call));
  const client = new capitalcom({ apiKey: "key", secret: "me@example.com", password: "pwd", fetch: api.fetch });
  if (demo) client.setSandboxMode(true);
  return { client, calls: api.calls };
}

describe("epicToSymbol", () => {
  it("découpe les paires connues", () => {
    expect(epicToSymbol("BTCUSD", "USD").symbol).toBe("BTC/USD");
    expect(epicToSymbol("EURUSD", "USD").symbol).toBe("EUR/USD");
    expect(epicToSymbol("GOLD", "USD").symbol).toBe("GOLD/USD");
    expect(epicToSymbol("OIL_CRUDE", "USD").symbol).toBe("OILCRUDE/USD");
    expect(epicToSymbol("DE40", "EUR").symbol).toBe("DE40/EUR");
    expect(epicToSymbol("ETHUSD").symbol).toBe("ETH/USD");
  });
});

describe("capitalcom", () => {
  it("ouvre une session puis envoie les jetons", async () => {
    const { client, calls } = createClient(() => undefined);
    await client.loadMarkets();

    const login = calls[0];
    expect(login.url.origin).toBe(CAPITALCOM_LIVE_URL);
    expect(login.headers["X-CAP-API-KEY"]).toBe("key");
    expect(login.body).toEqual({ identifier: "me@example.com", password: "pwd", encryptedPassword: false });

    const next = calls[1];
    expect(next.headers.CST).toBe("cst-1");
    expect(next.headers["X-SECURITY-TOKEN"]).toBe("xst-1");
  });

  it("utilise l'URL de démo en mode démo", async () => {
    const { client, calls } = createClient(() => undefined, true);
    await client.loadMarkets();
    expect(calls[0].url.origin).toBe(CAPITALCOM_DEMO_URL);
  });

  it("charge les marchés (hors actions) avec précision et limites", async () => {
    const { client } = createClient(() => undefined);
    const markets = await client.loadMarkets();

    expect(Object.keys(markets).sort()).toEqual(["BTC/USD", "GOLD/USD", "OILCRUDE/USD"]);
    expect(markets["BTC/USD"].id).toBe("BTCUSD");
    expect(markets["BTC/USD"].type).toBe("spot");
    expect(markets["BTC/USD"].precision.price).toBe(0.01);
    expect(markets["BTC/USD"].limits.amount?.min).toBe(0.01);
    expect(markets["OILCRUDE/USD"].id).toBe("OIL_CRUDE");
  });

  it("se reconnecte quand la session a expiré", async () => {
    let expired = true;
    const { client, calls } = createClient((call) => {
      if (call.url.pathname === "/api/v1/markets/GOLD") {
        if (expired) {
          expired = false;
          return { status: 401, body: { errorCode: "error.invalid.session.token" } };
        }
        return { body: { instrument: { epic: "GOLD" }, snapshot: { bid: 10, offer: 12 } } };
      }
      return undefined;
    });

    const ticker = await client.fetchTicker("GOLD/USD");
    expect(ticker.bid).toBe(10);
    expect(ticker.ask).toBe(12);
    expect(ticker.last).toBe(11);
    expect(calls.filter((c) => c.url.pathname === "/api/v1/session").length).toBe(2);
  });

  it("traduit les identifiants erronés en AuthenticationError", async () => {
    const api = mockApi((call) =>
      call.url.pathname === "/api/v1/session" ? { status: 401, body: { errorCode: "error.invalid.details" } } : undefined,
    );
    const client = new capitalcom({ apiKey: "k", secret: "s", password: "p", fetch: api.fetch });
    await expect(client.loadMarkets()).rejects.toBeInstanceOf(AuthenticationError);
  });

  it("récupère les bougies au prix moyen", async () => {
    const { client, calls } = createClient((call) => {
      if (call.url.pathname === "/api/v1/prices/BTCUSD") {
        return {
          body: {
            prices: [
              {
                snapshotTimeUTC: "2024-01-01T00:01:00",
                openPrice: { bid: 10, ask: 12 },
                highPrice: { bid: 14, ask: 16 },
                lowPrice: { bid: 8, ask: 10 },
                closePrice: { bid: 12, ask: 14 },
                lastTradedVolume: 5,
              },
              {
                snapshotTimeUTC: "2024-01-01T00:00:00",
                openPrice: { bid: 9, ask: 11 },
                highPrice: { bid: 9, ask: 11 },
                lowPrice: { bid: 9, ask: 11 },
                closePrice: { bid: 9, ask: 11 },
              },
            ],
          },
        };
      }
      return undefined;
    });

    const candles = await client.fetchOHLCV("BTC/USD", "1m", Date.UTC(2024, 0, 1), 2);
    expect(candles).toEqual([
      [Date.UTC(2024, 0, 1, 0, 0), 10, 10, 10, 10, 0],
      [Date.UTC(2024, 0, 1, 0, 1), 11, 15, 9, 13, 5],
    ]);
    const call = calls.find((c) => c.url.pathname === "/api/v1/prices/BTCUSD")!;
    expect(call.url.searchParams.get("resolution")).toBe("MINUTE");
    expect(call.url.searchParams.get("from")).toBe("2024-01-01T00:00:00");
    expect(call.url.searchParams.get("max")).toBe("2");
  });

  it("passe un ordre au marché et le considère exécuté", async () => {
    const { client, calls } = createClient((call) => {
      if (call.url.pathname === "/api/v1/positions" && call.method === "POST") {
        return { body: { dealReference: "o_ref" } };
      }
      if (call.url.pathname === "/api/v1/confirms/o_ref") {
        return { body: { dealStatus: "ACCEPTED", dealId: "deal-1", level: 100.5, size: 0.5 } };
      }
      return undefined;
    });

    const order = await client.createMarketOrder("BTC/USD", "buy", 0.5);
    expect(calls.find((c) => c.url.pathname === "/api/v1/positions")!.body).toEqual({
      epic: "BTCUSD",
      direction: "BUY",
      size: 0.5,
    });
    expect(order.id).toBe("deal-1");
    expect(order.status).toBe("closed");
    expect(order.filled).toBe(0.5);
    expect(order.average).toBe(100.5);

    const fetched = await client.fetchOrder("deal-1", "BTC/USD");
    expect(fetched.status).toBe("closed");
  });

  it("refuse de trader en mode hedging", async () => {
    const { client } = createClient((call) =>
      call.url.pathname === "/api/v1/accounts/preferences" ? { body: { hedgingMode: true } } : undefined,
    );
    await expect(client.createMarketOrder("BTC/USD", "buy", 1)).rejects.toBeInstanceOf(InvalidOrder);
  });

  it("signale un ordre refusé", async () => {
    const { client } = createClient((call) => {
      if (call.url.pathname === "/api/v1/workingorders" && call.method === "POST") {
        return { body: { dealReference: "o_bad" } };
      }
      if (call.url.pathname === "/api/v1/confirms/o_bad") {
        return { body: { dealStatus: "REJECTED", reason: "MINIMUM_ORDER_SIZE_ERROR" } };
      }
      return undefined;
    });
    await expect(client.createLimitOrder("BTC/USD", "buy", 0.001, 90)).rejects.toThrow(/MINIMUM_ORDER_SIZE_ERROR/);
  });

  it("suit un ordre limite : ouvert, puis exécuté", async () => {
    let working = true;
    const { client, calls } = createClient((call) => {
      if (call.url.pathname === "/api/v1/workingorders" && call.method === "POST") {
        return { body: { dealReference: "o_lim" } };
      }
      if (call.url.pathname === "/api/v1/confirms/o_lim") {
        return { body: { dealStatus: "ACCEPTED", dealId: "wo-1", level: 90, size: 1 } };
      }
      if (call.url.pathname === "/api/v1/workingorders" && call.method === "GET") {
        return {
          body: {
            workingOrders: working
              ? [
                  {
                    workingOrderData: {
                      dealId: "wo-1",
                      direction: "BUY",
                      epic: "BTCUSD",
                      orderSize: 1,
                      orderLevel: 90,
                      orderType: "LIMIT",
                      createdDateUTC: "2024-01-01T00:00:00.000",
                    },
                  },
                ]
              : [],
          },
        };
      }
      if (call.url.pathname === "/api/v1/history/activity") {
        return { body: { activities: [{ dealId: "wo-1", type: "WORKING_ORDER", status: "EXECUTED" }] } };
      }
      if (call.url.pathname === "/api/v1/positions" && call.method === "GET") {
        return {
          body: {
            positions: [
              {
                position: {
                  dealId: "pos-1",
                  workingOrderId: "wo-1",
                  level: 89.9,
                  size: 1,
                  createdDateUTC: "2024-01-01T01:00:00",
                },
              },
            ],
          },
        };
      }
      return undefined;
    });

    const placed = await client.createLimitOrder("BTC/USD", "buy", 1, 90);
    expect(placed.status).toBe("open");
    expect(calls.find((c) => c.url.pathname === "/api/v1/workingorders" && c.method === "POST")!.body).toEqual({
      epic: "BTCUSD",
      direction: "BUY",
      size: 1,
      level: 90,
      type: "LIMIT",
    });

    const open = await client.fetchOpenOrders("BTC/USD");
    expect(open.map((o) => o.id)).toEqual(["wo-1"]);
    expect(await client.fetchClosedOrders("BTC/USD")).toEqual([]);

    working = false;
    const closed = await client.fetchClosedOrders("BTC/USD");
    expect(closed).toHaveLength(1);
    expect(closed[0].status).toBe("closed");
    expect(closed[0].filled).toBe(1);
    expect(closed[0].average).toBe(89.9);
  });

  it("détecte un ordre limite annulé", async () => {
    const { client } = createClient((call) => {
      if (call.url.pathname === "/api/v1/workingorders" && call.method === "POST") {
        return { body: { dealReference: "o_c" } };
      }
      if (call.url.pathname === "/api/v1/confirms/o_c") {
        return { body: { dealStatus: "ACCEPTED", dealId: "wo-2" } };
      }
      if (call.url.pathname === "/api/v1/workingorders" && call.method === "GET") {
        return { body: { workingOrders: [] } };
      }
      if (call.url.pathname === "/api/v1/history/activity") {
        return { body: { activities: [{ dealId: "wo-2", type: "WORKING_ORDER", status: "CANCELLED" }] } };
      }
      return undefined;
    });

    await client.createLimitOrder("BTC/USD", "sell", 1, 120);
    const order = await client.fetchOrder("wo-2", "BTC/USD");
    expect(order.status).toBe("canceled");
  });

  it("calcule le solde, positions comprises", async () => {
    const { client } = createClient((call) => {
      if (call.url.pathname === "/api/v1/accounts") {
        return {
          body: { accounts: [{ currency: "USD", balance: { balance: 1000, available: 800 } }] },
        };
      }
      if (call.url.pathname === "/api/v1/positions") {
        return {
          body: { positions: [{ position: { direction: "BUY", size: 0.5 }, market: { epic: "BTCUSD" } }] },
        };
      }
      return undefined;
    });

    const balance = await client.fetchBalance();
    expect(balance.USD).toEqual({ free: 800, used: 200, total: 1000 });
    expect(balance.BTC).toEqual({ free: 0.5, used: 0, total: 0.5 });
  });
});

describe("capitalcom close()", () => {
  it("reste utilisable après close(), comme CCXT", async () => {
    const { client } = createClient((call) =>
      call.url.pathname === "/api/v1/markets/GOLD"
        ? { body: { instrument: { epic: "GOLD" }, snapshot: { bid: 10, offer: 12 } } }
        : undefined,
    );
    await client.close();
    const ticker = await client.fetchTicker("GOLD/USD");
    expect(ticker.last).toBe(11);
  });
});

describe("capitalcom fetchOHLCV : plages refusées", () => {
  const candle = (iso: string, v: number) => ({
    snapshotTimeUTC: iso,
    openPrice: { bid: v, ask: v },
    highPrice: { bid: v, ask: v },
    lowPrice: { bid: v, ask: v },
    closePrice: { bid: v, ask: v },
  });

  it("se rabat sur les dernières bougies si la plage est refusée", async () => {
    const since = Date.now() - 3 * 60_000;
    const iso = (t: number) => new Date(t).toISOString().slice(0, 19);
    const { client, calls } = createClient((call) => {
      if (call.url.pathname !== "/api/v1/prices/BTCUSD") return undefined;
      if (call.url.searchParams.get("from")) return { status: 400, body: { errorCode: "error.invalid.daterange" } };
      return {
        body: {
          prices: [candle(iso(since - 60_000), 1), candle(iso(since), 2), candle(iso(since + 60_000), 3)],
        },
      };
    });
    const candles = await client.fetchOHLCV("BTC/USD", "1m", Math.floor(since / 1000) * 1000);
    expect(candles.map((c) => c[1])).toEqual([2, 3]);
    expect(calls.filter((c) => c.url.pathname === "/api/v1/prices/BTCUSD")).toHaveLength(2);
  });

  it("renvoie une liste vide quand aucun prix n'existe", async () => {
    const { client } = createClient((call) =>
      call.url.pathname === "/api/v1/prices/BTCUSD"
        ? { status: 404, body: { errorCode: "error.prices.not-found" } }
        : undefined,
    );
    expect(await client.fetchOHLCV("BTC/USD", "1m", Date.now() - 10 * 60_000)).toEqual([]);
  });

  it("ne demande rien pour une bougie future", async () => {
    const { client, calls } = createClient(() => undefined);
    expect(await client.fetchOHLCV("BTC/USD", "1m", Date.now() + 60_000)).toEqual([]);
    expect(calls.some((c) => c.url.pathname.startsWith("/api/v1/prices"))).toBe(false);
  });
});

describe("roundToStep", () => {
  it("arrondit au pas de cotation", async () => {
    const { roundToStep } = await import("./capitalcom.js");
    expect(roundToStep(46906.57275 * 1.025, 0.01)).toBe(48079.24);
    expect(roundToStep(0.00225, 0.0001)).toBe(0.0023);
    expect(roundToStep(3572.444, undefined)).toBe(3572.444);
  });
});

describe("capitalcom : stop-loss garanti obligatoire", () => {
  it("ajoute un stop garanti quand le compte l'exige", async () => {
    const bodies: any[] = [];
    const { client } = createClient((call) => {
      if (call.url.pathname === "/api/v1/workingorders" && call.method === "POST") {
        bodies.push(call.body);
        if (!call.body.guaranteedStop) {
          return { status: 400, body: { errorCode: "error.vallidation.guaranteed-stop-loss.required" } };
        }
        return { body: { dealReference: "o_gsl" } };
      }
      if (call.url.pathname === "/api/v1/confirms/o_gsl" || call.url.pathname === "/api/v1/confirms/o_gsl2") {
        return { body: { dealStatus: "ACCEPTED", dealId: "wo-gsl" } };
      }
      return undefined;
    });

    const order = await client.createLimitOrder("BTC/USD", "buy", 0.01, 100);
    expect(order.status).toBe("open");
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toMatchObject({ guaranteedStop: true, stopDistance: 15 });

    // Ensuite, le stop est ajouté d'office (pas de nouvel échec).
    await client.createLimitOrder("BTC/USD", "buy", 0.01, 200);
    expect(bodies).toHaveLength(3);
    expect(bodies[2]).toMatchObject({ guaranteedStop: true, stopDistance: 30 });
  });
});

describe("capitalcom : prix d'exécution manquant", () => {
  it("récupère le prix de la position quand la confirmation ne le donne pas", async () => {
    const { client } = createClient((call) => {
      if (call.url.pathname === "/api/v1/positions" && call.method === "POST") return { body: { dealReference: "o_np" } };
      if (call.url.pathname === "/api/v1/confirms/o_np") {
        return { body: { dealStatus: "ACCEPTED", dealId: "d-np", affectedDeals: [{ dealId: "pos-np" }] } };
      }
      if (call.url.pathname === "/api/v1/positions/pos-np") return { body: { position: { level: 46900.5 } } };
      return undefined;
    });
    const order = await client.createMarketOrder("BTC/USD", "buy", 0.01);
    expect(order.average).toBe(46900.5);
  });
});
