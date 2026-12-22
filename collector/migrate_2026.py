"""예전 로테이션_마스터데이터.csv → data/games_2026.csv (한 번만 실행)."""
import csv
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from common import DATA, ROOT, TEAMS  # noqa: E402
from games import FIELDS, save  # noqa: E402

STATUS = {"우천취소": "취소"}
rows = list(csv.DictReader((ROOT / "로테이션_마스터데이터.csv").open(encoding="utf-8-sig")))
by = {(r["날짜"], r["팀"]): r for r in rows}
v = lambda x: "" if x in ("-", None) else x
games = {}
for r in rows:
    if r["구장"] != "원정" or r["팀"] not in TEAMS:
        continue
    o = by[(r["날짜"], r["상대팀"])]
    g = dict.fromkeys(FIELDS, "")
    g.update(date=r["날짜"], no=0, away=r["팀"], home=r["상대팀"], status=STATUS.get(r["상태"], r["상태"]))
    g["id"] = f'{r["날짜"].replace("-", "")}{TEAMS[r["팀"]]}{TEAMS[r["상대팀"]]}0'
    g["as"], g["hs"] = v(r["득점"]), v(r["실점"])
    for s, x in (("a", r), ("h", o)):
        g.update({f"{s}_sp": v(x["선발투수"]), f"{s}_ip": v(x["이닝"]), f"{s}_np": v(x["투구수"]),
                  f"{s}_h": v(x["피안타"]), f"{s}_bb": v(x["사사구"]), f"{s}_er": v(x["자책점"])})
    games[g["id"]] = g
save(2026, games)
print(len(games), "경기")

# 투수 심화 기록: 예전 파일에는 팀이 없어서 등판 기록으로 팀을 찾고, 여러 팀에 같은 이름이 있으면 뺀다
teams = {}
for g in games.values():
    for side, t in (("a", g["away"]), ("h", g["home"])):
        if g[side + "_sp"]:
            teams.setdefault(g[side + "_sp"], set()).add(t)
with (DATA / "pitchers_2026.csv").open("w", encoding="utf-8-sig", newline="") as f:
    w = csv.writer(f, lineterminator="\n")
    w.writerow(["team", "name", "pid", "war", "fip", "k", "bb"])
    for r in csv.DictReader((ROOT / "pitcher_advanced_stats.csv").open(encoding="utf-8-sig")):
        t = teams.get(r["선발투수"], set())
        if len(t) == 1:
            w.writerow([*t, r["선발투수"], "", r["WAR"], r["FIP"], r["K%"], r["BB%"]])
