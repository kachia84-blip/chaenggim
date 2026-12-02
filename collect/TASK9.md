# Task 9 — "only what fits me": nearby districts, application-opening first, age fit

User feedback (an adult user living in a Seoul district):
1. "D-n until the deadline" is useless: good courses fill up minutes after applications open. What matters is WHEN an
   application opens and what JUST opened (still has seats). Seoul items are only kept while status is 접수중/안내중,
   so a listed 접수중 item still has seats.
2. "Nearby" must mean geographically near: for a south-west 구 show its neighbouring 구, never one across the city.
   Today a Seoul user sees all of Seoul because `weeklyEvents` returns every Seoul event.
3. Home shows mostly year-long programmes ("~12.31까지") and programmes for 청년/어린이/외국인 the user can't join.

Read SPEC.md first (design rules: paper neutrals, one navy accent, dashed dividers, weights 400/500, no new emoji,
no exclamation marks, sentence-style Korean). Write all UI text in Korean.
Edit only app.js, style.css, sw.js. Do not touch data/, collect/, SPEC.md, 진행상황.md, .git. Do not commit.
Change only what these features need; do not reformat or "improve" other code.

## Data you can use (new)
- seoul_events.json items now have `lat`, `lng` (most items) and `applyStartTime` ("HH:MM" or null) next to
  `applyStart` ("YYYY-MM-DD"). events.json items have no coordinates.
- `./data/meta.json`: `{ "updated": ISO time, "fullUpdated": ISO time, "sources": {...} }`. Seoul data is refreshed at
  07, 11, 15, 19 h, so `updated` tells how fresh the seat status is.

## 1. Nearby districts
- Build once per data load: `districtCentres` = Map sigungu → {lat, lng}, the mean of lat/lng of all items with
  coordinates and `sido === "서울특별시"`, grouped by `item.sigungu`.
- `nearDistricts(sido, sigungu)` → ordered array `[sigungu, n1, n2, n3, n4]`: the user's own 구 then the 4 other 구
  whose centres are nearest (haversine or equirectangular distance) to the user's 구 centre. Return `null` when sido is
  not 서울특별시, sigungu is empty/"모름", or the 구 has no centre.
- `districtRank(item, near)` → index of the first entry with `inDistrict(item, entry)`, else `Infinity`.
- Home: when `near` exists, keep only items with a finite rank and sort ties by rank (own 구 first, then nearest).
  When `near` is null keep the current behaviour.
- 공연 tab region `<select>`: when `near` exists add, right after "전국", an option labelled
  "{sigungu}·가까운 구" (value of your choice) and make it the default region for that user (instead of the 구 alone).
  Filtering with it = finite rank; sort ties by rank.

## 2. Age fit and year-long programmes (home only, plus the "모두 보기" escape hatch)
- `age = currentYear - profile.birthYear` (currentYear from `seoulDay()`), unknown when birthYear is missing.
- `targetFits(item, age)`: text = `item.target ?? ""`.
  - Empty text → fits.
  - Matches /성인|누구나|제한\s*없음|일반|전체|시민|구민|가족|부모|보호자|어른|직장인|누구/ → fits.
  - Else, if age is known and ≥ 20 and text matches /어린이|유아|아동|초등|청소년|중학|고등|학생|키즈|영유아/ → does not fit.
  - Else, if age is known and > 39 and text matches /청년/ → does not fit.
  - Else, if text matches /외국인|다문화/ → does not fit.
  - Otherwise fits.
- Year-long: `item.endDay - item.startDay > 14`. Such items never appear in the home day groups (see 3.3) but may appear
  in the application sections (3.1, 3.2) because what matters there is the application timing.
- A module flag `homeShowAll = false`. Under the home page head show one quiet line:
  when near exists: "{own}·{n1}·{n2}·{n3}·{n4} · 나에게 맞는 것만" followed by a quiet text button "모두 보기";
  when homeShowAll is true: "서울 전체 · 모든 대상" with a text button "나에게 맞는 것만". Toggling re-renders and keeps focus
  on the toggle (give it a data-filter so `render({ focusFilter })` works). homeShowAll disables the near filter, the
  age filter and the year-long exclusion (day groups then behave as today).
  When there is no profile keep the existing "내 동네를 넣으면…" line instead.

## 3. Home event sections (replace the "신청 마감 임박" section; day chips stay as they are)
All three use the same filtered pool (free, near, age fit unless homeShowAll). Each item appears at most once
(first section wins). Keep the existing "max 2 per venue" limiter per section.
3.1 "곧 신청 열림" — items whose application opens in the future: `applyStart` day > today, or == today with
    `applyStartTime` later than the current Korean time; within the next 14 days. Sort by opening day+time, then rank.
    Max 5. Right-hand status (accent `countdown` class for 오늘/내일): "오늘 10:00", "내일 10:00", otherwise
    "12월 3일(수)" + (" " + time when known). Add " 열림"? No — put "열림" in the section label only, keep the status short.
3.2 "방금 열림 · 자리 있음" — `applyOpen(item, today)` and the application opened within the last 7 days
    (`applyStart` day ≤ today and ≥ today-7; when `applyStartTime` exists and the day is today, the time must have passed).
    Sort by opening newest first, then rank. Max 5. Status: "오늘 마감" (accent) when `applyDay === today`, otherwise
    "오늘 열림" (accent) / "어제 열림" / "n일 전 열림" (muted). Next to the section label, in muted meta text,
    "자리 현황 오후 3:00 기준" built from meta.updated (fetch ./data/meta.json once; on failure show nothing).
3.3 Day groups for this week as today, but excluding year-long items (unless homeShowAll) and items already shown
    above; max 12 rows as now. Status for these rows: "오늘 마감" when applyDay === today; "신청 받는 중" (muted) when
    applyOpen; "n일 열림"-style text from 3.1 when the application opens later; otherwise `item.entry`. No "신청 D-n".
- Remove the old "신청 마감 임박 N건 더 보기" link; instead, under 3.2, when more items qualified than shown, a quiet
  link "신청 받는 행사 N건 더 보기" that sets eventFilter = "apply", eventCategory = "전체", eventQuery = "" and the
  region to the near option (if any) and goes to #events.
- If all three sections are empty show the existing empty state text.
- `homeEventRow` currently computes its own status. Let the caller pass the status node (or a mode) so each section
  can render its own status; keep everything else in the row the same (thumbnail, meta, id, open handler).

## 4. 공연 tab
- `eventOpenings(item)`: also produce a "신청 시작" opening from `item.applyStart` (+ `applyStartTime` →
  "YYYY-MM-DDTHH:MM" which `openingDate` already parses as Korean time) when it is not yet open, so rows show
  "신청 시작 12월 3일 10:00 · D-2" through the existing `openingLine`.
- "신청 가능" filter sort: newest opening first (applyStart day+time descending) instead of deadline ascending.
- Default (all other filters) sort: short events (span ≤ 14 days) first in the current start order, year-long ones
  after them, also in start order.
- The row line "신청 마감 12월 30일 …" stays.
- `openEvent` "신청" line: when the application opens later, include the time: "12월 3일 10:00부터 ~ 12월 9일(수) 마감".

## 5. Misc
- Bump sw.js cache version v17 → v18. meta.json is already in the SW json list.
- `node --check app.js`. Mentally test at 375 px: no horizontal overflow.
- Keep the home "관심 행사" row, the dormant/tax rows and everything else untouched.

Report in Korean: what changed, functions added/changed, anything you could not do.
