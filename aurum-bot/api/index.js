// Fonction Vercel : toute l'API AURUM X4 (/api/*), réécrite ici par vercel.json.
import { createApp } from '../lib/app.js';
import { storeFromEnv } from '../lib/store.js';

const env = process.env;
if (!(env.SUPABASE_URL && env.SUPABASE_KEY && env.AURUM_DB_SECRET)) console.warn('AURUM X4 : stockage Supabase non configuré, état en /tmp (perdu entre deux exécutions).');
const app = createApp({ env, store: storeFromEnv(env, '/tmp/aurum-x4/state.json') });

export default function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  const sub = url.searchParams.get('route');
  return app.handle(req, res, sub !== null ? `/api/${sub}` : undefined);
}
