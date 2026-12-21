// MODE DÉMO : faux client Roblox en mémoire, même interface que lib/roblox.js.
// Utilisé quand ROBLOX_API_KEY / UNIVERSE_ID sont absents. Toutes les données
// sont inventées et le disent dans l'interface.
'use strict';

function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createMockClient({ dataStore, adminDataStore, gameConfig }) {
  const rand = rng(20261221);
  const stores = { [dataStore]: new Map(), [adminDataStore]: new Map() };
  const restrictions = new Map();
  const published = [];

  const NAMES = ['NuggetKing', 'CrispyLeo', 'SauceBoss', 'MayoMaster', 'FryThief', 'LunaGold', 'NinjaNug', 'TitanTom',
    'BBQ_Queen', 'PixelPaul', 'GlitchGabi', 'KetchupKid', 'Nugzilla', 'SneakyEmma', 'RoyalRayan', 'CosmoChloe'];
  const users = NAMES.map((name, i) => ({
    id: String(1500000000 + i * 7919),
    name,
    displayName: name.replace(/_/g, ' '),
    created: new Date(Date.UTC(2019 + (i % 6), i % 12, 3 + i)).toISOString(),
    isBanned: false,
  }));

  // Sauvegardes de joueurs
  const nuggets = gameConfig.nuggets;
  const muts = gameConfig.mutations;
  users.forEach((usr, i) => {
    const slots = {};
    const n = 4 + Math.floor(rand() * 9);
    for (let s = 1; s <= n; s++) {
      const tier = Math.min(nuggets.length - 1, Math.floor(rand() ** 2.2 * nuggets.length));
      const mut = rand() < 0.2 ? muts[1 + Math.floor(rand() * (muts.length - 1))].id : 'None';
      slots[String(s)] = { Id: nuggets[tier].id, Mut: mut };
    }
    stores[dataStore].set(`u_${usr.id}`, {
      Cash: Math.floor(10 ** (2 + rand() * 6)),
      Rebirths: Math.floor(rand() * 6),
      Nuggets: slots,
      Lang: i % 3 === 0 ? 'en' : 'fr',
    });
  });

  // Statistiques des 30 derniers jours (clés day-YYYY-MM-DD, comme StatsService)
  const today = new Date();
  for (let d = 29; d >= 0; d--) {
    const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - d));
    const growth = 1 + (29 - d) * 0.06;
    const weekend = [0, 6].includes(date.getUTCDay()) ? 1.35 : 1;
    const joins = Math.round((900 + rand() * 260) * growth * weekend);
    stores[adminDataStore].set(`day-${date.toISOString().slice(0, 10)}`, {
      joins,
      newPlayers: Math.round(joins * (0.38 + rand() * 0.1)),
      purchases: Math.round(joins * (6 + rand() * 3)),
      steals: Math.round(joins * (1.4 + rand() * 0.8)),
      rebirths: Math.round(joins * (0.05 + rand() * 0.04)),
      robux: Math.round(joins * (2.2 + rand() * 1.6)),
      clubJoins: Math.round(joins * (0.004 + rand() * 0.004)),
    });
  }

  // Abonnés Nugget Club
  const members = {};
  const nowS = Math.floor(Date.now() / 1000);
  for (let i = 0; i < 46; i++) {
    const id = i < users.length ? users[i].id : String(2100000000 + i * 104729);
    if (i < users.length && i % 3 === 1) continue;
    const since = nowS - Math.floor(rand() * 60 * 86400);
    members[id] = { since, renewing: rand() > 0.12, seen: nowS - Math.floor(rand() * 4 * 86400) };
  }
  stores[adminDataStore].set('club', { members });
  stores[adminDataStore].set('live', { mult: 1, untilTs: 0 });

  const clone = (v) => (v == null ? null : JSON.parse(JSON.stringify(v)));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  return {
    demo: true,
    dataStore, adminDataStore,
    published,
    async getEntry(store, key) { await wait(40); return clone((stores[store] || new Map()).get(key)); },
    async setEntry(store, key, value) {
      await wait(40);
      if (!stores[store]) stores[store] = new Map();
      stores[store].set(key, clone(value));
    },
    async publish(message) { await wait(30); published.push({ at: Date.now(), message }); },
    async getRestriction(userId) { return restrictions.get(String(userId)) || { active: false }; },
    async setRestriction(userId, opts) {
      const r = opts.active
        ? { active: true, duration: opts.durationSeconds ? `${opts.durationSeconds}s` : undefined, startTime: new Date().toISOString(), privateReason: opts.privateReason, displayReason: opts.displayReason }
        : { active: false };
      restrictions.set(String(userId), r);
      return { gameJoinRestriction: r };
    },
    async findUser(q) {
      q = String(q).trim().toLowerCase();
      return clone(users.find((x) => x.id === q || x.name.toLowerCase() === q || x.name.toLowerCase().startsWith(q)) || null);
    },
    async avatars() { return {}; },
    async usernames(ids) {
      const out = {};
      for (const id of ids) {
        const usr = users.find((x) => x.id === String(id));
        out[id] = usr ? { name: usr.name, displayName: usr.displayName } : { name: `Joueur${String(id).slice(-4)}`, displayName: `Joueur ${String(id).slice(-4)}` };
      }
      return out;
    },
    async gameInfo() {
      return { name: 'Steal a Nugget', playing: 312 + Math.floor(rand() * 40), visits: 48213, favorites: 2954, upVotes: 1873, downVotes: 214, rootPlaceId: 0 };
    },
    suggestions: () => users.slice(0, 6).map((x) => x.name),
  };
}

module.exports = { createMockClient };
