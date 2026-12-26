# Verification 0.2.57 — three additional coach documents

Date: 2026-12-26 (Europe/Kyiv).

## Placement and files

Added three PDFs to the existing **Футбол для дітей 5–7 років** section.
The previous match-rules reference remains the first of four document links.
Both coach methodology and administrator material management use the same
bundled-file list. The section's description covers the additional titles
so the existing search can find the handbook, safeguarding and case book.

| Document | Pages | PDF bytes | SHA-256 |
| --- | ---: | ---: | --- |
| Футбол для дітей 5–7 років. Пам’ятка тренерові | 9 | 477113 | 893b78745e6115030b9f5db27d8c7b4f5d39e932384fdb568bdad274992fef04 |
| Безпечне середовище у дитячому футболі | 5 | 152412 | 27e79219d9a64f6cad9e40dd75f75972cab97b2dcebaab222104accf85812dd0 |
| 50 практичних ситуацій для тренерів | 10 | 102275 | 8d293c85d8a62f01361cbd65e5f98e13b9254295c66c440ef0ebcea9e7e9e8ed |

The uploaded handbook PDF was optimized losslessly. The two uploaded DOCX
files were converted with their existing content and pagination, then their
PDFs were optimized losslessly. No source document was overwritten.
Every page was visually reviewed. Text, hyperlinks and rendered pixels are
identical before and after PDF optimization; all DOCX body words remain in
the converted PDFs. New files total 731800 bytes and load only when opened.

## Verification

- TypeScript, ESLint for the changed component and the production build pass.
- All 253 existing unit tests pass.
- 41 browser checks pass using actual coach/admin components and synthetic
  data: all four correct links, search, hide/show, page reload, retained
  tactics links, no browser errors and widths 320/390/768/1280.
- All three production-export PDFs are byte-identical to the verified assets.
- The guarded description update is recorded in
  `release/2026-12-26/methodology-more-documents.sql`. It preserves separately
  edited descriptions and does not modify permissions or other club data.
