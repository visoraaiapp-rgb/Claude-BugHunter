// Netlify Function (projets Bolt.new déployés sur Netlify).
// URL : https://<votre-site>.netlify.app/api/gold-tick
// Placer le dossier gold/ dans src/gold/ du projet.
import { runGoldTick } from '../../src/gold/runTick.ts';

export default async (req: Request) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return Response.json({ error: 'non autorisé' }, { status: 401 });
  }
  try {
    const report = await runGoldTick(process.env as Record<string, string | undefined>);
    return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ status: 'error', error: (e as Error).message }, { status: 500 });
  }
};

export const config = { path: '/api/gold-tick' };
