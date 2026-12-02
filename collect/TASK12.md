# Task 12 — phone alerts (ntfy) when a fitting course's application opens

Users with school-age children miss popular courses because they fill up minutes after
applications open. The PC runs a scheduler (`C:\Users\kachi\Desktop\클로드\자동관리`, every 5 minutes) that already
refreshes `챙김/data/seoul_events.json` at 07/11/15/19 h. Add alerts:
- 19:30 digest: "내일 신청 열리는 강좌" (one message, only when there is something).
- 10 minutes before each fitting course opens (only openings with a time between 07:00 and 22:00): one message per
  course, priority 4.

Write code comments in Korean, like the existing files. Notification text in Korean. No exclamation marks.
Do not commit. Do not touch app.js/style.css/sw.js (another task edits them now).

## Files
1. `챙김/collect/family.py` — pure Python port of the app's audience logic (read `familyFit`, `targetGrades`,
   `targetAges`, `inAudienceRange`, `schoolYear`, `childGrade`, `gradeLabel`, `childFitText` in `챙김/app.js` and port
   them faithfully, including the "제한없음/누구나" companion-note stripping and the title "(초2-6)" prefix).
   Add the "예비" rule: when the text contains "예비", compare the child's grade + 1 (≤ 12).
   API: `family_fit(item, person, today) -> (fits: bool, child_text: str)` where person =
   `{"birthYear": int|None, "childBirthYears": [int], "child": "있음"}` and child_text is "" or e.g. "초5 가능"/"초5와 함께"
   (와/과 by the last character: 1·3·6·7·8 and '학' take 과).
2. `챙김/collect/alerts.py`:
   - `SEOUL_DISTRICT_HALLS` — copy the 25-구 table `seoulDistrictHalls` from app.js; `near_districts(sigungu)` → own + 4
     nearest (same distance formula as app.js `nearDistricts`).
   - `opening(item)` → aware datetime (Asia/Seoul, use `zoneinfo` or fixed +09:00) from `applyStart` + `applyStartTime`
     (time None → 00:00), or None.
   - `is_vacation(item, season_today)` — title/target matches 방학|캠프|겨울\s*학교, or the event start is between 12-22
     and 02-28 of the current season.
   - `eligible(item, person, near)` → (bool, child_text): `family_fit` fits AND (item in a near 구 via the same
     `inDistrict` rule — `sigungu == d or sigungu.startswith(d + " ")` — OR (is_vacation and child_text)).
   - `tomorrow_digest(items, person, near, now)` → list of (opening, item, child_text) whose opening date is tomorrow,
     sorted by time. `due_soon(items, person, near, now)` → those whose opening is in (now + 5 min, now + 15 min] and
     whose opening time is 07:00–22:00.
   - `format_line(opening, item, child_text)` → "10:00 · 제목(40자 넘으면 자름…) · 양천구 · 초5 가능" (omit empty parts).
3. `챙김/collect/test_alerts.py` — unittest (no pytest): the 12 family cases from TASK10.md (parent birthYear None is
   also tested: then 청년 events do not fit, adult/empty fit), plus "(예비)초4~6학년" fits a child born 2015 in school
   year 2026, "(예비)초2~3학년" does not; near_districts("구로구") returns 구로구 first and 4 others not containing 송파구;
   due_soon window edges; digest picks only tomorrow. Must pass with `python -m unittest collect.test_alerts` from 챙김.
4. `자동관리/jobs/chaenggim_alerts.py` — follow the style of `jobs/chaenggim.py` and `jobs/coupon_watch.py`:
   `NAME = "chaenggim_alerts"`, `TITLE = "챙김 신청 열림 알림"`, `SCHEDULE = {"every": "minutes", "n": 5}`, `MAX_LATE = 4`.
   - Person from `config.load()["chaenggim_alerts"]` (`{"sigungu": "…", "birthYear": null, "childBirthYears": [...]}`;
     already added to config.json). Import the 챙김 modules by inserting `paths.APPS / "챙김"` into sys.path and
     `from collect import alerts`.
   - Items: read `챙김/data/seoul_events.json` and `챙김/data/events.json` (skip a file that fails to read).
   - Sent-state: `자동관리/chaenggim_alerts.json` `{ "digest": "YYYY-MM-DD", "sent": {"<item id>@<opening iso>": "<iso sent>"} }`;
     drop entries older than 3 days; write atomically (tmp + replace).
   - Digest: when now ≥ 19:30 and < 23:00 and digest != today → send one ntfy (title "내일 신청 열리는 강좌 N건", body =
     lines, max 15 lines then "외 N건"), then set digest = today (also set it when there is nothing to send).
   - Soon: for each due item not in sent → ntfy title "10분 뒤 신청 열림", body = format_line + "\n" + url, priority 4;
     record in sent.
   - Send with `notify.send(cfg["ntfy_topic"], title, body, priority=...)` from `core`.
   - Return `(True, "알림 n건")` when something was sent, `(True, "보낼 것 없음")` otherwise; `(False, reason)` on errors
     reading config/data (the runner then alerts the user once).
5. Register the job in `자동관리/jobs/__init__.py` (import list and `ALL`), after `chaenggim`.

## Check
- From 챙김: `python -m unittest collect.test_alerts collect.test_collect`.
- From 자동관리: a dry run that does NOT send: call the selection functions with the real data and print what the
  digest and due-soon lists would contain for now and for tomorrow 09:55 (simulate `now`). Do not call notify.send.

Report in Korean: files added/changed, test results, the dry-run output, anything you could not do.
