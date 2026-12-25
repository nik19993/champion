# Verification 0.2.55 — separate Kids and U7 task catalogues

Date: 2026-12-25 (Europe/Kyiv).

## Behaviour

Kids and Kids 2 planning and methodology now use only the 25 active handbook tasks with `audience = 'kids'`. The optional second picker uses the same catalogue. The U7 phase/level programme is omitted from Kids methodology. Main U7, the existing U7 planning alias for U6 and location A retain their U7 choices; other age and goalkeeper programmes retain their previous rules.

The backend helper now accepts only active Kids tasks, and the location read policy excludes field tasks for the internal `Junior` category. Existing historical-task policies and unchanged-selection exceptions in the atomic save API preserve old primary/secondary U7 selections on their original events. Copying a historical U7 event requires choosing a current Kids task. No task, event, material or history row is deleted or rewritten.

## Verification

- 253 unit tests pass, including new Kids/U7 isolation coverage and the existing age-range rules.
- 108 isolated PostgreSQL checks pass: exact handbook source, new U7 primary/secondary rejection, unchanged main U7 access, historical U7 primary/secondary reads and edits, one/two-task persistence, idempotency, concurrency, booking rollback, RLS/MFA and document access.
- 56 actual-component browser checks pass: exactly 25 choices in Kids/Kids 2, no U7 in either new picker or methodology, save/reload/copy, historical U7 display, copied U7 cleared before a new save, both-task administrator display and mobile widths 320/390/768/1280.
- 78 existing curriculum browser checks pass, including location A/B/C and separate U16/U17 programmes; nine synthetic trainings saved/reopened.
- TypeScript, lint of changed code and production build pass. Database/browser checks use synthetic data and no production coach sessions or test events.

## Applied migration

`20261225095550_kids_catalog_only.sql` was applied using the migration API and its filename matches the live ledger. Only the helper body and an existing read policy changed; no API signatures or generated database types changed.

Live readback: 25 eligible Kids tasks, zero eligible U7 tasks for new Kids saves, all 16 U7 tasks remain active. All 692 task rows and all 427 event rows retain their previous content fingerprints. Twelve historical Kids events using U7 remain present. The optional-task relation also retains its previous fingerprint.

Security/performance/health check coverage remains complete. Prior advisory counts remain 1/14/55 (leaked-password protection/public authenticated SECURITY DEFINER functions/multiple permissive policies); this change introduces no new advisory category or increase. This is a scoped catalogue change, not a full security audit.
