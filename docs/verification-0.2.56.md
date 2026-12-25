# Verification 0.2.56 — compact reference for matches at ages 5–7

Date: 2026-12-25 (Europe/Kyiv).

## Content and placement

Added the approved reference covering 13 countries and 22 sources as
`public/materials/Champion_Match_Rules_5-7_20261225.pdf`.
The coach path is **Методика → Матеріали → Футбол для дітей 5–7 років**.
Administrators can open the same PDF in **Керування → Методичні матеріали**
and use the existing section editing and hide/show controls.

Both roles use one bundled-material link component. The existing tactics PDF
and Word links retain their original URLs and download behaviour.
The content insertion is recorded in
`release/2026-12-25/match-rules-material.sql`; it adds one section without
rewriting existing sections or materials. No schema, RLS, authentication,
training tasks, groups, schedules or other operational data are changed.

## File verification

- Approved source DOCX SHA-256:
  `6eea5f355524d4547a0afd0aae68845d8c077b08645a769e7f902ebda4cc774b`.
- Original PDF: 328,764 bytes. Compact PDF: 161,630 bytes (50.8% smaller).
- Compact PDF SHA-256:
  `fc8702917a6f9db6ef8c1cd217f102a1ebdd2b7e6075b49015c2a2cef46b74f0`.
- All 10 pages retain identical extracted text, hyperlink destinations/order
  and rendered pixels at 72 dpi. All pages had already passed visual review.
- The production static export contains the same 161,630-byte PDF.

## Application verification

- TypeScript and ESLint for all three changed components pass.
- All 253 existing unit tests pass.
- The production build passes.
- 21 browser checks using the actual coach and administrator components pass:
  a single correct PDF link in each role, retained tactics links, description
  search, hide/show, page reload, no incorrect empty-material message, no
  browser errors and no horizontal overflow at 320/390/768/1280 pixels.
- Browser checks use synthetic data and intercepted requests only; no real
  accounts or coach sessions are used.
