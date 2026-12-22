import { loadGames, loadRoster, cases, samples, staleSamples, fit, OTHER, dayNum } from './lib.mjs';
import { predict, FEATURES } from '../web/engine.js';
const G=loadGames(2026), R=process.argv[2]==='noroster'?{}:loadRoster(2026);
const cut='2026-07-16';
const pre=G.filter(g=>g.date<cut);
const variants={h1:()=>samples(cases(pre,R,1)), mix:()=>[1,2,3,5].flatMap(h=>staleSamples(pre,R,h))};
for(const [n,f] of Object.entries(variants)){
  const w=fit(f(), n==='mix'?3:1);
  console.log(n,FEATURES.map((k,i)=>k+':'+w[i].toFixed(2)).join(' '));
  for(const h of [1,2,3,4,5,8]){
    const cs=cases(G,R,h).filter(c=>c.target.date>=cut);
    let t1=0,t2=0,t3=0,ll=0,bins=[0,0,0,0].map(()=>[0,0,0]);
    for(const c of cs){
      const r=predict(c.starts,c.future,{off:c.off,rained:h===1?c.rained:null},w,{sims:300})[c.target.id];
      const nm=r.ranked.filter(x=>x.name!==OTHER); const k=nm.findIndex(x=>x.name===c.target.sp);
      t1+=k===0;t2+=k>=0&&k<2;t3+=k>=0&&k<3;
      const p=nm[0]?.p||0;const b=bins[p<.4?0:p<.6?1:p<.8?2:3];b[0]++;b[1]+=p;b[2]+=k===0;
    }
    const N=cs.length;console.log(' h'+h,N,(t1/N).toFixed(3),(t2/N).toFixed(3),(t3/N).toFixed(3),'calib',bins.map(b=>b[0]?`${b[0]}:${(b[1]/b[0]).toFixed(2)}/${(b[2]/b[0]).toFixed(2)}`:'-').join(' '));
  }
}
