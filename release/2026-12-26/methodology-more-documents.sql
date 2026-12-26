-- Extend the existing section description to cover its four bundled PDFs.
-- Preserve a description edited separately by an administrator.
begin;
set local lock_timeout = '5s';

update public.methodology_sections
set description = 'Правила матчів для дітей 5–7 років (13 країн, 22 джерела), пам’ятка тренерові, безпечне середовище у дитячому футболі та 50 практичних ситуацій для тренерів.'
where id = 'd2a87cce-5e5b-49f4-9d32-73a79a8ea11b'
  and bundled_key = 'match-rules-5-7-20261225'
  and description in (
    'Правила матчів для дітей 5–7 років: 13 країн, 22 джерела. Довідка для тренера, редакція від 25.12.2026.',
    'Правила матчів для дітей 5–7 років (13 країн, 22 джерела), пам’ятка тренерові, безпечне середовище у дитячому футболі та 50 практичних ситуацій для тренерів.'
  );

commit;
