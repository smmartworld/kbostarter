import requests,re,json
S=requests.Session();S.headers['User-Agent']='Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
B='https://www.koreabaseball.com'
o=open('probe/out.txt','w')
for m in ('03','06','09'):
    r=S.post(B+'/ws/Schedule.asmx/GetScheduleList',data={'leId':'1','srIdList':'0,9,6','seasonId':'2027','gameMonth':m,'teamId':''},headers={'X-Requested-With':'XMLHttpRequest','Referer':B+'/Schedule/Schedule.aspx'},timeout=15)
    j=r.json();print(m,r.status_code,len(j.get('rows',[])),json.dumps(j.get('rows',[])[:3],ensure_ascii=False)[:3000],file=o)
for p in ('/Player/Register.aspx','/Player/RegisterAll.aspx'):
    r=S.get(B+p,timeout=15);t=r.text
    print('=====',p,r.status_code,len(t),file=o)
    print([ (n,v[:40]) for n,v in re.findall(r'<input[^>]*name="([^"]+)"[^>]*?(?:value="([^"]*)")?[^>]*>',t)],file=o)
    print(re.findall(r'__doPostBack[^<]{0,120}',t)[:12],file=o)
    open('probe/'+p.split('/')[-1]+'.html','w').write(re.sub(r'(__VIEWSTATE"[^>]*value=")[^"]+',r'\1X',t))
