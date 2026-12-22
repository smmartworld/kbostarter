from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
WEB = ROOT / "web" / "data"
DATA.mkdir(exist_ok=True)
WEB.mkdir(parents=True, exist_ok=True)
KST = timezone(timedelta(hours=9))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"

# 팀 이름 → 네이버 경기 ID에 쓰는 코드
TEAMS = {
    "삼성": "SS", "LG": "LG", "KT": "KT", "KIA": "HT", "두산": "OB",
    "한화": "HH", "NC": "NC", "롯데": "LT", "SSG": "SK", "키움": "WO",
}


def now_kst():
    return datetime.now(KST)


def today_kst():
    return now_kst().date()
