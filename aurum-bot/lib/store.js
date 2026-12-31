// Stockage de l'état du robot.
//  - FileStore : un fichier JSON (développement local).
//  - SupabaseStore : une ligne JSON dans Supabase, lue / écrite par des fonctions protégées par
//    un secret (AURUM_DB_SECRET), avec un verrou pour qu'un seul cycle s'exécute à la fois.

import fs from 'node:fs';
import path from 'node:path';

export class FileStore {
  constructor(file) {
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.locked = null;
  }
  async load() {
    try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return null; }
  }
  async save(data) { fs.writeFileSync(this.file, JSON.stringify(data)); }
  async lock(owner, ms) {
    if (this.locked && this.locked.until > Date.now() && this.locked.owner !== owner) return false;
    this.locked = { owner, until: Date.now() + ms };
    return true;
  }
  async unlock(owner) { if (this.locked?.owner === owner) this.locked = null; }
}

export class SupabaseStore {
  constructor({ url, key, secret, id = 'main', fetchImpl = globalThis.fetch }) {
    this.url = url.replace(/\/$/, '');
    this.key = key;
    this.secret = secret;
    this.id = id;
    this.fetch = fetchImpl;
  }
  async rpc(fn, args) {
    const r = await this.fetch(`${this.url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: this.key, Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_secret: this.secret, p_id: this.id, ...args }),
      signal: AbortSignal.timeout(10000),
    });
    const t = await r.text();
    if (!r.ok) throw new Error(`Supabase ${fn} → ${r.status} : ${t.slice(0, 160)}`);
    return t ? JSON.parse(t) : null;
  }
  async load() { return this.rpc('aurum_x4_get', {}); }
  async save(data) { await this.rpc('aurum_x4_put', { p_data: data }); }
  async lock(owner, ms) { return (await this.rpc('aurum_x4_lock', { p_owner: owner, p_ms: ms })) === true; }
  async unlock(owner) { await this.rpc('aurum_x4_unlock', { p_owner: owner }); }
}

export function storeFromEnv(env, fallbackFile) {
  if (env.SUPABASE_URL && env.SUPABASE_KEY && env.AURUM_DB_SECRET) {
    return new SupabaseStore({ url: env.SUPABASE_URL, key: env.SUPABASE_KEY, secret: env.AURUM_DB_SECRET, id: env.AURUM_STATE_ID || 'main' });
  }
  return new FileStore(fallbackFile);
}
