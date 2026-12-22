"""수집 코드 회귀 확인: 이미 저장된 경기를 새 코드로 다시 받아 값이 같은지만 본다."""
import sys
sys.path.insert(0, "collector")
from games import FIELDS, apply_detail, load
out = []
g26 = load(2026)
ids = list(g26)
for i in (ids[0], ids[300], ids[600], ids[-1], next(k for k in ids if g26[k]["status"] == "취소")):
    old = g26[i]
    new = {**dict.fromkeys(FIELDS, ""), **{k: old[k] for k in ("id", "date", "no", "time", "venue", "away", "home")}, "status": "예정"}
    try:
        apply_detail(new)
    except Exception as e:
        out.append(f"{i} 오류 {type(e).__name__}")
        continue
    diff = [k for k in FIELDS if old[k] and str(new[k]) != old[k] and not k.endswith("_bb")]
    filled = [k for k in ("a_pid", "a_bb", "a_hbp", "a_k", "a_hr") if new[k] != ""]
    out.append(f"{i} 다른 항목 {diff} 새로 채워진 항목 {filled}")
open("data/check.txt", "w").write("\n".join(out) + "\n")
