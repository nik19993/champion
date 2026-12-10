# Verification 0.2.53 — coach identities and workspace refresh

Date: 2026-12-10 (Europe/Kyiv).

## Changes

- Canonical coach profiles: Кондзьолка Андрій Васильович; Сапрун Станіслав Теодозійович; Тригуба Віталій Вікторович. Location-timetable names and editor options retain the patronymic. Existing compact schedule labels retain their established format.
- Location reference timetable: school №5, Kids 2, Wednesday and Friday 19:00–20:00, Тригуба Віталій Вікторович. The user supplied 19:00; the one-hour duration follows the existing school №5 Kids sessions and was explicitly stated in the response. This adds reference rows, not dated calendar events.
- Both roles refresh their profile and accessible groups after browser/app return, focus, reconnect and the existing visible/online 15-second polling interval. Previously one-time roster, payment, uniform, inventory, methodology, export and selected management reads now refresh silently.
- Background group reads do not force `refreshSession()`. Administrator assurance is still checked; lost MFA requires confirmation again. No permissions, Auth accounts, passwords or assignments changed.
- List refreshes pause while modal forms or explicitly marked inline drafts are open. They also check this after asynchronous reads to avoid replacing a form opened during a request. Existing event-availability refresh is unaffected. Background failures retain previous data. Request sequences discard obsolete roster/payment/uniform/inventory/monthly-star responses. Coach roster signed photo URLs are reused for up to eight minutes within their ten-minute validity.

## Validation

- TypeScript, lint of changed production and new fixture files, and production build pass.
- 247 unit tests pass, including polling, hidden/offline suppression, coalesced triggers, error recovery and `pageshow` listener cleanup.
- `scripts/verify-workspace-refresh.mjs`: 40 actual-component browser checks with synthetic backend data: both roles; fresh roster on focus/pageshow/reconnect; profile update preserving search; protected unsaved player forms; payment updates; timer refresh; retained data after network failure; no repeated forced token refresh; MFA regression; widths 320/390/768/1280. No production credentials or writes.
- `scripts/verify-location-schedule.mjs`: 89 isolated PostgreSQL and browser checks, including full patronymics in editor choices, preserved timetable, CRUD, concurrency, RLS/MFA and mobile widths.
- Existing uniform (75) and announcement (26) browser checks pass.
- Isolated PostgreSQL correction check: 31 assertions for three exact identities, unrelated-profile preservation, all 21 prior timetable rows, the two added slots, replay without duplication and refusal to overwrite conflicting edits/ambiguous identities.

## Applied data correction

`20261210154705_correct_coach_names_and_school5.sql` was applied through the migration API and its filename matches the database ledger. Live readback verified the three exact full names, 21 original timetable IDs/times/groups retained, exactly two new Kids 2 rows, and unchanged events/players/assignments counts (316/650/74 at verification). There is no schema change or generated type change. Existing security advisories remain; this release does not claim a full security audit or recovery test.

Browser tests use actual React components with isolated synthetic clients. They do not impersonate a trainer or replace an authenticated production session.
