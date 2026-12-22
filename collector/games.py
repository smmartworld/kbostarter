"""경기 일정·결과·선발투수 수집.

일정은 KBO 홈페이지, 선발과 투구 기록은 네이버 스포츠에서 가져와
data/games_<시즌>.csv 에 경기당 한 줄로 저장한다.
이미 확정된 값은 빈 응답이나 일시적인 오류로 지워지지 않는다.
"""
import csv
import re
import sys
import time
from datetime import date, timedelta
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).parent))
from common import DATA, TEAMS, UA, today_kst  # noqa: E402

KBO = "https://www.koreabaseball.com/ws/Schedule.asmx/GetScheduleList"
NAVER = "https://api-gw.sports.naver.com/schedule/games/"
LINE = ["sp", "pid", "ip", "np", "h", "bb", "hbp", "er", "k", "hr"]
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
        # 더블헤더면 1·2, 아니면 0 (네이버 경기 ID와 같은 규칙)
        g["no"] = g.pop("order") if seen[(g["date"], g["away"], g["home"])] > 1 else 0
        g["id"] = f'{g["date"].replace("-", "")}{TEAMS[g["away"]]}{TEAMS[g["home"]]}{g["no"]}'
    return out


def fetch_schedule(season):
    """(경기 목록, 정상 응답을 받은 달)"""
    games, months = [], set()
    for month in range(3, 12):
        try:
            res = requests.post(KBO, timeout=15, headers={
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


# ── 네이버 상세 ───────────────────────────────────────────────────────────
def naver(path):
    time.sleep(0.1)
    res = requests.get(NAVER + path, headers={"User-Agent": UA}, timeout=10)
    res.raise_for_status()
    return res.json().get("result") or {}


def starter_line(p):
    pick = lambda *ks: next((str(p[k]) for k in ks if p.get(k) not in (None, "")), "")
    return {"sp": pick("name"), "pid": pick("pcode", "playerCode"), "ip": pick("inn"), "np": pick("bf"),
            "h": pick("hit"), "bb": pick("bb"), "hbp": pick("hp"), "er": pick("er"), "k": pick("kk"), "hr": pick("hr")}


def apply_detail(g):
    """네이버 응답으로 경기 한 줄을 채운다."""
    nid = g["id"] + g["date"][:4]
    info = naver(nid).get("game") or {}
    code = info.get("statusCode") or ""
    if code == "CANCEL":
        g["status"] = "취소"
        return
    if code == "RESULT":
        box = ((naver(nid + "/record").get("recordData") or {}).get("pitchersBoxscore")) or {}
        g["status"] = "종료"
        g["as"], g["hs"] = info.get("awayTeamScore", g["as"]), info.get("homeTeamScore", g["hs"])
        for side, key in (("a", "away"), ("h", "home")):
            if box.get(key):
                g.update({f"{side}_{k}": v for k, v in starter_line(box[key][0]).items()})
        return
    if g["status"] != "종료":
        g["status"] = "예정" if code in ("", "BEFORE", "READY") else "진행"
        for side, key in (("a", "awayStarterName"), ("h", "homeStarterName")):
            name = (info.get(key) or "").strip()
            if name and name != "-":
                g[side + "_sp"] = name


# ── 갱신 ──────────────────────────────────────────────────────────────────
def update(season, today):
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

    lo, hi = (today - timedelta(days=7)).isoformat(), (today + timedelta(days=5)).isoformat()
    score = {s["id"]: s["score"] for s in listed}
    checked = failed = 0
    for g in games.values():
        past = g["date"] < today.isoformat()
        unresolved = past and g["status"] in ("예정", "진행")
        no_starter = g["status"] == "종료" and not (g["a_sp"] and g["h_sp"])
        if not (lo <= g["date"] <= hi or unresolved or no_starter):
            continue
        checked += 1
        try:
            apply_detail(g)
        except (requests.RequestException, ValueError, KeyError) as e:
            failed += 1
            print(f'  상세 실패 {g["id"]}: {e}')
            # 네이버가 막혀도 KBO에 점수가 있으면 결과만이라도 남긴다
            if past and score.get(g["id"]) and g["status"] != "종료":
                g["status"], (g["as"], g["hs"]) = "종료", score[g["id"]]
    save(season, games)
    print(f"{season}: {len(games)}경기 (상세 확인 {checked}, 실패 {failed})")


if __name__ == "__main__":
    today = today_kst()
    seasons = [int(a) for a in sys.argv[1:]] or [today.year] + ([today.year + 1] if today.month >= 11 else [])
    for s in seasons:
        update(s, today)
