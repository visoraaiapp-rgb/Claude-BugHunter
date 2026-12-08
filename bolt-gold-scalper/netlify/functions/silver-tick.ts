// Netlify Function du bot argent (projets Bolt.new déployés sur Netlify).
// URL : https://<votre-site>.netlify.app/api/silver-tick
// Placer le dossier silver/ dans src/silver/, à côté de src/gold/.
import { runSilverTick } from '../../src/silver/runTick.ts';

export default async (req: Request) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return Response.json({ error: 'non autorisé' }, { status: 401 });
  }
  try {
    const report = await runSilverTick(process.env as Record<string, string | undefined>);
    return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ status: 'error', error: (e as Error).message }, { status: 500 });
  }
};

export const config = { path: '/api/silver-tick' };
