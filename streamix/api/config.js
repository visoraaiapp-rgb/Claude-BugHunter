// GET /api/config : configuration publique du navigateur (aucun secret).
// La clé « anon » (ou publishable) Supabase est publique par conception : la sécurité repose sur les règles RLS.
import { env, json } from './_lib.js';

export function GET() {
  return json({
    supabaseUrl: env('SUPABASE_URL'),
    supabaseAnonKey: env('SUPABASE_ANON_KEY'),
    payments: !!(env('STRIPE_SECRET_KEY') && env('STRIPE_WEBHOOK_SECRET') && env('SUPABASE_SERVICE_ROLE_KEY')),
  }, 200, { 'Cache-Control': 'public, max-age=300' });
}
