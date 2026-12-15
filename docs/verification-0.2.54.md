# Verification 0.2.54 — Kids tasks from the supplied handbook

Date: 2026-12-15 (Europe/Kyiv).

## Result

The 25 learning tasks in section 3 of the supplied “Футбол для дітей 5–7 років” handbook are added verbatim, with their four source categories. The dedicated `kids` catalogue is available to all active location Kids teams, including Kids 2; their existing U7 choices remain available. Location A/B/C, main U16/U17 and goalkeeper programmes retain their eligibility rules.

Kids planning accepts one task or two different tasks. The second picker is optional. Save, edit, reload, copy, monthly administrator group plan, event details, usage counts and operational report support both selections. Event documents can load from both selected tasks. The methodology programme displays the handbook categories without presenting the required legacy database phase/level values as a classification of these source tasks.

## Persistence and security

- `event_additional_tasks` has `event_id` as its primary key: at most one additional task. The original events-to-tasks FK remains unambiguous for older clients.
- RLS permits reading only through an accessible parent event. Authenticated clients have no direct write privileges on the new table.
- `save_kids_event` commits the parent and optional secondary atomically, validates role, active group/assignment, ownership, distinct choices and task eligibility, and requires MFA for administrators. The exposed wrapper is SECURITY INVOKER; the private implementation performs explicit authorization checks.
- Existing booking/audit/event-write triggers remain enabled. Stable draft idempotency keys prevent duplicate creates after a lost response; expected `updated_at` rejects stale edits. Null or mismatched acknowledgements cannot report a successful save.
- Existing inactive task selections remain readable/editable on their original training; new copies must use active eligible tasks.
- Application backup schema 1.9 includes the secondary-task table, bringing its table count to 52. TypeScript database types were regenerated from the live schema.

## Validation

- 252 unit tests pass, including both-task labels/IDs, exact RPC acknowledgements, access/scope, secondary material reads and backup coverage.
- 97 isolated PostgreSQL assertions: all 25 source tasks save/reopen, RLS/MFA/ownership/revocation, atomic rejection, booking conflicts, idempotent retry, stale edits, swapped task positions, historical selections, document links and preservation of old data.
- 45 actual-component browser assertions: Kids/Kids 2 scope, other groups excluded, optional second choice, exact selected pair after reload/copy, failed/malformed/lost responses, safe retry, removal, actual administrator plan and methodology; widths 320/390/768/1280, no uncaught errors. All traffic is intercepted; no real accounts or production test events.
- 78 existing curriculum browser assertions pass: 9 location trainings saved/reopened; U16/U17 remain separate.
- TypeScript, lint of changed/new code and production build pass. Repository-wide lint still reports the pre-existing group-deletion/training-register/keeper-script warnings and admin-calendar fixture immutability errors; this change does not modify those unrelated files.

## Live migration verification

`20261215192831_kids_catalog_and_two_tasks.sql` was applied through the migration API; its filename matches the live ledger. Readback confirms exactly 25 source tasks added (667 → 692), all 373 event rows unchanged by content fingerprint, and every previous catalogue row unchanged by content fingerprint. No production trainings were created for verification. The additional-task table is empty immediately after rollout.

Live RLS is enabled; anonymous RPC execution and direct authenticated table writes are denied. Security/performance/health advisories retain the prior counts: leaked-password protection 1, authenticated public SECURITY DEFINER functions 14, multiple permissive policies 55. This release does not claim a full security audit or restore exercise.
