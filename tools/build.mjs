// data/ 의 원본을 화면이 읽는 web/data/*.json 으로 바꾼다.   node tools/build.mjs
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { offRoster, isoDay, dayNum } from '../web/engine.js';
import { TEAMS, readJson, loadGames, loadRoster } from './lib.mjs';
import { evaluate } from './evaluate.mjs';

const root = new URL('../', import.meta.url);
const file = (p) => new URL(p, root);
const csv = (p) => {
  if (!existsSync(file(p))) return [];
  const [head, ...rows] = new TextDecoder().decode(readFileSync(file(p))).trim().split(/\r?\n/).map((l) => l.split(','));
  return rows.map((r) => Object.fromEntries(head.map((k, i) => [k, r[i] ?? ''])));
};
const num = (v) => (v === '' || v === undefined ? null : +v);
const model = readJson('web/model.json');
const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

const line = (r, s) => {
  const o = {};
  for (const k of ['sp', 'pid', 'ip']) if (r[`${s}_${k}`]) o[k] = r[`${s}_${k}`];
  for (const k of ['np', 'h', 'bb', 'hbp', 'er']) if (r[`${s}_${k}`] !== '') o[k] = +r[`${s}_${k}`];
  return o;
};

/** 내용이 같으면 파일을 건드리지 않는다 (불필요한 커밋과 배포 방지) */
function write(path, data) {
  const next = JSON.stringify(data) + '\n';
  if (existsSync(file(path)) && readFileSync(file(path), 'utf8') === next) return false;
  writeFileSync(file(path), next);
  return true;
}

const seasons = readdirSync(file('data/')).map((f) => f.match(/^games_(\d{4})\.csv$/)?.[1]).filter(Boolean).map(Number).sort();
const overrides = csv('data/overrides.csv');
let changed = false;

for (const season of seasons) {
  const games = csv(`data/games_${season}.csv`).map((r) => ({
    id: r.id, date: r.date, no: +r.no || 0, time: r.time, venue: r.venue, away: r.away, home: r.home, status: r.status,
    as: num(r.as), hs: num(r.hs), a: line(r, 'a'), h: line(r, 'h'),
  }));
  const roster = loadRoster(season);
  const last = Object.keys(roster).sort().pop();
  const off = {};
  // 시즌이 끝난 뒤에는 말소 정보가 의미 없다
  if (last && games.some((g) => g.status === '예정')) {
    for (const t of TEAMS) {
      off[t] = Object.fromEntries(Object.entries(offRoster(roster, t, dayNum(last))).map(([n, d]) => [n, isoDay(d)]));
    }
  }
  const pitchers = {};
  for (const p of csv(`data/pitchers_${season}.csv`)) {
    const key = `${p.team}|${p.name}`;
    // 같은 팀 동명이인은 누구 기록인지 알 수 없으므로 보여주지 않는다
    pitchers[key] = key in pitchers ? null : { war: num(p.war), fip: num(p.fip), k: num(p.k), bb: num(p.bb) };
  }
  let accuracy = null;
  if (season === model.trainedOn) {
    if (existsSync(file(`data/accuracy_${season}.json`))) accuracy = readJson(`data/accuracy_${season}.json`);
  } else if (games.filter((g) => g.status === '종료').length >= 50) {
    accuracy = { season, method: 'live', ...evaluate(loadGames(season), roster, () => model.weights, { compare: true }) };
  }
  if (write(`web/data/season-${season}.json`, {
    season, games, off, pitchers, accuracy,
    rosterDate: last ?? null,
    changes: overrides.filter((o) => !o.date || o.date.startsWith(String(season))),
  })) changed = true;
}

const indexPath = 'web/data/index.json';
const old = existsSync(file(indexPath)) ? readJson(indexPath) : null;
// 바뀐 게 없어도 일주일에 한 번은 갱신해 GitHub 예약 실행이 60일 뒤 꺼지는 것을 막는다
const stale = !old || Date.now() - Date.parse(old.updatedAt) > 7 * 864e5;
if (changed || stale || JSON.stringify(old.seasons) !== JSON.stringify(seasons)) {
  write(indexPath, { seasons, updatedAt: new Date().toISOString() });
}
console.log(today, '시즌', seasons.join(', '), changed ? '갱신됨' : '변경 없음');
