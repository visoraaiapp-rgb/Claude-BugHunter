// Client Roblox : Open Cloud (DataStore, MessagingService, restrictions)
// + API publiques (utilisateurs, avatars, stats de l'expérience).
'use strict';
const crypto = require('node:crypto');

class RobloxError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

function createRobloxClient({ apiKey, universeId, dataStore, adminDataStore, topic }) {
  const OC = 'https://apis.roblox.com';
  const u = encodeURIComponent(universeId);

  async function call(url, { method = 'GET', body, headers = {}, auth = true, raw = false } = {}) {
    const h = { ...headers };
    if (auth) h['x-api-key'] = apiKey;
    if (body !== undefined && !h['content-type']) h['content-type'] = 'application/json';
    const res = await fetch(url, { method, headers: h, body, signal: AbortSignal.timeout(10000) });
    const text = await res.text();
    if (!res.ok) {
      const err = new RobloxError(`Roblox ${method} ${new URL(url).pathname} → ${res.status}`, res.status, text.slice(0, 400));
      throw err;
    }
    if (raw) return text;
    return text ? JSON.parse(text) : null;
  }

  // ---- DataStore (Open Cloud v1) ---------------------------------------------
  const entryUrl = (store, key) =>
    `${OC}/datastores/v1/universes/${u}/standard-datastores/datastore/entries/entry?datastoreName=${encodeURIComponent(store)}&entryKey=${encodeURIComponent(key)}`;

  async function getEntry(store, key) {
    try {
      return JSON.parse(await call(entryUrl(store, key), { raw: true }));
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  }

  async function setEntry(store, key, value, userIds) {
    const body = JSON.stringify(value);
    const headers = { 'content-md5': crypto.createHash('md5').update(body).digest('base64') };
    if (userIds) headers['roblox-entry-userids'] = JSON.stringify(userIds);
    await call(entryUrl(store, key), { method: 'POST', body, headers });
  }

  // ---- MessagingService --------------------------------------------------------
  async function publish(message) {
    const json = JSON.stringify(message);
    if (json.length > 1000) throw new RobloxError('Message trop long (1 Ko max)', 400);
    await call(`${OC}/messaging-service/v1/universes/${u}/topics/${encodeURIComponent(topic)}`, {
      method: 'POST',
      body: JSON.stringify({ message: json }),
    });
  }

  // ---- Restrictions (bannissements) -------------------------------------------
  const restrictUrl = (userId) => `${OC}/cloud/v2/universes/${u}/user-restrictions/${encodeURIComponent(userId)}`;

  async function getRestriction(userId) {
    try {
      const r = await call(restrictUrl(userId));
      return r && r.gameJoinRestriction ? r.gameJoinRestriction : { active: false };
    } catch (e) {
      if (e.status === 404) return { active: false };
      throw e;
    }
  }

  async function setRestriction(userId, { active, durationSeconds, privateReason, displayReason }) {
    const gameJoinRestriction = active
      ? {
          active: true,
          privateReason: String(privateReason || '').slice(0, 1000),
          displayReason: String(displayReason || '').slice(0, 400),
          excludeAltAccounts: false,
          ...(durationSeconds ? { duration: `${Math.floor(durationSeconds)}s` } : {}),
        }
      : { active: false };
    return call(`${restrictUrl(userId)}?updateMask=gameJoinRestriction`, {
      method: 'PATCH',
      body: JSON.stringify({ gameJoinRestriction }),
    });
  }

  // ---- API publiques ------------------------------------------------------------
  async function findUser(q) {
    q = String(q).trim();
    let id;
    if (/^\d{1,19}$/.test(q)) id = q;
    else {
      const r = await call('https://users.roblox.com/v1/usernames/users', {
        method: 'POST', auth: false,
        body: JSON.stringify({ usernames: [q], excludeBannedUsers: false }),
      });
      if (!r.data || !r.data.length) return null;
      id = String(r.data[0].id);
    }
    try {
      const user = await call(`https://users.roblox.com/v1/users/${id}`, { auth: false });
      return { id: String(user.id), name: user.name, displayName: user.displayName, created: user.created, isBanned: user.isBanned };
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  }

  async function avatars(ids) {
    if (!ids.length) return {};
    const r = await call(`https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${ids.join(',')}&size=150x150&format=Png&isCircular=false`, { auth: false });
    const out = {};
    for (const t of r.data || []) if (t.state === 'Completed') out[t.targetId] = t.imageUrl;
    return out;
  }

  async function usernames(ids) {
    if (!ids.length) return {};
    const r = await call('https://users.roblox.com/v1/users', {
      method: 'POST', auth: false, body: JSON.stringify({ userIds: ids.map(Number), excludeBannedUsers: false }),
    });
    const out = {};
    for (const x of r.data || []) out[x.id] = { name: x.name, displayName: x.displayName };
    return out;
  }

  async function gameInfo() {
    const [g, v] = await Promise.all([
      call(`https://games.roblox.com/v1/games?universeIds=${u}`, { auth: false }),
      call(`https://games.roblox.com/v1/games/votes?universeIds=${u}`, { auth: false }).catch(() => ({ data: [] })),
    ]);
    const game = (g.data || [])[0] || {};
    const votes = (v.data || [])[0] || {};
    return {
      name: game.name || 'Steal a Nugget',
      playing: game.playing || 0,
      visits: game.visits || 0,
      favorites: game.favoritedCount || 0,
      upVotes: votes.upVotes || 0,
      downVotes: votes.downVotes || 0,
      rootPlaceId: game.rootPlaceId,
    };
  }

  return {
    demo: false,
    dataStore, adminDataStore,
    getEntry, setEntry, publish, getRestriction, setRestriction,
    findUser, avatars, usernames, gameInfo,
  };
}

module.exports = { createRobloxClient, RobloxError };
