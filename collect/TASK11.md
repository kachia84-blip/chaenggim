# Task 11 — home: "겨울방학 · {child}와 갈 곳" section and "12월에 끝나는 것" checklist (mockup A, shown inline)

Read SPEC.md first (paper neutrals, one navy accent, dashed dividers, weights 400/500, emoji only from data, no
exclamation marks, sentence-style Korean). Write all UI text in Korean.
Edit only app.js, style.css, sw.js. Do not touch data/, collect/, SPEC.md, 진행상황.md, .git. Do not commit.
Change only what this needs; do not reformat or "improve" other code.

## 0. `familyFit` fix: "예비"
Targets like "어린이((예비)초4~6학년)" mean NEXT school year's grade. In `familyFit`, when the text contains /예비/,
compare the child's grade + 1 (still ≤ 12) against the grade range. Everything else unchanged.

## 1. Winter-vacation section (home, between the "방금 열림 · 자리 있음" section and the day groups)
- Season: show only from 11-15 to 02-15 (Korean date), and only when `profile.childBirthYears` has a child whose
  `childGrade` is 1..9.
- Pool: ALL upcoming events (`upcomingEvents(today)`), Seoul-wide — ignore the near-district filter and `homeShowAll`.
  Keep items where `familyFit(item, profile, today).child` is set AND
  (title or target matches /방학|캠프|겨울\s*학교/ OR the event starts between 12-22 and 02-28 of this season)
  AND the application is still possible or opens later (`applyOpen(item, today, now)` or
  `applicationStartsLater(item.applyOpening, today, now)`), or the item has no application dates at all and has not ended.
- Sort: opens-later items first (soonest opening), then open ones by start day.
- Section label: "겨울방학 · {label}와 갈 곳" using the first fitting child's `gradeLabel` and the 와/과 rule already in
  `childFitText` (factor the particle choice into a small helper and reuse it). Show 3 rows with `homeEventRow`
  (status: `homeOpeningStatus` when it opens later, else `homeDayStatus`). Exclude items already shown in the sections
  above it. Items shown here must not repeat in the day groups below.
- When more qualify: a quiet link "방학 프로그램 N건 모두 보기" → sets `eventFilter = "vacation"`, `eventCategory = "전체"`,
  `eventQuery = ""`, region to 전국 (`["", ""]`), the 우리 가족 toggle ON, and goes to #events.
- 공연 tab: add condition chip "방학" (key `vacation`), shown only in the season and when such a child exists (or when
  selected). `eventMatches` for `vacation` uses the same keyword/window rule (child fit is enforced by the 우리 가족 toggle).

## 2. "12월에 끝나는 것" checklist (home, at the top of `.home-extras`, before "그 밖에 챙길 것")
- Data: `./data/yearend.json` (already written). Item: `{ id, emoji, title, note, from: "MM-DD", until: "MM-DD", who, url? }`.
  Load it like the other data keys (add "yearend" to `dataKeys`, allowMissing true, and to the sw.js json list
  `jsonFiles` so it is cached).
- Visible items: today's MM-DD between `from` and `until` (same calendar year; no wrap needed), and `who` matches:
  `all` always; `worker` when profile.worker is "직장인" or "공무원" (or unknown); `officer` when profile.worker is
  "공무원" (or unknown); `homeless` when profile.homeless is true (or unknown); `child` when some child grade is 1..6.
  ("unknown" = the profile field is missing — show it rather than hide it.)
- State: localStorage "chaenggim.yearend" = `{ "<year>": ["id", ...] }` (only the current year kept), read/write with
  try/catch like `chaenggim.saved`.
- Section label: "12월에 끝나는 것 · {done}/{total} 했음"; when all done: "12월에 끝나는 것 · 다 했어요" and show no rows
  (keep a quiet "다시 보기" text button that expands the done rows).
- Rows: unchecked first (in file order), then checked. Show the first 3 rows; a quiet text button
  "나머지 N개 보기" expands the rest in place (no full re-render; keep focus on the first newly shown checkbox).
- Row layout: reuse the dormant checklist pattern (`.dormant-row`: 44px checkbox target + text). Text: emoji + title
  (row-title), note (row-meta), and when `url` exists a quiet "바로가기" link (officialLink). Checked rows get muted title
  (color var(--secondary)) — no strikethrough.
- Checking a box updates the label count in place and saves; do not re-render the whole page.
- Hidden outside the season (when no item is visible).

## 3. Misc
- Bump sw.js cache v19 → v20.
- `node --check app.js`; mentally test at 375 px.

Report in Korean: what changed, functions added/changed, anything you could not do.
