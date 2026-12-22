// 월별로 그 전까지의 경기만 학습해서 평가
import { loadGames, loadRoster, cases, samples, staleSamples, fit, OTHER } from './lib.mjs';
import { predict, FEATURES } from '../web/engine.js';
const G=loadGames(2026), R=process.argv[2]==='noroster'?{}:loadRoster(2026);
const mode=process.argv[3]||'h1', L2=+(process.argv[4]||1), T=+(process.argv[5]||1);
const months=['2026-07-16','2026-08-01','2026-09-01','2026-10-13'];
const agg={};
for(let m=0;m<3;m++){
  const pre=G.filter(g=>g.date<months[m]);
  const S=mode==='h1'?samples(cases(pre,R,1)):[1,2,3,5].flatMap(h=>staleSamples(pre,R,h));
  let w=fit(S,mode==='h1'?L2:L2*4);
  if(m===2)console.log(FEATURES.map((k,i)=>k+':'+w[i].toFixed(2)).join(' '));
  w=w.map(x=>x*T);
  for(const h of [1,2,3,4,5]){
    const a=agg[h]??={n:0,t1:0,t2:0,t3:0,oth:0,othp:0,b:[0,0,0,0].map(()=>[0,0,0])};
    for(const c of cases(G,R,h).filter(c=>c.target.date>=months[m]&&c.target.date<months[m+1])){
      const r=predict(c.starts,c.future,{off:c.off,rained:h===1?c.rained:null},w,{sims:200})[c.target.id];
      const nm=r.ranked.filter(x=>x.name!==OTHER); const k=nm.findIndex(x=>x.name===c.target.sp);
      a.n++;a.t1+=k===0;a.t2+=k>=0&&k<2;a.t3+=k>=0&&k<3;a.oth+=k<0;a.othp+=r.ranked.find(x=>x.name===OTHER)?.p||0;
      const p=nm[0]?.p||0;const b=a.b[p<.4?0:p<.6?1:p<.8?2:3];b[0]++;b[1]+=p;b[2]+=k===0;
    }
  }
}
for(const h in agg){const a=agg[h],N=a.n;console.log('h'+h,N,(a.t1/N).toFixed(3),(a.t2/N).toFixed(3),(a.t3/N).toFixed(3),'other',(a.othp/N).toFixed(2)+'/'+(a.oth/N).toFixed(2),a.b.map(b=>b[0]?`${b[0]}:${(b[1]/b[0]).toFixed(2)}/${(b[2]/b[0]).toFixed(2)}`:'-').join(' '));}
