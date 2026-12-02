"""가족에게 맞는 서울 강좌의 신청 열림 알림을 고른다."""

import re
from datetime import date, datetime, time, timedelta, timezone
from math import cos, pi

from .family import family_fit

SEOUL = timezone(timedelta(hours=9), "Asia/Seoul")
VACATION_KEYWORDS = re.compile(r"방학|캠프|겨울\s*학교")

# 앱의 구청 위치 표와 같은 위도·경도를 쓴다.
SEOUL_DISTRICT_HALLS = {
    "종로구": (37.5735, 126.9790), "중구": (37.5641, 126.9979), "용산구": (37.5324, 126.9906),
    "성동구": (37.5634, 127.0369), "광진구": (37.5385, 127.0823), "동대문구": (37.5744, 127.0400),
    "중랑구": (37.6066, 127.0927), "성북구": (37.5894, 127.0167), "강북구": (37.6397, 127.0256),
    "도봉구": (37.6688, 127.0471), "노원구": (37.6542, 127.0568), "은평구": (37.6027, 126.9291),
    "서대문구": (37.5791, 126.9368), "마포구": (37.5663, 126.9019), "양천구": (37.5170, 126.8664),
    "강서구": (37.5510, 126.8495), "구로구": (37.4955, 126.8875), "금천구": (37.4569, 126.8955),
    "영등포구": (37.5264, 126.8962), "동작구": (37.5124, 126.9393), "관악구": (37.4784, 126.9516),
    "서초구": (37.4837, 127.0324), "강남구": (37.5172, 127.0473), "송파구": (37.5145, 127.1059),
    "강동구": (37.5301, 127.1238),
}


def near_districts(sigungu):
    if sigungu not in SEOUL_DISTRICT_HALLS:
        return []
    centre_lat, centre_lng = SEOUL_DISTRICT_HALLS[sigungu]

    def distance(district):
        lat, lng = SEOUL_DISTRICT_HALLS[district]
        return (lat - centre_lat) ** 2 + ((lng - centre_lng) * cos((lat + centre_lat) * pi / 360)) ** 2

    neighbours = (district for district in SEOUL_DISTRICT_HALLS if district != sigungu)
    return [sigungu, *sorted(neighbours, key=distance)[:4]]


def opening(item):
    try:
        day = date.fromisoformat(item.get("applyStart"))
        clock_text = item.get("applyStartTime")
        clock = time.min if clock_text is None else time.fromisoformat(clock_text)
    except (TypeError, ValueError):
        return None
    if clock.tzinfo is not None:
        return None
    return datetime.combine(day, clock, SEOUL)


def is_vacation(item, season_today):
    title = item.get("title") or ""
    target = item.get("target") or ""
    if VACATION_KEYWORDS.search(title) or VACATION_KEYWORDS.search(target):
        return True
    try:
        start = date.fromisoformat(item.get("start"))
    except (TypeError, ValueError):
        return False
    # 1~2월에는 전년도 12월에 시작한 방학을 본다.
    year = season_today.year if season_today.month >= 3 else season_today.year - 1
    return date(year, 12, 22) <= start <= date(year + 1, 2, 28)


def eligible(item, person, near, *, today=None):
    today = today or datetime.now(SEOUL).date()
    fits, child_text = family_fit(item, person, today)
    if not fits:
        return False, ""
    sigungu = item.get("sigungu") or ""
    nearby = any(sigungu == district or sigungu.startswith(district + " ") for district in near)
    return nearby or (bool(child_text) and is_vacation(item, today)), child_text


def _select(items, person, near, today, matches):
    selected = []
    for item in items:
        starts_at = opening(item)
        if starts_at is not None and matches(starts_at):
            fits, child_text = eligible(item, person, near, today=today)
            if fits:
                selected.append((starts_at, item, child_text))
    return sorted(selected, key=lambda row: row[0])


def _seoul_time(now):
    return now.replace(tzinfo=SEOUL) if now.tzinfo is None else now.astimezone(SEOUL)


def tomorrow_digest(items, person, near, now):
    today = _seoul_time(now).date()
    tomorrow = today + timedelta(days=1)
    return _select(items, person, near, today, lambda starts_at: starts_at.date() == tomorrow)


def due_soon(items, person, near, now):
    now = _seoul_time(now)
    lower = now + timedelta(minutes=5)
    upper = now + timedelta(minutes=15)
    return _select(items, person, near, now.date(),
                   lambda starts_at: lower < starts_at <= upper and time(7) <= starts_at.time() <= time(22))


def format_line(opening, item, child_text):
    title = item.get("title") or ""
    if len(title) > 40:
        title = title[:40] + "…"
    return " · ".join(filter(None, (opening.strftime("%H:%M"), title, item.get("sigungu"), child_text)))
