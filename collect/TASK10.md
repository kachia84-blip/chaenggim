# Task 10 — children's school grade: show events my child can join, hide ones nobody in my family can join

The real user is in their 40s and has a son in 초등 5학년. Task 9 added `targetFits(item, age)` which hides every
child-targeted event — wrong for this family. Fix it with a family-aware audience check, on home AND the 공연 tab.

Read SPEC.md first (design rules: paper neutrals, one navy accent, dashed dividers, weights 400/500, no new emoji,
no exclamation marks, sentence-style Korean). Write all UI text in Korean.
Edit only app.js, style.css, sw.js. Do not touch data/, collect/, SPEC.md, 진행상황.md, .git. Do not commit.
Change only what this needs; do not reformat or "improve" other code.

## 1. Profile: children's grades (step "가구·집", `profileFields` step 1)
- After the existing "자녀" select add two selects, shown only while "자녀" is "있음" (toggle `hidden` on change of the
  자녀 select; they must still be inside the form): "첫째 학년" and "둘째 학년 (선택)".
  Options: "" (첫째: "선택 안 함", 둘째: "없음"), "미취학", "초등 1학년" … "초등 6학년", "중학 1학년" … "중학 3학년",
  "고등 1학년" … "고등 3학년".
- Store as `profile.childBirthYears`: array of numbers (0–2 entries). Conversion, Korean school year starts in March:
  `schoolYear = month >= 3 ? year : year - 1` (Korean time); grade number g: 초1..초6 = 1..6, 중1..중3 = 7..9,
  고1..고3 = 10..12; `birthYear = schoolYear - g - 6`; 미취학 → `schoolYear - 4` (treated as about 5 years old).
- Reverse for display/defaults: `childGrade(birthYear)` → g = schoolYear - birthYear - 6 (≤ 0 → 미취학, > 12 → none).
  `gradeLabel(g)` short form for row badges: "초5", "중1", "고2", "미취학".
- `updateDraft` must handle the two selects (names e.g. `childGrade1`, `childGrade2`) and write `childBirthYears`;
  when 자녀 is not "있음", delete `childBirthYears`. Keep existing fields untouched.

## 2. Audience check — replace `targetFits`
`familyFit(item, person)` → `{ fits: boolean, child: null | { label, together } }`.
Text to read: `item.target ?? ""` plus a leading parenthesised prefix of `item.title` like "(초2-6)…" or "(전학년)…".

Parse requirements from the text (first match wins per kind; all regexes tolerant of spaces):
- School grade range for 초등: "(초2-6)", "초2-4", "초등 4~6학년", "초등학생 4~6학년", "초등 3 -6학년",
  "초등학교 1~6학년" → [a, b].
  "초등(학교)? N학년 이상" / "초등N학년이상" → [N, 6]. "고학년" → [4, 6]. "저학년" → [1, 3]. "(전학년)" → [1, 6].
  Plain "초등학생"/"초등"/"초등가족" with no numbers → [1, 6].
- Age range: "8~13세" / "8-13세" → [8, 13]; "N세 이상" / "N세이상" → [N, ∞]; "N세 미만" → [0, N-1];
  "N세 이하" → [0, N]; "만 N세 이상" same as N세 이상. Birth-year range "2019년생~2014년생" → birth years [2014, 2019].
- Words: 유아|영유아|미취학|키즈카페 → age [0, 7]. 청소년|중학|고등 (without 초등 numbers) → grade [7, 12].
  어린이|아동 without numbers → age [0, 13]. 청년 → age [19, 39]. 외국인|다문화 → nobody in this family (unless
  adult words below are present).
- Adult words: 성인|누구나|제한\s*없음|일반|전체|시민|구민|어른|직장인|누구 → the parent fits.
  But "제한없음(초등6학년까지 보호자 동반 필수)", "(8세미만 보호자 포함…)" are companion notes, NOT restrictions:
  when the text starts with 제한없음/누구나, ignore numbers inside it.
- Family words: 가족|보호자\s*동반|부모 with a child requirement → "together" (parent + child go together).

Decision, with parent age = currentYear − person.birthYear and each child age = currentYear − childBirthYear
(use these "연 나이"; children's grades from `childGrade`):
- Empty text → fits, no child badge.
- Adult words (and no stricter age rule like "19세 이상" excluding the parent) → fits; child badge only when the text
  also mentions 가족/어린이/아동/초등 and a child satisfies any parsed grade/age rule → badge together=true.
- Otherwise collect the parsed restrictions. A child fits when every parsed restriction that applies to children
  (grade range, age range, birth-year range) is satisfied by that child. The parent fits when the parsed age range
  contains the parent age (청년 rule etc.) and there is no child-only rule.
- `fits` = parent fits OR any child fits. When a child fits: badge label `gradeLabel(g)` of the first fitting child,
  together = text mentions 가족|보호자|부모|동반.
- When person has no birthYear and no childBirthYears: keep Task 9 behaviour (unknown age → fits unless 외국인/다문화).
- When the person has no children (child "없음"): child-only events do not fit (as Task 9).

## 3. Where it is used
- Home: replace every `targetFits` use with `familyFit(item, profile).fits` (homeShowAll still disables it).
- 공연 tab: add a condition chip "우리 가족" (key `family`, single-select like the others? NO — make it an independent
  toggle chip placed first in row 1, `aria-pressed`, default ON when the profile has birthYear or childBirthYears).
  When ON, items with `fits === false` are skipped before counting categories. Remember the state in a module variable
  for the session. The "조건 초기화" button turns it back ON.
- Row badge (both `homeEventRow` meta and `eventRow`): when `child` is set, append to the meta line a span with class
  `child-fit`: `${label} 가능` (together=false) or `${label}와 함께` (together=true). Style `.child-fit { color: var(--ink); }`.
  In `homeEventRow` put it as the last part of the meta line (after the shortened target); in `eventRow` add it as its
  own `row-meta` line after the venue.
- Detail sheet `openEvent`: in the 대상 row append " · 초5 가능" (same text) when set.
- Delete `targetFits` once nothing uses it.

## 4. Misc
- Bump sw.js cache v18 → v19.
- `node --check app.js`.
- Add a small self-check you run with node (not shipped): extract `familyFit` logic into a pure function that you can
  require from a scratch script outside the repo, or just test it by copying; verify at least these with parent 1984 and
  one child 초5 (birth 2015) in school year 2026:
  "(초2-6)…" title → fits, 초5 가능; "(초2-4)…" → no; "가족(초등학생 4~6학년을 포함한 가족)" → fits, 초5와 함께;
  "어린이(8~13세 )" → fits; "유아(만4세이상)" → no; "청소년(중, 고등학생)" → no; "초등학생(2019년생~2014년생)" → fits;
  "청년(19~39세)" → no; "성인(19세이상)" → fits, no badge; "제한없음(초등6학년까지 보호자 동반 필수)" → fits, no badge;
  "가족(자녀 : 초등학교 3학년 이상)" → fits, 초5와 함께; "" → fits.
  Report the results.

Report in Korean: what changed, functions added/changed, the self-check results, anything you could not do.
