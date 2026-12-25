-- Run as postgres after adding organizer_url and organizer_cron_token to Vault.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.schedule('organizer-web-push', '* * * * *', $job$
  select net.http_post(
    url := rtrim(u.decrypted_secret, '/') || '/functions/v1/reminders',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || t.decrypted_secret),
    body := '{}'::jsonb
  )
  from vault.decrypted_secrets u, vault.decrypted_secrets t
  where u.name = 'organizer_url' and t.name = 'organizer_cron_token'
    and exists (select 1 from organizer_private.due_deliveries());
$job$);
