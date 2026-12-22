import { readFileSync, existsSync } from 'node:fs';
import { TextDecoder } from 'node:util';
import { teamGames, startsOf, candidates, rainedOut, offRoster, dayNum, OTHER, FEATURES, MIN_STARTS } from '../web/engine.js';

export const TEAMS = ['삼성', 'LG', 'KT', 'KIA', '두산', '한화', 'NC', '롯데', 'SSG', '키움'];
const root = new URL('../', import.meta.url);
export const readJson = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));

export function loadGames(season) {
  const [head, ...rows] = new TextDecoder().decode(readFileSync(new URL(`data/games_${season}.csv`, root))).trim().split('\n').map((l) => l.split(','));
  return rows.map((r) => {
    const o = Object.fromEntries(head.map((k, i) => [k, r[i]]));
    return { id: o.id, date: o.date, no: +o.no, away: o.away, home: o.home, status: o.status, a: { sp: o.a_sp }, h: { sp: o.h_sp } };
  });
}
export function loadRoster(season) {
  const p = `data/roster_${season}.json`;
  return existsSync(new URL(p, root)) ? readJson(p) : {};
}

/** 팀별로, 끝난 경기마다 "h경기 전까지만 아는 상태"를 만든다. */
export function cases(games, roster, h, minStarts = MIN_STARTS) {
  const out = [];
  for (const team of TEAMS) {
    const list = teamGames(games, team);
    const played = list.filter((g) => g.status === '종료' && g.sp);
    const off = {};
    for (let i = Math.max(minStarts, h); i < played.length; i++) {
      const cut = played[i - h];
      const target = played[i];
      if (cut.day === target.day) continue;
      off[cut.day] ??= offRoster(roster, team, cut.day);
      const starts = startsOf(list.filter((g) => g.day <= cut.day));
      if (starts.length < minStarts) continue;
      // 그때는 나중에 취소될 줄 몰랐으므로 취소 경기도 예정으로 본다
      const future = list.filter((g) => g.day > cut.day && (g.day < target.day || g.id === target.id));
      out.push({
        team, target, starts, off: off[cut.day],
        rained: rainedOut(list, cut.day, target.day - 1),
        future: future.map((g) => ({ id: g.id, day: g.day })),
      });
    }
  }
  return out;
}

/** 소프트맥스 회귀. samples: [{ X: [특징배열], y: 정답 위치 }] */
export function fit(samples, l2 = 1, iters = 400) {
  const n = FEATURES.length;
  const w = new Float64Array(n), m = new Float64Array(n), v = new Float64Array(n);
  for (let it = 1; it <= iters; it++) {
    const g = Float64Array.from(w, (x) => x * l2);
    for (const { X, y } of samples) {
      const s = X.map((x) => { let t = 0; for (let j = 0; j < x.length; j += 2) t += x[j + 1] * w[x[j]]; return t; });
      const mx = Math.max(...s); let z = 0;
      const e = s.map((q) => { const r = Math.exp(q - mx); z += r; return r; });
      for (let i = 0; i < X.length; i++) {
        const c = e[i] / z - (i === y ? 1 : 0);
        for (let j = 0; j < X[i].length; j += 2) g[X[i][j]] += c * X[i][j + 1];
      }
    }
    const lr = 0.05 * (it < iters * 0.7 ? 1 : 0.2);
    for (let j = 0; j < n; j++) {
      m[j] = 0.9 * m[j] + 0.1 * g[j]; v[j] = 0.999 * v[j] + 0.001 * g[j] * g[j];
      w[j] -= (lr * (m[j] / (1 - 0.9 ** it))) / (Math.sqrt(v[j] / (1 - 0.999 ** it)) + 1e-8);
    }
  }
  return [...w].map((x) => Math.round(x * 1000) / 1000);
}

export function samples(cs, { rainedKnown = true } = {}) {
  return cs.map((c) => {
    const cand = candidates(c.starts, c.target.day, { off: c.off, rained: rainedKnown ? c.rained : null });
    let y = cand.findIndex((x) => x.name === c.target.sp);
    if (y < 0) y = cand.length - 1; // OTHER
    return { X: cand.map((x) => x.x), y };
  });
}

/** h경기 뒤를 학습할 때 쓰는 표본: 사이 경기 결과는 실제로 채우고 명단만 h경기 전 것을 쓴다. */
export function staleSamples(games, roster, h) {
  const near = new Map(cases(games, roster, 1).map((c) => [c.team + c.target.id, c]));
  return samples(cases(games, roster, h).flatMap((c) => {
    const n = near.get(c.team + c.target.id);
    return n ? [{ ...n, off: c.off }] : [];
  }));
}
export { OTHER, dayNum };
