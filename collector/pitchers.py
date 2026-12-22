"""네이버 투수 시즌 기록(WAR·K%·BB%)과 직접 계산한 FIP → data/pitchers_<시즌>.csv

이름만으로는 동명이인을 구분할 수 없어서 팀까지 함께 저장한다.
"""
import csv
import sys
import time
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).parent))
from common import DATA, TEAMS, UA, today_kst  # noqa: E402

URL = ("https://api-gw.sports.naver.com/statistics/categories/kbo/seasons/{season}/players"
       "?sortField=pitcherEra&sortDirection=asc&playerType=PITCHER&gameType=REGULAR_SEASON&page={page}&pageSize=200")
CODE = {v: k for k, v in TEAMS.items()}


def innings(s):
    whole, _, frac = str(s or "0").strip().partition(" ")
    if "/" in whole:
        whole, frac = "0", whole
    n, _, d = frac.partition("/")
    return float(whole or 0) + (float(n) / float(d) if d else 0)


def team_of(p):
    for k in ("teamName", "teamShortName", "teamId", "teamCode"):
        v = str(p.get(k) or "").strip()
        for t in TEAMS:
            if v == t or v.startswith(t + " ") or CODE.get(v) == t:
                return t
    return ""


def get(url):
    for attempt in range(3):
        try:
            res = requests.get(url, timeout=30, headers={"User-Agent": UA, "Referer": "https://m.sports.naver.com/"})
            res.raise_for_status()
            return res
        except requests.RequestException:
            if attempt == 2:
                raise
            time.sleep(5)


def fetch(season):
    players, seen = [], set()
    for page in range(1, 6):
        res = get(URL.format(season=season, page=page))
        rows = (res.json().get("result") or {}).get("seasonPlayerStats") or []
        fresh = [p for p in rows if (p.get("playerId"), p.get("playerName"), team_of(p)) not in seen]
        seen |= {(p.get("playerId"), p.get("playerName"), team_of(p)) for p in fresh}
        players += fresh
        if len(rows) < 200 or not fresh:
            break
    return players


def main(season):
    players = fetch(season)
    ip = sum(innings(p.get("pitcherInning")) for p in players)
    if not ip:
        print(f"{season}: 투수 기록 없음, 기존 파일 유지")
        return
    total = lambda k: sum(p.get(k) or 0 for p in players)
    raw = lambda hr, bb, hp, k, n: (13 * hr + 3 * (bb + hp) - 2 * k) / n
    keys = ("pitcherHr", "pitcherBb", "pitcherHp", "pitcherKk")
    const = total("pitcherEr") * 9 / ip - raw(*map(total, keys), ip)
    num = lambda v, d: "" if v is None else round(float(v), d)
    rows = []
    for p in players:
        n = innings(p.get("pitcherInning"))
        rows.append([
            team_of(p), (p.get("playerName") or "").strip(), p.get("playerId") or "",
            num(p.get("pitcherWar"), 2), round(raw(*(p.get(k) or 0 for k in keys), n) + const, 2) if n else "",
            num(p.get("pitcherPaKkRate"), 1), num(p.get("pitcherPaBbRate"), 1),
        ])
    with (DATA / f"pitchers_{season}.csv").open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["team", "name", "pid", "war", "fip", "k", "bb"])
        w.writerows(sorted(rows, key=lambda r: (r[0], r[1], str(r[2]))))
    print(f"{season}: 투수 {len(rows)}명, 팀 확인 {sum(bool(r[0]) for r in rows)}명")


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else today_kst().year)
