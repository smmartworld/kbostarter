import requests,json,re,time,sys
sys.path.insert(0,'collector')
from common import UA
o=open('data/probe.txt','w')
# 1) 예전 수집기와 똑같은 헤더로 네이버가 응답하는지 (상태만)
for n,h in(('old games',{'User-Agent':'Mozilla/5.0'}),('old stats',{"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36","Referer":"https://m.sports.naver.com/"})):
    t=time.time()
    try: r=requests.get('https://api-gw.sports.naver.com/schedule/games/20261012KTSS02026',headers=h,timeout=15);s=r.status_code
    except Exception as e: s=type(e).__name__
    print(n,s,round(time.time()-t,1),file=o)
# 2) KBO 공식
B='https://www.koreabaseball.com';H={'User-Agent':UA,'X-Requested-With':'XMLHttpRequest','Referer':B+'/Schedule/GameCenter/Main.aspx'}
def post(p,d):
    try:
        r=requests.post(B+p,data=d,headers=H,timeout=20);return r.status_code,r.text
    except Exception as e: return type(e).__name__,''
for d in('20261012','20260809','20270320'):
    s,t=post('/ws/Main.asmx/GetKboGameList',{'leId':'1','srId':'0,1,3,4,5,6,7,8,9','date':d});print('LIST',d,s,len(t),t[:3500] if d!='20260809' else t[:1800],file=o)
s,t=post('/ws/Schedule.asmx/GetBoxScoreScroll',{'leId':'1','srId':'0','seasonId':'2026','gameId':'20261012KTSS0'});print('BOX',s,len(t),file=o)
i=t.find('arrPitcher');print(t[:200],'...',t[i:i+6000],file=o)
