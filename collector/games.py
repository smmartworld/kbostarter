"""경기 일정·결과·선발투수 수집.

일정·예고 선발·투구 기록을 모두 KBO 홈페이지에서 가져와
data/games_<시즌>.csv 에 경기당 한 줄로 저장한다.
이미 확정된 값은 빈 응답이나 일시적인 오류로 지워지지 않는다.
"""
import csv
import json
import re
import sys
import time
from datetime import date, timedelta
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).parent))
from common import DATA, TEAMS, UA, today_kst  # noqa: E402

BASE = "https://www.koreabaseball.com/ws/"
LINE = ["sp", "pid", "ip", "np", "tbf", "h", "bb", "er", "k", "hr"]  # bb 는 4사구
FIELDS = (["id", "date", "no", "time", "venue", "away", "home", "status", "as", "hs"]
          + [f"{s}_{c}" for s in "ah" for c in LINE])


# ── 저장소 ────────────────────────────────────────────────────────────────
def load(season):
    path = DATA / f"games_{season}.csv"
    if not path.exists():
        return {}
    with path.open(encoding="utf-8-sig", newline="") as f:
        return {r["id"]: r for r in csv.DictReader(f)}


def save(season, games):
    rows = sorted(games.values(), key=lambda g: (g["date"], g["id"]))
    with (DATA / f"games_{season}.csv").open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, FIELDS, restval="", extrasaction="ignore", lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


# ── KBO 일정 ──────────────────────────────────────────────────────────────
def text(html):
    return re.sub(r"<[^>]+>", " ", html or "").strip()


def parse_schedule(season, rows):
    out, day, seen = [], None, {}
    for row in rows:
        cells = row.get("row") or []
        by = {c.get("Class"): c.get("Text") or "" for c in cells if c.get("Class")}
        m = re.match(r"(\d\d)\.(\d\d)", text(by.get("day", "")))
        if m:
            day = f"{season}-{m[1]}-{m[2]}"
        play = by.get("play", "")
        names = [t.strip() for t in re.findall(r"<span[^>]*>(.*?)</span>", play)]
        if not day or len(names) < 2 or names[0] not in TEAMS or names[-1] not in TEAMS:
            continue
        away, home = names[0], names[-1]
        score = [n for n in names[1:-1] if n.isdigit()]
        key = (day, away, home)
        seen[key] = seen.get(key, 0) + 1
        out.append({
            "date": day, "order": seen[key], "time": text(by.get("time", "")),
            "venue": text(cells[-2].get("Text")), "away": away, "home": home,
            "cancelled": "취소" in play or "취소" in (cells[-1].get("Text") or ""),
            "score": score if len(score) == 2 else None,
        })
    for g in out:
        # 더블헤더면 1·2, 아니면 0 (KBO 경기 ID와 같은 규칙)
        g["no"] = g.pop("order") if seen[(g["date"], g["away"], g["home"])] > 1 else 0
        g["id"] = f'{g["date"].replace("-", "")}{TEAMS[g["away"]]}{TEAMS[g["home"]]}{g["no"]}'
    return out


def fetch_schedule(season):
    """(경기 목록, 정상 응답을 받은 달)"""
    games, months = [], set()
    for month in range(3, 12):
        try:
            res = requests.post(BASE + "Schedule.asmx/GetScheduleList", timeout=15, headers={
                "User-Agent": UA, "X-Requested-With": "XMLHttpRequest",
                "Referer": "https://www.koreabaseball.com/Schedule/Schedule.aspx",
            }, data={"leId": "1", "srIdList": "0,9", "seasonId": season, "gameMonth": f"{month:02d}", "teamId": ""})
            res.raise_for_status()
            found = parse_schedule(season, res.json().get("rows") or [])
        except (requests.RequestException, ValueError) as e:
            print(f"  KBO {season}-{month:02d} 실패: {e}")
            continue
        if found:
            months.add(f"{season}-{month:02d}")
            games += found
    return games, months


# ── KBO 상세 ──────────────────────────────────────────────────────────────
def post(path, data):
    for attempt in range(3):
        try:
            time.sleep(0.2)
            res = requests.post(BASE + path, data=data, timeout=20, headers={
                "User-Agent": UA, "X-Requested-With": "XMLHttpRequest",
                "Referer": "https://www.koreabaseball.com/Schedule/GameCenter/Main.aspx",
            })
            res.raise_for_status()
            return res.json()
        except (requests.RequestException, ValueError):
            if attempt == 2:
                raise
            time.sleep(3)


def fetch_day(day):
    """하루치 경기 상태와 예고 선발. { 경기 ID: 정보 }"""
    data = post("Main.asmx/GetKboGameList", {"leId": "1", "srId": "0", "date": day.replace("-", "")})
    return {g["G_ID"]: g for g in data.get("game") or []}


def apply_day(g, info):
    state = str(info.get("GAME_STATE_SC") or "")
    if str(info.get("CANCEL_SC_ID") or "0") != "0" or state == "4":
        if g["status"] != "종료":
            g["status"] = "취소"  # 예고됐던 선발은 다음 경기 예측에 쓰이므로 지우지 않는다
        return
    g["status"] = {"2": "진행", "3": "종료"}.get(state, g["status"] if g["status"] == "종료" else "예정")
    if state in ("2", "3"):
        g["as"], g["hs"] = info.get("T_SCORE_CN") or "", info.get("B_SCORE_CN") or ""
    for side, key in (("a", "T"), ("h", "B")):
        name = (info.get(key + "_PIT_P_NM") or "").strip()
        if name:
            g[side + "_sp"], g[side + "_pid"] = name, str(info.get(key + "_PIT_P_ID") or "")


COLUMNS = {"이닝": "ip", "투구수": "np", "타자": "tbf", "피안타": "h", "4사구": "bb", "자책": "er", "삼진": "k", "홈런": "hr"}


def fetch_box(g):
    """양 팀 첫 번째 투수의 투구 기록. [원정, 홈]"""
    data = post("Schedule.asmx/GetBoxScoreScroll",
                {"leId": "1", "srId": "0", "seasonId": g["date"][:4], "gameId": g["id"]})
    out = []
    for item in data.get("arrPitcher") or []:
        table = json.loads(item["table"])
        head = [text(c["Text"]) for c in table["headers"][0]["row"]]
        first = [text(c["Text"]) for c in table["rows"][0]["row"]]
        row = dict(zip(head, first))
        line = {v: row.get(k, "") for k, v in COLUMNS.items()}
        out.append({"sp": row.get("선수명", ""), **line})
    return out


def apply_box(g):
    lines = fetch_box(g)
    if len(lines) != 2:
        return
    for side, line in zip("ah", lines):
        if line["sp"] and line["sp"] != g[side + "_sp"]:
            g[side + "_pid"] = ""  # 예고와 다른 투수가 나왔다
        g.update({f"{side}_{k}": v for k, v in line.items()})


# ── 갱신 ──────────────────────────────────────────────────────────────────
def update(season, today, full=False):
    games = load(season)
    listed, months = fetch_schedule(season)
    if not listed:
        print(f"{season}: 받은 일정 없음, 기존 데이터 유지")
        return
    ids = {g["id"] for g in listed}
    # 다른 날로 옮겨져 일정표에서 사라진 미래 경기는 지운다
    for gid, g in list(games.items()):
        if gid not in ids and g["date"][:7] in months and g["status"] == "예정" and g["date"] >= today.isoformat():
            del games[gid]
    for s in listed:
        g = games.setdefault(s["id"], {**dict.fromkeys(FIELDS, ""), "status": "예정"})
        g.update({k: s[k] for k in ("id", "date", "no", "time", "venue", "away", "home")})
        if s["cancelled"] and g["status"] != "종료":
            g["status"] = "취소"

    lo, hi = (today - timedelta(days=3)).isoformat(), (today + timedelta(days=3)).isoformat()
    now, failed, boxes = today.isoformat(), 0, 0
    # 최근 사흘~사흘 뒤, 그리고 아직 결과가 확정되지 않은 지난 경기의 날짜만 조회한다
    days = {g["date"] for g in games.values()
            if full and g["date"] <= hi or lo <= g["date"] <= hi or g["date"] < now and g["status"] in ("예정", "진행")}
    for day in sorted(days):
        try:
            info = fetch_day(day)
        except (requests.RequestException, ValueError) as e:
            failed += 1
            print(f"  {day} 실패: {e}")
            continue
        for g in games.values():
            if g["date"] == day and g["id"] in info:
                apply_day(g, info[g["id"]])
    for g in games.values():
        if g["status"] == "종료" and not (g["a_tbf"] and g["h_tbf"]):
            try:
                apply_box(g)
                boxes += 1
            except (requests.RequestException, ValueError, KeyError, IndexError) as e:
                failed += 1
                print(f'  기록 실패 {g["id"]}: {e}')
    save(season, games)
    print(f"{season}: {len(games)}경기 (조회 {len(days)}일, 기록 {boxes}경기, 실패 {failed})")


if __name__ == "__main__":
    today = today_kst()
    # python collector/games.py 2026  → 그 시즌 전체를 다시 채운다
    seasons = [int(a) for a in sys.argv[1:]] or [today.year] + ([today.year + 1] if today.month >= 11 else [])
    for s in seasons:
        update(s, today, full=len(sys.argv) > 1)
