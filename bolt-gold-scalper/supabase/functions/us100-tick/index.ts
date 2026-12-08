// Supabase Edge Function du bot Nasdaq 100 (projets Bolt.new connectés à Supabase).
// URL : https://<projet>.supabase.co/functions/v1/us100-tick
// Placer le dossier bots/ dans supabase/functions/_shared/bots/, à côté de _shared/gold/.
// Déployer sans vérification JWT : `supabase functions deploy us100-tick --no-verify-jwt`
// (la protection se fait par l'en-tête x-cron-secret).
import { runUs100Tick } from '../_shared/bots/us100.ts';

Deno.serve(async (req: Request) => {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return Response.json({ error: 'non autorisé' }, { status: 401 });
  }
  try {
    const report = await runUs100Tick(Deno.env.toObject());
    return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ status: 'error', error: (e as Error).message }, { status: 500 });
  }
});
