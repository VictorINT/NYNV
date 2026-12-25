import webPush from 'npm:web-push@3.6.7';
import { accepts, database, reply } from '../_shared/server.ts';

const clock = new Intl.DateTimeFormat('ro-RO', {
  timeZone: 'Europe/Bucharest', hour: '2-digit', minute: '2-digit',
});

Deno.serve(async (request) => {
  if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  if (!accepts(request, 'ORGANIZER_CRON_TOKEN')) return reply({ error: 'Unauthorized' }, 401);

  const appUrl = Deno.env.get('ORGANIZER_APP_URL');
  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY');
  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY');
  const subject = Deno.env.get('VAPID_SUBJECT');
  if (!appUrl || !publicKey || !privateKey || !subject) return reply({ error: 'Push is not configured' }, 503);

  const db = database();
  const { data: claims, error } = await db.rpc('organizer_claim_reminders');
  if (error) return reply({ error: 'Could not claim reminders' }, 500);

  const results = await Promise.allSettled(claims.map(async (claim: {
    entry_id: string; subscription_id: string; revision: number; attempt: number;
  }) => {
    const job = {
      entry: claim.entry_id, device: claim.subscription_id, version: claim.revision, lease: claim.attempt,
    };
    const { data, error: targetError } = await db.rpc('organizer_reminder_target', job);
    if (targetError) throw targetError;
    if (!data) return;
    const link = new URL(appUrl);
    link.hash = `intrare/${data.id}`;
    const ttl = Math.max(0, Math.ceil((Date.parse(data.starts_at) + 60_000 - Date.now()) / 1000));
    if (!ttl) return;
    let outcome = 'sent';
    try {
      await webPush.sendNotification({ endpoint: data.endpoint, keys: data.keys }, JSON.stringify({
        title: data.title, body: `Începe la ${clock.format(new Date(data.starts_at))}`,
        url: link.href, tag: data.id,
      }), { vapidDetails: { subject, publicKey, privateKey }, TTL: ttl, timeout: 8000, urgency: 'high' });
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) outcome = 'expired';
      else if (status === 400 || status === 413) outcome = 'failed';
      else throw error;
    }
    const { error: finishError } = await db.rpc('organizer_finish_reminder', { ...job, outcome });
    if (finishError) throw finishError;
  }));
  return reply({ claimed: claims.length, retry: results.filter((result) => result.status === 'rejected').length });
});
