// 끝난 경기를 "그 시점에 알 수 있던 정보만으로" 다시 예측해 적중률을 잰다.
//   node tools/evaluate.mjs 2026   → 매달 그 전까지의 경기만 학습해서 평가 (학습 시즌용)
//   build.mjs 는 새 시즌을 web/model.json 으로 평가한다.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { predict, OTHER } from '../web/engine.js';
import { loadGames, loadRoster, cases, train } from './lib.mjs';

export const HORIZONS = [1, 2, 3, 4, 5];
const BINS = [[0, 0.4], [0.4, 0.6], [0.6, 0.8], [0.8, 1.01]];

/** 비교용: 예전 Streamlit 앱(V4.2)의 규칙. */
function oldEngine(starts, future) {
  const recent = [...new Set(starts.slice(-24).reverse().map((s) => s.sp))].slice(0, 6);
  const role = {}, last = {};
  for (const p of recent) {
    const i = starts.findLastIndex((s) => s.sp === p);
    const missed = starts.length - 1 - i;
    if (missed > 10) continue;
    role[p] = missed <= 5 ? 0 : 1;
    last[p] = starts[i].day;
  }
  let pick = null;
  for (const f of future) {
    pick = null;
    for (const [r, min] of [[0, 5], [1, 5], [0, 4], [1, 4]]) {
      const ok = Object.keys(role).filter((p) => role[p] === r && f.day - last[p] - 1 >= min);
      if (ok.length) { pick = ok.sort((a, b) => last[a] - last[b] || (a < b ? -1 : 1))[0]; break; }
    }
    if (pick) { last[pick] = f.day; role[pick] = 0; }
  }
  return pick;
}

export function evaluate(games, roster, weightsFor, { from = '', compare = false } = {}) {
  const byHorizon = {}, log = [];
  const bins = BINS.map(() => ({ n: 0, p: 0, hit: 0 }));
  for (const h of HORIZONS) {
    const s = { n: 0, top1: 0, top3: 0, old: 0, naive: 0 };
    for (const c of cases(games, roster, h)) {
      if (c.target.date < from) continue;
      const ctx = { off: c.off, rained: h === 1 ? c.rained : null };
      const r = predict(c.starts, c.future, ctx, weightsFor(c.target.date), { sims: 300 })[c.target.id];
      const names = r.ranked.filter((x) => x.name !== OTHER);
      const at = names.findIndex((x) => x.name === c.target.sp);
      s.n++;
      const pick = names.find((x) => x.name === r.pick) ?? names[0];
      const ok = pick?.name === c.target.sp;
      if (ok) s.top1++;
      if (at >= 0 && at < 3) s.top3++;
      if (compare) {
        if (oldEngine(c.starts, c.future) === c.target.sp) s.old++;
        if (c.starts.at(-5 + ((c.future.length - 1) % 5))?.sp === c.target.sp) s.naive++;
      }
      const p = pick?.p ?? 0;
      const b = bins[BINS.findIndex(([lo, hi]) => p >= lo && p < hi)];
      b.n++; b.p += p; if (ok) b.hit++;
      if (h === 2) log.push({ date: c.target.date, team: c.team, opp: c.target.opp, pick: pick?.name ?? null, p: +p.toFixed(2), actual: c.target.sp });
    }
    byHorizon[h] = s;
  }
  log.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return {
    byHorizon,
    bins: bins.map((b, i) => ({ lo: BINS[i][0], hi: Math.min(1, BINS[i][1]), n: b.n, p: b.n ? +(b.p / b.n).toFixed(3) : 0, hit: b.n ? +(b.hit / b.n).toFixed(3) : 0 })),
    log: log.slice(0, 60),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const season = +process.argv[2] || 2026;
  const games = loadGames(season), roster = loadRoster(season);
  const steps = [`${season}-07-16`, `${season}-08-01`, `${season}-09-01`];
  const weights = steps.map((d) => train(games.filter((g) => g.date < d), roster));
  const result = {
    season, from: steps[0], method: 'forward',
    ...evaluate(games, roster, (d) => weights[steps.findLastIndex((s) => d >= s)], { from: steps[0], compare: true }),
  };
  writeFileSync(new URL(`../data/accuracy_${season}.json`, import.meta.url), JSON.stringify(result) + '\n');
  for (const [h, s] of Object.entries(result.byHorizon)) {
    const pct = (k) => (100 * s[k] / s.n).toFixed(1).padStart(5);
    console.log(`${h}경기 뒤  n=${s.n}  1순위 ${pct('top1')}  3순위 안 ${pct('top3')}  | 예전 엔진 ${pct('old')}  5경기 전 선발 ${pct('naive')}`);
  }
  console.table(result.bins);
}
