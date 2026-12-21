// Authentification admin : mot de passe haché (scrypt), session signée (HMAC),
// limitation des tentatives de connexion. Aucune dépendance externe.
'use strict';
const crypto = require('node:crypto');

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 h
const COOKIE = 'san_session';

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const [algo, saltHex, keyHex] = stored.split('$');
  if (algo !== 'scrypt' || !saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const got = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length, { N: 16384, r: 8, p: 1 });
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}

function safeEqualStr(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function createAuth({ username, passwordHash, secret, secure }) {
  const sign = (payload) => crypto.createHmac('sha256', secret).update(payload).digest('base64url');

  function issue(user) {
    const body = Buffer.from(JSON.stringify({ u: user, exp: Date.now() + SESSION_TTL_MS, n: crypto.randomBytes(8).toString('hex') })).toString('base64url');
    const token = `${body}.${sign(body)}`;
    const flags = ['Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${SESSION_TTL_MS / 1000}`];
    if (secure) flags.push('Secure');
    return `${COOKIE}=${token}; ${flags.join('; ')}`;
  }

  function clear() {
    return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`;
  }

  function read(req) {
    const raw = req.headers.cookie || '';
    const m = raw.split(/;\s*/).find((c) => c.startsWith(COOKIE + '='));
    if (!m) return null;
    const token = m.slice(COOKIE.length + 1);
    const [body, sig] = token.split('.');
    if (!body || !sig || !safeEqualStr(sig, sign(body))) return null;
    try {
      const data = JSON.parse(Buffer.from(body, 'base64url').toString());
      if (typeof data.exp !== 'number' || data.exp < Date.now()) return null;
      return { user: data.u };
    } catch {
      return null;
    }
  }

  // Anti brute-force : 5 essais ratés par IP sur 15 min, puis blocage 15 min.
  const attempts = new Map();
  function limited(ip) {
    const a = attempts.get(ip);
    return a && a.blockedUntil > Date.now();
  }
  function fail(ip) {
    const now = Date.now();
    const a = attempts.get(ip) || { count: 0, first: now, blockedUntil: 0 };
    if (now - a.first > 15 * 60 * 1000) { a.count = 0; a.first = now; }
    a.count += 1;
    if (a.count >= 5) a.blockedUntil = now + 15 * 60 * 1000;
    attempts.set(ip, a);
  }

  function login(ip, user, password) {
    if (limited(ip)) return { ok: false, status: 429, error: 'Trop de tentatives. Réessaie dans 15 minutes.' };
    const okUser = safeEqualStr(user || '', username);
    const okPass = verifyPassword(password || '', passwordHash);
    if (!(okUser && okPass)) {
      fail(ip);
      return { ok: false, status: 401, error: 'Identifiant ou mot de passe incorrect.' };
    }
    attempts.delete(ip);
    return { ok: true, cookie: issue(username) };
  }

  return { login, read, clear };
}

module.exports = { hashPassword, verifyPassword, createAuth };
