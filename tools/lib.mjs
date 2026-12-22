import { readFileSync, existsSync } from 'node:fs';
import { TextDecoder } from 'node:util';
import { teamGames, startsOf, candidates, rainedOut, offRoster, dayNum, OTHER, FEATURES, MIN_STARTS } from '../web/engine.js';

export const TEAMS = ['삼성', 'LG', 'KT', 'KIA', '두산', '한화', 'NC', '롯데', 'SSG', '키움'];
const root = new URL('../', import.meta.url);
export const readJson = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));

export function loadGames(season) {
  const [head, ...rows] = new TextDecoder().decode(readFileSync(new URL(`data/games_${season}.csv`, root))).trim().split('\n').map((l) => l.split(','));
  return separate(rows.map((r) => Object.fromEntries(head.map((k, i) => [k, r[i] ?? ''])))).map((o) => {
    return { id: o.id, date: o.date, no: +o.no, away: o.away, home: o.home, status: o.status, a: { sp: o.a_sp }, h: { sp: o.h_sp } };
  });
}
/** 같은 팀에 이름이 같은 선발이 둘 이상이면 선수 번호로 나눠 A, B 를 붙인다. */
export function separate(rows) {
  const ids = {};
  for (const r of rows) for (const [s, t] of [['a', r.away], ['h', r.home]]) {
    if (r[`${s}_sp`] && r[`${s}_pid`]) (ids[`${t}|${r[`${s}_sp`]}`] ??= new Set()).add(r[`${s}_pid`]);
  }
  for (const r of rows) for (const [s, t] of [['a', r.away], ['h', r.home]]) {
    const set = ids[`${t}|${r[`${s}_sp`]}`];
    if (set?.size > 1) r[`${s}_sp`] += ` ${'ABCD'[Math.max(0, [...set].indexOf(r[`${s}_pid`]))]}`;
  }
  return rows;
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

export function samples(cs) {
  return cs.map((c) => {
    const cand = candidates(c.starts, c.target.day, { off: c.off, rained: c.rained });
    const i = cand.findIndex((x) => x.name === c.target.sp);
    return { X: cand.map((x) => x.x), y: i < 0 ? cand.length - 1 : i }; // 후보에 없으면 대체 선발
  });
}

// 학습한 그대로 쓰면 확률이 실제 적중률보다 높게 나와서 조금 낮춘다 (evaluate.mjs 로 확인)
const TEMPERATURE = 0.8;
export const train = (games, roster) =>
  fit(samples(cases(games, roster, 1))).map((x) => Math.round(x * TEMPERATURE * 1000) / 1000);

export { OTHER, dayNum };
