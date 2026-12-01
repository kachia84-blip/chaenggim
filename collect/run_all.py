import json
import sys
from pathlib import Path

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from collect import benefits, events, seoul_reserve
from collect.common import DATA_DIR, atomic_write_json, kst_now, log


def _previous_count(data_dir, source):
    if source == "benefits":
        try:
            index = json.loads((data_dir / "benefits" / "index.json").read_text(encoding="utf-8"))
            return sum(index.values())
        except (OSError, ValueError, AttributeError, TypeError):
            pass
    try:
        filename = seoul_reserve.OUTPUT_FILE if source == "seoul" else f"{source}.json"
        rows = json.loads((data_dir / filename).read_text(encoding="utf-8"))
        return len(rows) if isinstance(rows, list) else 0
    except (OSError, ValueError):
        return 0


def main(data_dir=DATA_DIR, only=None):
    data_dir = Path(data_dir)
    today = kst_now().date()
    sources = {}
    full_updated = None
    if only:  # 낮 시간 갱신은 자리가 빨리 차는 서울 예약만 다시 받고, 나머지 건수는 그대로 둔다
        try:
            previous = json.loads((data_dir / "meta.json").read_text(encoding="utf-8"))
            sources = previous.get("sources", {})
            full_updated = previous.get("fullUpdated") or previous.get("updated")
        except (OSError, ValueError, AttributeError):
            sources = {}
    messages = []
    for name, collector in (("benefits", benefits.collect), ("events", events.collect),
                            ("seoul", seoul_reserve.collect)):
        if only and name not in only:
            continue
        try:
            count = collector(data_dir, today)
        except Exception as error:
            sources[name] = {"count": _previous_count(data_dir, name), "ok": False}
            messages.append(f"{name}: {error}")
        else:
            sources[name] = {"count": count, "ok": True}
            messages.append(f"{name}: collected {count}")

    failed = not all(sources[name]["ok"] for name in (only or sources))
    if any(source["ok"] for source in sources.values()):
        try:
            now = kst_now().isoformat(timespec="seconds")
            atomic_write_json(data_dir / "meta.json", {
                "updated": now, "fullUpdated": full_updated if only else now, "sources": sources,
            })
        except OSError as error:
            failed = True
            messages.append(f"meta: {error}")
    try:
        for message in messages:
            log(message)
    except OSError:
        print("수집 기록을 저장하지 못했습니다.", file=sys.stderr)
        failed = True
    return int(failed)


if __name__ == "__main__":
    # 사용: python collect/run_all.py [--only seoul]
    raise SystemExit(main(only=sys.argv[2:] if sys.argv[1:2] == ["--only"] else None))
