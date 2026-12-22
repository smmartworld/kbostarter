// 선발 예측 엔진. 브라우저 화면과 tools/의 백테스트가 이 파일 하나를 같이 쓴다.
//
// 1) 팀의 최근 24경기 선발을 후보로 두고, 후보마다 휴식일·거른 경기 수·최근 등판 횟수·
//    1군 등록 여부 같은 특징을 만든다.
// 2) 지난 시즌 기록으로 학습한 가중치(model.json)로 점수를 매겨 확률로 바꾼다.
//    후보 밖의 투수(대체 선발)가 나올 확률도 OTHER 로 함께 계산한다.
// 3) 다음 경기부터 차례로 선발을 뽑는 시뮬레이션을 여러 번 돌려, 경기마다 누가 몇 번
//    뽑혔는지를 확률로 쓴다. 앞 경기 결과가 뒤 경기 휴식일에 그대로 반영된다.

export const OTHER = '대체 선발';
const WINDOW = 24;
const DAY = 86400000;

export const dayNum = (iso) => Math.round(Date.parse(iso + 'T00:00:00Z') / DAY);
export const isoDay = (n) => new Date(n * DAY).toISOString().slice(0, 10);

/** 같은 팀 동명이인은 '박준영 A', '박준영 B' 로 나눠 두므로, 명단에서 찾을 때는 원래 이름을 쓴다. */
export const baseName = (name) => name.replace(/ [A-D]$/, '');

/** 한 팀의 경기만 날짜순으로 뽑는다. */
export function teamGames(games, team) {
  return games
    .filter((g) => g.away === team || g.home === team)
    .map((g) => {
      const mine = g.away === team ? g.a : g.h;
      return {
        id: g.id, day: dayNum(g.date), date: g.date, no: g.no, status: g.status,
        opp: g.away === team ? g.home : g.away, home: g.home === team, sp: mine.sp || null, line: mine,
      };
    })
    .sort((x, y) => x.day - y.day || x.no - y.no);
}

/** 실제로 던진 등판(종료·노게임)만 [날짜, 이름] 목록으로. */
export const startsOf = (list) =>
  list.filter((g) => (g.status === '종료' || g.status === '노게임') && g.sp).map((g) => ({ day: g.day, sp: g.sp }));

export const FEATURES = [
  'rest<=3', 'rest4', 'rest5', 'rest6', 'rest7-8', 'rest9-12', 'rest13+',
  'miss<=2', 'miss3', 'miss4', 'miss5', 'miss6', 'miss7-10', 'miss11+',
  'starts12', 'starts24', 'once', 'rainedOut', 'offRoster', 'other',
];

const restBucket = (r) => (r <= 3 ? 0 : r <= 6 ? r - 3 : r <= 8 ? 4 : r <= 12 ? 5 : 6);
const missBucket = (m) => (m <= 2 ? 7 : m <= 6 ? m + 5 : m <= 10 ? 12 : 13);

/**
 * day 경기의 후보와 특징. starts 는 그 시점까지의 등판(시뮬레이션 포함).
 * ctx.rained : 직전에 비로 못 던진 예고 선발 { day, sp } | null
 * ctx.off    : { 이름: 1군 말소일(dayNum) } — 지금 1군 명단에 없는 투수
 * ctx.absent : { 이름: 복귀 가능일(dayNum) } — 직접 지정한 휴식
 * ctx.excluded : Set — 로테이션 제외
 */
export function candidates(starts, day, ctx) {
  const last = new Map();
  const from = Math.max(0, starts.length - WINDOW);
  for (let i = from; i < starts.length; i++) {
    const s = starts[i];
    let e = last.get(s.sp);
    if (!e) last.set(s.sp, (e = { n12: 0, n24: 0 }));
    e.i = i;
    e.day = s.day;
    e.n24++;
    if (i >= starts.length - 12) e.n12++;
  }
  const out = [];
  for (const [name, e] of last) {
    if (ctx.excluded?.has(name)) continue;
    if (ctx.absent?.[name] > day) continue;
    const off = ctx.off?.[baseName(name)];
    if (off !== undefined && day - off < 10) continue; // 말소되면 10일간 재등록할 수 없다
    const rest = day - e.day - 1;
    const missed = starts.length - 1 - e.i;
    // 특징은 [번호, 값, 번호, 값, ...] 으로 담는다 (0인 특징은 생략)
    const x = [restBucket(rest), 1, missBucket(missed), 1, 14, e.n12, 15, e.n24];
    if (e.n24 === 1) x.push(16, 1);
    // 비로 밀린 선발은 그 뒤로 아직 못 던졌을 때만 의미가 있다
    if (ctx.rained && ctx.rained.sp === name && ctx.rained.day > e.day) x.push(17, 1);
    if (off !== undefined) x.push(18, 1);
    out.push({ name, rest, missed, off, x });
  }
  out.push({ name: OTHER, rest: null, missed: null, x: [19, 1] });
  return out;
}

export function softmax(cands, w) {
  const s = cands.map(({ x }) => {
    let t = 0;
    for (let i = 0; i < x.length; i += 2) t += x[i + 1] * w[x[i]];
    return t;
  });
  const m = Math.max(...s);
  const e = s.map((v) => Math.exp(v - m));
  const z = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / z);
}

// 새로고침할 때마다 확률이 흔들리지 않도록 고정된 난수를 쓴다
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const MIN_STARTS = 5;
// 한 경기 멀어질 때마다 로테이션 순서가 흐트러질 확률 (2026시즌 확률 보정으로 정함)
const DRIFT = 0.05;

/**
 * future: [{ id, day, fixed?: 이름 }] — 예고·지정 선발이 있으면 fixed.
 * 반환: { [id]: { fixed, pick: 대표 이름, ranked: [{ name, p, rest, missed, off }] } | null }
 */
export function predict(starts, future, ctx, w, { sims = 400, seed = 7, drift = DRIFT } = {}) {
  const res = {};
  if (starts.length < MIN_STARTS) {
    for (const f of future) res[f.id] = f.fixed ? { fixed: f.fixed, ranked: [] } : null;
    return res;
  }
  const tally = future.map(() => new Map());
  const rand = rng(seed);
  for (let s = 0; s < sims; s++) {
    const h = starts.slice(-WINDOW);
    let rained = ctx.rained;
    future.forEach((f, k) => {
      let pick = f.fixed;
      if (!pick) {
        const c = candidates(h, f.day, { ...ctx, rained });
        const p = softmax(c, w);
        let r = rand(), i = 0;
        while (i < p.length - 1 && (r -= p[i]) > 0) i++;
        pick = c[i].name;
        const t = tally[k];
        const label = pick[0] === '#' ? OTHER : pick; // 이름 모를 대체 선발이 다시 나온 경우
        const e = t.get(label) || { n: 0, seen: {} };
        e.n++;
        const key = label === OTHER ? 'null|null' : `${c[i].rest}|${c[i].missed}`;
        e.seen[key] = (e.seen[key] || 0) + 1;
        t.set(label, e);
      }
      h.push({ day: f.day, sp: pick === OTHER ? `#${k}` : pick });
      rained = null;
    });
  }
  future.forEach((f, k) => {
    const ranked = [...tally[k]].map(([name, e]) => {
      const [rest, missed] = Object.entries(e.seen).sort((a, b) => b[1] - a[1])[0][0].split('|');
      return {
        name, p: e.n / sims,
        rest: rest === 'null' ? null : +rest, missed: missed === 'null' ? null : +missed,
        off: ctx.off?.[baseName(name)],
      };
    });
    blur(ranked, starts, f.day, ctx, 1 - (1 - drift) ** k);
    ranked.sort((a, b) => b.p - a.p);
    res[f.id] = { fixed: f.fixed || null, ranked, pick: null };
  });
  choose(future, res);
  return res;
}

/** 먼 경기일수록 순서보다 최근 20경기의 등판 비중에 가깝게 확률을 고르게 편다. 대체 선발 확률은 그대로 둔다. */
function blur(ranked, starts, day, ctx, amount) {
  if (amount <= 0) return;
  const count = {};
  let total = 0;
  for (const s of starts.slice(-20)) {
    const off = ctx.off?.[baseName(s.sp)];
    if (ctx.excluded?.has(s.sp) || ctx.absent?.[s.sp] > day || day - off < 10) continue;
    count[s.sp] = (count[s.sp] || 0) + 1;
    total++;
  }
  if (!total) return;
  const named = ranked.reduce((t, r) => (r.name === OTHER ? t : t + r.p), 0);
  for (const r of ranked) if (r.name !== OTHER) r.p *= 1 - amount;
  for (const [name, n] of Object.entries(count)) {
    let r = ranked.find((x) => x.name === name);
    if (!r) ranked.push((r = { name, p: 0, rest: null, missed: null, off: ctx.off?.[baseName(name)] }));
    r.p += (amount * named * n) / total;
  }
}

/**
 * 경기마다 대표로 보여줄 한 명을 고른다. 확률이 높은 칸부터 채우되,
 * 같은 투수가 사흘 이하로 쉬고 두 번 나오는 모순된 조합은 피한다.
 */
function choose(future, res) {
  const used = new Map();
  const put = (name, day) => used.set(name, [...(used.get(name) || []), day]);
  const cells = [];
  for (const f of future) {
    if (f.fixed) { res[f.id].pick = f.fixed; put(f.fixed, f.day); }
    else for (const r of res[f.id].ranked) if (r.name !== OTHER) cells.push({ f, r });
  }
  cells.sort((a, b) => b.r.p - a.r.p);
  const clash = (r, f) => (used.get(r.name) || []).some((d) => Math.abs(d - f.day) <= 4);
  const best = (f) => res[f.id].ranked.find((r) => r.name !== OTHER);
  for (const { f, r } of cells) {
    if (res[f.id].pick || r.p < best(f).p / 2) continue;
    if (clash(r, f)) continue;
    res[f.id].pick = r.name;
    put(r.name, f.day);
  }
  // 마땅한 후보가 남지 않은 날은 대체 선발까지 포함해, 겹치지 않는 쪽에서 확률이 가장 높은 이름
  for (const f of future) {
    if (res[f.id].pick) continue;
    const r = res[f.id].ranked.find((x) => x.name === OTHER || !clash(x, f));
    res[f.id].pick = r?.name ?? null;
    if (r && r.name !== OTHER) put(r.name, f.day);
  }
}

/** 가장 최근 등판 이후 비로 취소된 경기에 예고돼 있던 선발. */
export function rainedOut(list, afterDay, throughDay) {
  const c = list.filter((g) => g.status === '취소' && g.sp && g.day > afterDay && g.day <= throughDay);
  const g = c[c.length - 1];
  return g ? { day: g.day, sp: g.sp } : null;
}

/** 날짜별 명단에서, day 시점에 1군에 없는 투수 → 빠진 날짜. */
export function offRoster(roster, team, day) {
  const days = Object.keys(roster).filter((d) => dayNum(d) <= day && roster[d][team]).sort();
  const off = {};
  let prev = null;
  for (const d of days) {
    const now = new Set(roster[d][team]);
    if (prev) for (const n of prev) if (!now.has(n)) off[n] = dayNum(d);
    for (const n of now) delete off[n];
    prev = now;
  }
  return off;
}

const inGame = (g, team) => g.away === team || g.home === team;

/**
 * 선발 변동 목록을 일정에 반영한다. 원본은 바꾸지 않는다.
 * 항목: { team, type, player, date }  type 은 선발 지정·휴식/말소·로테이션 제외·우천취소·노게임
 * local 이 true 인 항목(화면의 가정해보기)은 예고 선발보다 우선한다.
 */
export function applyChanges(games, changes) {
  if (!changes.length) return games;
  return games.map((g) => {
    let out = g;
    for (const c of changes) {
      if (c.date !== g.date || !inGame(g, c.team) || g.status === '종료') continue;
      const side = g.away === c.team ? 'a' : 'h';
      if (c.type === '우천취소') out = { ...out, status: '취소', assumed: !!c.local };
      else if (c.type === '노게임') out = { ...out, status: '노게임', [side]: { ...out[side], sp: c.player } };
      else if (c.type === '선발 지정' && (c.local || !out[side].sp)) out = { ...out, [side]: { ...out[side], sp: c.player, set: c.local ? 'local' : 'admin' } };
    }
    return out;
  });
}

/** 한 팀의 앞으로 count 경기 예측. off 는 { 이름: 'YYYY-MM-DD' }. */
export function forecast(games, team, { off = {}, changes = [], weights, today, count = 10, sims }) {
  const list = teamGames(games, team);
  const starts = startsOf(list);
  const lastDay = starts.length ? starts[starts.length - 1].day : -Infinity;
  const now = dayNum(today);
  const future = list
    .filter((g) => (g.status === '예정' || g.status === '진행') && g.day > lastDay - 1 && g.day >= now - 1)
    .slice(0, count)
    .map((g) => ({ id: g.id, day: g.day, fixed: g.sp || undefined }));
  const absent = {}, excluded = new Set();
  for (const c of changes) {
    if (c.team !== team) continue;
    if (c.type === '휴식/말소') absent[c.player] = Math.max(absent[c.player] ?? 0, dayNum(c.date));
    if (c.type === '로테이션 제외') excluded.add(c.player);
  }
  const ctx = {
    absent, excluded,
    off: Object.fromEntries(Object.entries(off).map(([n, d]) => [n, dayNum(d)])),
    rained: rainedOut(list, lastDay, Infinity),
  };
  return predict(starts, future, ctx, weights, sims ? { sims } : {});
}
