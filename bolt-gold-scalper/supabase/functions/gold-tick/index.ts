// Supabase Edge Function (projets Bolt.new connectés à Supabase).
// URL : https://<projet>.supabase.co/functions/v1/gold-tick
// Placer le dossier gold/ dans supabase/functions/_shared/gold/.
// Déployer sans vérification JWT : `supabase functions deploy gold-tick --no-verify-jwt`
// (la protection se fait par l'en-tête x-cron-secret).
import { runGoldTick } from '../_shared/gold/runTick.ts';

Deno.serve(async (req: Request) => {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return Response.json({ error: 'non autorisé' }, { status: 401 });
  }
  try {
    const report = await runGoldTick(Deno.env.toObject());
    return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ status: 'error', error: (e as Error).message }, { status: 500 });
  }
});
