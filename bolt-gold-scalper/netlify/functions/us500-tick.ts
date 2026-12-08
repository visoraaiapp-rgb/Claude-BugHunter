// Netlify Function du bot S&P 500 (projets Bolt.new déployés sur Netlify).
// URL : https://<votre-site>.netlify.app/api/us500-tick
// Placer le dossier bots/ dans src/bots/, à côté de src/gold/.
import { runUs500Tick } from '../../src/bots/us500.ts';

export default async (req: Request) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return Response.json({ error: 'non autorisé' }, { status: 401 });
  }
  try {
    const report = await runUs500Tick(process.env as Record<string, string | undefined>);
    return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ status: 'error', error: (e as Error).message }, { status: 500 });
  }
};

export const config = { path: '/api/us500-tick' };
