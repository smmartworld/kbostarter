import sys;sys.path.insert(0,'collector')
from roster import *
s=requests.Session();s.headers['User-Agent']=UA
o=open('data/dbg.txt','w')
r=s.get(URL,timeout=20);h=r.text;print(r.status_code,parse(h)[0],{k:len(v) for k,v in hidden(h).items()},file=o)
def go(n,**kw):
    f=hidden(h);f[PREFIX+'hfSearchDate']='20260610';f.update(kw)
    r=s.post(URL,data=f,headers={'Referer':URL},timeout=20);d,t=parse(r.text);print(n,r.status_code,r.url,len(r.text),d,{k:len(v) for k,v in t.items()},re.findall(r'<title>.*?</title>',r.text,re.S)[:1],file=o)
    return r.text
go('target',__EVENTTARGET=PREFIX+'btnSearch',__EVENTARGUMENT='')
t=go('button',**{PREFIX+'btnSearch':''})
go('ajax',**{PREFIX+'ScriptManager1':PREFIX+'udpRecord|'+PREFIX+'btnSearch','__EVENTTARGET':PREFIX+'btnSearch','__ASYNCPOST':'true'})
i=t.find('cphContents_btnNextDate');print(re.sub(r'\s+',' ',t[max(0,i-900):i]),file=o)
