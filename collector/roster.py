"""KBO '선수 등록 현황'에서 날짜별 1군 투수 명단을 모은다.

data/roster_<시즌>.json : { "2026-04-01": { "삼성": ["원태인", ...], ... }, ... }
실행: python collector/roster.py [시작일 종료일]   (생략하면 최근 3일)
"""
import json
import re
import sys
import time
from datetime import date, timedelta
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).parent))
from common import DATA, TEAMS, UA, today_kst  # noqa: E402

URL = "https://www.koreabaseball.com/Player/RegisterAll.aspx"
PREFIX = "ctl00$ctl00$ctl00$cphContents$cphContents$cphContents$"
TABLE = re.compile(r'<table class="tData tDays".*?</table>', re.S)


def hidden(html):
    out = {}
    for tag in re.findall(r"<input[^>]+>", html):
        if 'type="hidden"' not in tag:
            continue
        name = re.search(r'name="([^"]+)"', tag)
        value = re.search(r'value="([^"]*)"', tag)
        if name:
            out[name.group(1)] = value.group(1) if value else ""
    return out


def parse(html):
    """응답이 담고 있는 날짜와 팀별 투수 명단. 명단이 비어 있는 팀은 뺀다."""
    day = hidden(html).get(PREFIX + "hfSearchDate", "")
    teams = {}
    for table in TABLE.findall(html):
        team = re.search(r'class="fir">\s*([^<\s]+)', table)
        cells = re.findall(r"<td.*?</td>", table, re.S)
        if not team or len(cells) < 3 or team.group(1) not in TEAMS:
            continue
        names = re.findall(r"<li>\s*([^<(]+?)\s*\(", cells[2])
        if names:
            teams[team.group(1)] = names
    return day, teams


def collect(start, end):
    session = requests.Session()
    session.headers["User-Agent"] = UA
    html = session.get(URL, timeout=20).text
    result, d = {}, start
    while d <= end:
        want = d.strftime("%Y%m%d")
        form = hidden(html)
        form[PREFIX + "hfSearchDate"] = want
        form["__EVENTTARGET"] = PREFIX + "btnSearch"
        form["__EVENTARGUMENT"] = ""
        try:
            res = session.post(URL, data=form, headers={"Referer": URL}, timeout=20)
            res.raise_for_status()
            got, teams = parse(res.text)
            # 서버가 다른 날짜를 돌려주면 그날 명단으로 저장하지 않는다
            if got == want and teams:
                result[d.isoformat()] = teams
                html = res.text
            else:
                print(f"  {d} 명단 없음 (응답 날짜 {got or '?'})")
        except requests.RequestException as e:
            print(f"  {d} 실패: {e}")
            html = session.get(URL, timeout=20).text
        time.sleep(0.4)
        d += timedelta(days=1)
    return result


def save(result):
    for season in sorted({d[:4] for d in result}):
        path = DATA / f"roster_{season}.json"
        old = json.loads(path.read_text("utf-8")) if path.exists() else {}
        for d, teams in result.items():
            if d.startswith(season):
                old[d] = {**old.get(d, {}), **teams}
        lines = [f'"{d}":{json.dumps(old[d], ensure_ascii=False, separators=(",", ":"))}' for d in sorted(old)]
        path.write_text("{\n" + ",\n".join(lines) + "\n}\n", "utf-8")
        print(f"등록 명단 {season}: {len(old)}일치")


if __name__ == "__main__":
    if len(sys.argv) == 3:
        a, b = map(date.fromisoformat, sys.argv[1:])
    else:
        b = today_kst()
        a = b - timedelta(days=2)
        path = DATA / f"roster_{b.year}.json"
        if path.exists():  # 며칠 멈춰 있었다면 빠진 날부터 (최대 2주)
            last = date.fromisoformat(max(json.loads(path.read_text("utf-8"))))
            a = max(min(a, last), b - timedelta(days=14))
    save(collect(a, b))
