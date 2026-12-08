// Netlify Function du bot DAX (projets Bolt.new déployés sur Netlify).
// URL : https://<votre-site>.netlify.app/api/dax-tick
// Placer le dossier dax/ dans src/dax/, à côté de src/gold/.
import { runDaxTick } from '../../src/dax/runTick.ts';

export default async (req: Request) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return Response.json({ error: 'non autorisé' }, { status: 401 });
  }
  try {
    const report = await runDaxTick(process.env as Record<string, string | undefined>);
    return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ status: 'error', error: (e as Error).message }, { status: 500 });
  }
};

export const config = { path: '/api/dax-tick' };
