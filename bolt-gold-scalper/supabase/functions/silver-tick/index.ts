// Supabase Edge Function du bot argent (projets Bolt.new connectés à Supabase).
// URL : https://<projet>.supabase.co/functions/v1/silver-tick
// Placer le dossier silver/ dans supabase/functions/_shared/silver/, à côté de _shared/gold/.
// Déployer sans vérification JWT : `supabase functions deploy silver-tick --no-verify-jwt`
// (la protection se fait par l'en-tête x-cron-secret).
import { runSilverTick } from '../_shared/silver/runTick.ts';

Deno.serve(async (req: Request) => {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return Response.json({ error: 'non autorisé' }, { status: 401 });
  }
  try {
    const report = await runSilverTick(Deno.env.toObject());
    return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ status: 'error', error: (e as Error).message }, { status: 500 });
  }
});
