-- Jadwal sinkron paket MU Travel: 05.00, 11.00, 17.00, 23.00 WIB
-- (22.00, 04.00, 10.00, 16.00 UTC). Jalankan sekali di SQL Editor.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('sinkron-paket-mu')
where exists (select 1 from cron.job where jobname = 'sinkron-paket-mu');

select cron.schedule(
  'sinkron-paket-mu',
  '0 22,4,10,16 * * *',
  $$
  select net.http_post(
    url := 'https://aujflheexzvaitzhkmcd.supabase.co/functions/v1/sinkron-paket',
    headers := '{"Content-Type":"application/json","Authorization":"Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF1amZsaGVleHp2YWl0emhrbWNkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcwODI5NjQsImV4cCI6MjExMjY1ODk2NH0.QLSU-IWSa9bWTvyFuSF1whhXUSxWjJ-zOhHbGkG3Bb4"}'::jsonb,
    body := '{}'::jsonb
  );
  $$
);

select jobname, schedule, active from cron.job where jobname = 'sinkron-paket-mu';
