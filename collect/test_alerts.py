import unittest
from datetime import date, datetime, timedelta, timezone

from collect import alerts
from collect.family import family_fit

TODAY = date(2026, 12, 2)
PERSON = {"birthYear": 1984, "childBirthYears": [2015], "child": "있음"}


class FamilyTests(unittest.TestCase):
    def test_task10_audiences(self):
        cases = (
            ({"title": "(초2-6) 강좌"}, (True, "초5 가능")),
            ({"title": "(초2-4) 강좌"}, (False, "")),
            ({"target": "가족(초등학생 4~6학년을 포함한 가족)"}, (True, "초5와 함께")),
            ({"target": "어린이(8~13세 )"}, (True, "초5 가능")),
            ({"target": "유아(만4세이상)"}, (False, "")),
            ({"target": "청소년(중, 고등학생)"}, (False, "")),
            ({"target": "초등학생(2019년생~2014년생)"}, (True, "초5 가능")),
            ({"target": "청년(19~39세)"}, (False, "")),
            ({"target": "성인(19세이상)"}, (True, "")),
            ({"target": "제한없음(초등6학년까지 보호자 동반 필수)"}, (True, "")),
            ({"target": "가족(자녀 : 초등학교 3학년 이상)"}, (True, "초5와 함께")),
            ({"target": ""}, (True, "")),
        )
        for item, expected in cases:
            with self.subTest(item=item):
                self.assertEqual(family_fit(item, PERSON, TODAY), expected)

    def test_unknown_parent_age(self):
        person = {**PERSON, "birthYear": None}
        for target, fits in (("청년", False), ("청년(19~39세)", False), ("성인(19세이상)", True), ("", True)):
            with self.subTest(target=target):
                self.assertEqual(family_fit({"target": target}, person, TODAY), (fits, ""))

    def test_prospective_grade(self):
        cases = (
            ("(예비)초4~6학년", (True, "초5 가능")),
            ("(예비)초2~3학년", (False, "")),
            ("(예비)초6학년 이상", (True, "초5 가능")),
        )
        for target, expected in cases:
            with self.subTest(target=target):
                self.assertEqual(family_fit({"target": target}, PERSON, TODAY), expected)


class AlertTests(unittest.TestCase):
    def setUp(self):
        self.near = alerts.near_districts("구로구")

    def event(self, clock, day=TODAY, **fields):
        return {"applyStart": day.isoformat(), "applyStartTime": clock, "sigungu": "구로구", **fields}

    def test_near_districts(self):
        self.assertEqual(self.near[0], "구로구")
        self.assertEqual(len(set(self.near)), 5)
        self.assertNotIn("송파구", self.near)

    def test_due_soon_window(self):
        now = datetime(2026, 12, 2, 9, 55, tzinfo=alerts.SEOUL)
        lower_edge, inside, upper_edge, too_late = (
            self.event(clock) for clock in ("10:00", "10:01", "10:10", "10:11")
        )
        items = [upper_edge, too_late, lower_edge, inside]
        for at in (now, now.replace(tzinfo=None), now.astimezone(timezone.utc)):
            with self.subTest(at=at):
                rows = alerts.due_soon(items, PERSON, self.near, at)
                self.assertEqual([item for _, item, _ in rows], [inside, upper_edge])

    def test_due_soon_opening_hours(self):
        for hour, before, allowed, after in ((6, "06:59", "07:00", None), (21, None, "22:00", "22:01")):
            with self.subTest(hour=hour):
                now = datetime(2026, 12, 2, hour, 50, tzinfo=alerts.SEOUL)
                items = [self.event(clock) for clock in (before, allowed, after)]
                rows = alerts.due_soon(items, PERSON, self.near, now)
                self.assertEqual([item for _, item, _ in rows], [items[1]])

    def test_digest_only_tomorrow_sorted(self):
        now = datetime(2026, 12, 2, 19, 30, tzinfo=alerts.SEOUL)
        tomorrow = TODAY + timedelta(days=1)
        midnight = self.event(None, tomorrow)
        later = self.event("10:00", tomorrow)
        today = self.event("20:00")
        day_after = self.event("08:00", tomorrow + timedelta(days=1))
        rows = alerts.tomorrow_digest([today, later, day_after, midnight], PERSON, self.near, now)
        self.assertEqual([item for _, item, _ in rows], [midnight, later])
        self.assertEqual(rows[0][0], datetime(2026, 12, 3, tzinfo=alerts.SEOUL))

    def test_vacation_and_district_eligibility(self):
        local = self.event("10:00", sigungu="구로구 구로동")
        distant = self.event("10:00", sigungu="송파구", title="겨울 학교", target="초등학생")
        distant_adult = {**distant, "target": "성인"}
        self.assertEqual(alerts.eligible(local, PERSON, self.near, today=TODAY), (True, ""))
        self.assertEqual(alerts.eligible(distant, PERSON, self.near, today=TODAY), (True, "초5 가능"))
        self.assertEqual(alerts.eligible(distant_adult, PERSON, self.near, today=TODAY), (False, ""))
        january = date(2027, 1, 2)
        for start, expected in (("2026-12-21", False), ("2026-12-22", True),
                                ("2027-02-28", True), ("2027-03-01", False)):
            with self.subTest(start=start):
                self.assertEqual(alerts.is_vacation({"start": start}, january), expected)

    def test_format_line(self):
        item = self.event("10:00", title="가" * 41, sigungu="양천구")
        starts_at = alerts.opening(item)
        self.assertEqual(alerts.format_line(starts_at, item, "초5 가능"),
                         "10:00 · " + "가" * 40 + "… · 양천구 · 초5 가능")
        self.assertEqual(alerts.format_line(starts_at, {}, ""), "10:00")
