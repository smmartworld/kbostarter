"""GitHub Actions '선발 변동 등록' 양식의 입력을 data/overrides.csv 에 반영한다."""
import csv
import os
import re
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from common import DATA, TEAMS  # noqa: E402

PATH = DATA / "overrides.csv"
FIELDS = ["team", "type", "player", "date"]
TYPES = {"선발 지정", "휴식/말소", "로테이션 제외", "우천취소", "노게임"}


def load():
    if not PATH.exists():
        return []
    with PATH.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def main():
    env = lambda k: os.environ.get(k, "").strip()
    action, row = env("ACTION"), dict(zip(FIELDS, map(env, ("TEAM", "TYPE", "PLAYER", "DATE"))))
    rows = load()
    if row["team"] not in TEAMS or row["type"] not in TYPES:
        sys.exit("팀이나 유형이 올바르지 않습니다.")
    if row["type"] == "우천취소":
        row["player"] = ""
    elif not re.fullmatch(r"[가-힣A-Za-z .]{2,20}", row["player"]):
        sys.exit("선수 이름을 확인해 주세요.")
    if row["type"] == "로테이션 제외":
        row["date"] = ""
    elif not (action == "삭제" and row["type"] == "휴식/말소" and not row["date"]):
        try:
            date.fromisoformat(row["date"])
        except ValueError:
            sys.exit("날짜를 2027-04-01 형식으로 입력해 주세요.")
    if action == "삭제":
        # 휴식/말소는 날짜를 몰라도 지울 수 있다
        keys = [k for k in FIELDS if row[k] or k != "date"]
        kept = [r for r in rows if any(r[k] != row[k] for k in keys)]
        if len(kept) == len(rows):
            sys.exit("일치하는 등록 내역이 없습니다.")
    else:
        # 같은 자리의 이전 등록은 새 값으로 바꾼다: 경기 단위 유형은 날짜, 투수 단위 유형은 선수가 기준
        per_player = row["type"] in ("휴식/말소", "로테이션 제외")
        keys = ["team", "type", "player" if per_player else "date"]
        kept = [r for r in rows if any(r[k] != row[k] for k in keys)] + [row]
    with PATH.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, FIELDS, lineterminator="\n")
        w.writeheader()
        w.writerows(kept)
    print(action or "등록", row)


if __name__ == "__main__":
    main()
