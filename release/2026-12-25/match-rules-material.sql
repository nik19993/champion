-- Add the compact coach reference without changing existing library content.
-- Apply after deploying the matching bundled-material links (release 0.2.56).
begin;
set local lock_timeout = '5s';

insert into public.methodology_sections
  (title, description, sort_order, is_active, bundled_key)
select
  'Футбол для дітей 5–7 років',
  'Правила матчів для дітей 5–7 років: 13 країн, 22 джерела. Довідка для тренера, редакція від 25.12.2026.',
  coalesce((select max(sort_order) from public.methodology_sections), 0) + 10,
  true,
  'match-rules-5-7-20261225'
where not exists (
  select 1 from public.methodology_sections
  where bundled_key = 'match-rules-5-7-20261225'
)
on conflict (title) do nothing;

commit;
