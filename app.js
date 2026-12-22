import { forecast, applyChanges, teamGames, startsOf, baseName, dayNum, isoDay, OTHER } from './engine.js';

const TEAMS = {
  삼성: ['SS', '#0b5cad'], LG: ['LG', '#c30452'], KT: ['KT', '#1d1d1f'], KIA: ['HT', '#d7142b'], 두산: ['OB', '#1b1f45'],
  한화: ['HH', '#e8590c'], NC: ['NC', '#2b5b92'], 롯데: ['LT', '#0a2d5e'], SSG: ['SK', '#c8102e'], 키움: ['WO', '#6a1028'],
};
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const logo = (t, cls = '') => `<img class="logo ${cls}" src="logos/${TEAMS[t][0]}.png" alt="">`;
const pct = (p) => `${Math.round(p * 100)}%`;

// 기기마다 응원팀과 가정만 기억한다. 저장소를 못 쓰는 환경이면 그냥 기억하지 않는다.
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 무시 */ } },
};

const S = {
  index: null, model: null, seasons: {}, season: null, replay: false, month: null, fold: store.get('fold', false),
  team: store.get('team', '삼성'), assume: [], tab: 'game', date: null, focus: null,
};
if (!TEAMS[S.team]) S.team = '삼성';

// ── 데이터 ───────────────────────────────────────────────────────────────
const getJson = async (p) => {
  const r = await fetch(p, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${p} ${r.status}`);
  return r.json();
};
async function loadSeason(y) {
  return (S.seasons[y] ??= await getJson(y === 'replay' ? 'data/replay.json' : `data/season-${y}.json`));
}
const cur = () => S.seasons[S.replay ? 'replay' : S.season];
const today = () => (S.replay && cur()?.today) || new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

let cache = {};
const changes = () => [...cur().changes, ...S.assume];
function games() {
  return (cache.games ??= applyChanges(cur().games, changes()));
}
function preds(team) {
  return ((cache.preds ??= {})[team] ??= forecast(games(), team, {
    off: cur().off[team], changes: changes(), weights: S.model.weights, today: today(), count: NEAR,
  }));
}
// 열 경기를 넘어가면 이름을 맞힐 확률이 20% 아래라, 한 명을 짚지 않고 후보와 예상 전력만 보여준다
const NEAR = 10;
function farPreds(team) {
  return ((cache.far ??= {})[team] ??= forecast(games(), team, {
    off: cur().off[team], changes: changes(), weights: S.model.weights, today: today(), count: 150, sims: 120,
  }));
}
function setAssume(list) {
  S.assume = list;
  cache = {};
  render();
}

// ── 기록 계산 ────────────────────────────────────────────────────────────
function outs(ip) {
  const m = String(ip ?? '').replace('⅓', '1/3').replace('⅔', '2/3').match(/^(?:(\d+)(?!\/))?\s*(?:(\d)\/3)?$/);
  return m ? (+m[1] || 0) * 3 + (+m[2] || 0) : 0;
}
const ipText = (o) => `${Math.floor(o / 3)}${['', '⅓', '⅔'][o % 3]}`;

/** 한 투수의 선발 등판. 동명이인이 섞이지 않게 팀 안에서만 찾는다. */
function startsBy(team, name, before) {
  return teamGames(games(), team).filter((g) => g.sp === name && (g.status === '종료' || g.status === '노게임') && g.date < before);
}
function seasonLine(team, name, before) {
  const list = startsBy(team, name, before).filter((g) => g.status === '종료');
  const sum = (k) => list.reduce((t, g) => t + (g.line[k] ?? 0), 0);
  const o = list.reduce((t, g) => t + outs(g.line.ip), 0);
  const f = (v, d) => (Number.isFinite(v) ? v.toFixed(d) : null);
  const tbf = sum('tbf');
  const era = (sum('er') * 27) / o;
  const fip = rawFip(sum('hr'), sum('bb'), sum('k'), o) + fipConstant();
  return {
    n: list.length, ip: ipText(o),
    war: tbf ? f((o / 27) * warRate(era, fip), 1).replace('-0.0', '0.0') : null,
    era: f((sum('er') * 27) / o, 2),
    whip: f(((sum('h') + sum('bb')) * 3) / o, 2),
    fip: tbf ? f(rawFip(sum('hr'), sum('bb'), sum('k'), o) + fipConstant(), 2) : null,
    k: tbf ? f((100 * sum('k')) / tbf, 1) : null,
    bb: tbf ? f((100 * sum('bb')) / tbf, 1) : null,
  };
}
const rawFip = (hr, bb, k, o) => ((13 * hr + 3 * bb - 2 * k) * 3) / o;
/** 리그 전체 선발의 FIP 평균이 평균자책점과 같아지도록 맞추는 상수 */
function fipConstant() {
  return (cache.fip ??= (() => {
    const t = { er: 0, hr: 0, bb: 0, k: 0, o: 0 };
    for (const g of games()) {
      if (g.status !== '종료') continue;
      for (const l of [g.a, g.h]) {
        if (!l.tbf) continue;
        for (const k of ['er', 'hr', 'bb', 'k']) t[k] += l[k] ?? 0;
        t.o += outs(l.ip);
      }
    }
    return t.o ? (t.er * 27) / t.o - rawFip(t.hr, t.bb, t.k, t.o) : NaN;
  })());
}
/**
 * 9이닝당 WAR 추정치. KBO는 WAR을 제공하지 않아서, 2026시즌 네이버 WAR에 맞춘 식을 쓴다.
 * 선발 15경기 이상 45명 기준 상관 0.98, 평균 오차 0.2.
 */
const warRate = (era, fip) => 0.618 - 0.044 * era - 0.065 * fip;

/**
 * day 이전 등판으로 계산한 리그 선발들의 전력. 이닝이 적은 투수는 리그 평균 60이닝을 섞어 과대평가를 막는다.
 * { rate: { '팀|이름': 값 }, sorted: [높은 순], rest: 대체 선발 수준 }
 */
function power(before) {
  return ((cache.power ??= {})[before] ??= (() => {
    const by = {}, all = { o: 0, er: 0, hr: 0, bb: 0, k: 0 };
    for (const g of games()) {
      if (g.status !== '종료' || g.date >= before) continue;
      for (const [l, t] of [[g.a, g.away], [g.h, g.home]]) {
        if (!l.tbf) continue;
        const c = (by[`${t}|${l.sp}`] ??= { n: 0, o: 0, er: 0, hr: 0, bb: 0, k: 0 });
        c.n++;
        for (const x of [c, all]) { x.o += outs(l.ip); for (const k of ['er', 'hr', 'bb', 'k']) x[k] += l[k] ?? 0; }
      }
    }
    if (!all.o) return null;
    const value = (c) => (c.o ? warRate((c.er * 27) / c.o, rawFip(c.hr, c.bb, c.k, c.o) + fipConstant()) : 0);
    const avg = value(all), rate = {}, few = { o: 0, er: 0, hr: 0, bb: 0, k: 0 };
    for (const [key, c] of Object.entries(by)) {
      if (c.n >= 3) rate[key] = (value(c) * c.o + avg * 180) / (c.o + 180);
      else for (const k in few) few[k] += c[k];
    }
    return { rate, sorted: Object.values(rate).sort((a, b) => b - a), rest: few.o ? value(few) : avg };
  })());
}
/** 선발 한 명의 전력 순위. */
function rankText(team, date, name) {
  const t = power(date);
  if (!t || t.sorted.length < 20) return '';
  const v = t.rate[`${team}|${name}`];
  return v === undefined ? '전력 순위는 3경기부터' : `전력 ${t.sorted.length}명 중 ${t.sorted.filter((x) => x > v).length + 1}위`;
}
/** 최근 열 번의 선발을 평균 낸 로테이션 전력의 구단 순위. 누가 나올지 모르는 먼 경기에 쓴다. */
function rotationText(team) {
  const t = power(today());
  if (!t) return '';
  const avg = (cache.rotation ??= Object.fromEntries(Object.keys(TEAMS).map((x) => {
    const l = startsOf(teamGames(games(), x)).slice(-10);
    return [x, l.reduce((v, st) => v + (t.rate[`${x}|${st.sp}`] ?? t.rest), 0) / (l.length || 1)];
  })));
  return `로테이션 전력 10팀 중 ${Object.values(avg).filter((v) => v > avg[team]).length + 1}위`;
}
const restOf = (list, i) => (i > 0 ? list[i].day - list[i - 1].day - 1 : null);

// ── 표현 ─────────────────────────────────────────────────────────────────
const md = (iso) => `${+iso.slice(5, 7)}월 ${+iso.slice(8)}일`;
const wd = (iso) => WEEK[new Date(iso + 'T00:00:00Z').getUTCDay()];
const slash = (iso) => `${+iso.slice(5, 7)}/${+iso.slice(8)}`;
const venue = (v) => v || '';

/** 경기의 한쪽 선발을 어떻게 보여줄지: 실제·예고·지정·예측·없음 */
function starter(g, side) {
  const team = side === 'a' ? g.away : g.home;
  const l = g[side];
  if (g.status === '종료' || g.status === '노게임') return { team, name: l.sp || null, kind: 'done', label: '선발' };
  if (l.sp) {
    const kind = l.set === 'local' ? 'local' : l.set === 'admin' ? 'admin' : 'official';
    return { team, name: l.sp, kind, label: { local: '내 가정', admin: '등록된 선발', official: '예고 선발' }[kind] };
  }
  if (g.status === '취소') return { team, name: null, kind: 'none', label: '취소' };
  const p = preds(team)[g.id];
  if (!p && g.status === '예정' && g.date >= today() && startsOf(teamGames(games(), team)).length >= 5) return { team, name: null, kind: 'far', label: '아직 후보 단계' };
  const top = p?.ranked?.find((x) => x.name === p.pick);
  if (!top) return { team, name: null, kind: 'none', label: '미정' };
  if (top.name === OTHER) return { team, name: null, kind: 'other', p: top.p, label: `대체 선발 예상 ${pct(top.p)}`, top, ranked: p.ranked };
  return { team, name: top.name, kind: 'pred', p: top.p, label: `예측 ${pct(top.p)}`, top, ranked: p.ranked };
}

function reason(x) {
  if (x.name === OTHER) return '최근 선발이 아닌 투수';
  const parts = [];
  if (x.off !== undefined) {
    parts.push(`${slash(isoDay(x.off))} 말소`);
  }
  if (x.rest !== null) parts.push(`${x.rest}일 휴식`);
  if (x.missed !== null) {
    if (x.missed === 4) parts.push('정상 순번');
    else if (x.missed >= 5) parts.push(`${x.missed}경기째 등판 없음`);
  }
  return parts.join(', ');
}

const statusText = (g) => ({
  종료: '경기 종료', 취소: g.assumed ? '취소로 가정' : '취소', 노게임: '노게임', 진행: '경기 중',
}[g.status] ?? (g.date < today() ? '결과 확인 중' : g.time || '예정'));

// ── 경기 화면 ────────────────────────────────────────────────────────────
function calendar() {
  const mine = new Map(teamGames(games(), S.team).map((g) => [g.date, g]));
  const raw = new Map(games().map((g) => [g.id, g]));
  const [y, m] = S.month.split('-').map(Number);
  const shift = (n) => new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
  const all = cur().games;
  const can = (ym) => all.length && ym >= all[0].date.slice(0, 7) && ym <= all.at(-1).date.slice(0, 7);
  const first = dayNum(`${S.month}-01`);
  const lead = new Date(first * 864e5).getUTCDay();
  const len = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = Array(lead).fill('<span></span>');
  for (let i = 0; i < len; i++) { const d = isoDay(first + i); cells.push(dayCell(d, mine.get(d), raw)); }
  const sel = dayNum(S.date), sun = sel - new Date(S.date + 'T00:00:00Z').getUTCDay();
  const week = [...Array(7).keys()].map((i) => { const d = isoDay(sun + i); return dayCell(d, mine.get(d), raw); });
  const arrow = (attr, label, path) => `<button class="arrow" ${attr} aria-label="${label}"><svg viewBox="0 0 12 12"><path d="${path}"/></svg></button>`;
  const L = 'M7.5 2 3.5 6l4 4', R = 'M4.5 2l4 4-4 4';
  const month = (n, label, path) => arrow(can(shift(n)) ? `data-cal="${shift(n)}"` : 'disabled', label, path);
  const heads = WEEK.map((w) => `<span class="dow">${w}</span>`).join('');
  const jump = S.date !== today() && inSeason(today()) ? `<button class="text" data-go="${today()}">오늘</button>` : '';
  return `<section class="dates${S.fold ? ' fold' : ''}" aria-label="${S.team} 경기 달력">
    <div class="full"><div class="dates-head"><h2>${y}년 ${m}월</h2><div class="steps">${jump}${month(-1, '이전 달', L)}${month(1, '다음 달', R)}</div></div>
      <div class="cal">${heads}${cells.join('')}</div></div>
    <div class="mini"><div class="dates-head"><h2>${+S.date.slice(0, 4)}년 ${+S.date.slice(5, 7)}월</h2><div class="steps">${jump}${arrow(`data-go="${isoDay(sel - 7)}"`, '지난주', L)}${arrow(`data-go="${isoDay(sel + 7)}"`, '다음 주', R)}</div></div>
      <div class="cal">${heads}${week.join('')}</div></div>
    <div class="cal-foot">${S.replay ? '<span></span>' : `<div>${S.index.seasons.map((x) => `<button class="text${x === S.season ? ' now' : ''}" data-season="${x}">${x} 시즌</button>`).join('')}</div>`}
      <button class="text fold-btn" data-act="fold">${S.fold ? '한 달 보기' : '한 주만 보기'}</button></div>
  </section>`;
}
function result(g, raw) {
  if (!g) return ['', ''];
  if (g.status === '취소') return ['취소', ''];
  if (g.status === '노게임') return ['노게임', ''];
  if (g.status !== '종료') return ['', ''];
  const r = raw.get(g.id);
  const [me, op] = g.home ? [r.hs, r.as] : [r.as, r.hs];
  if (me === null || op === null) return ['', ''];
  return me > op ? ['승', 'win'] : me < op ? ['패', 'lose'] : ['무', ''];
}
function dayCell(d, g, raw) {
  const [r, cls] = result(g, raw);
  const st = g && starter(raw.get(g.id), g.home ? 'h' : 'a');
  const who = g?.status === '취소' ? '' : st?.name || '';
  const label = `${md(d)} ${wd(d)}요일${g ? `, ${g.opp} ${g.home ? '홈' : '원정'} ${r}${who ? `, 선발 ${st.kind === 'pred' ? '예측 ' : ''}${who}` : ''}` : ', 경기 없음'}`;
  return `<button class="day${g ? '' : ' off'}${d === S.date ? ' on' : ''}${d === today() ? ' today' : ''}" data-go="${d}" data-pickday aria-label="${esc(label)}" ${d === S.date ? 'aria-current="date"' : ''}>
    <span class="n">${+d.slice(8)}${r ? `<i class="${cls}">${r}</i>` : ''}</span>
    <span class="o">${g ? `${g.home ? '' : '@'}${esc(g.opp)}` : '&nbsp;'}</span><span class="s${st?.kind === 'pred' ? ' guess' : ''}">${esc(who) || '&nbsp;'}</span>
  </button>`;
}
const inSeason = (d) => { const g = cur().games; return g.length && d >= g[0].date && d <= g.at(-1).date; };

function gameList(list, sel) {
  return `<section class="games" aria-label="${md(S.date)} 전체 경기"><h2>${md(S.date)} ${wd(S.date)}요일 경기</h2>${list.map((g) => {
    const a = starter(g, 'a'), h = starter(g, 'h');
    const done = g.status === '종료';
    const mid = done ? `<b>${g.as ?? '-'} : ${g.hs ?? '-'}</b>` : `<span>${esc(statusText(g))}</span>`;
    const who = (s) => `<span class="sp ${s.kind}">${esc(s.name || '미정')}${s.kind === 'pred' ? `<i>${pct(s.p)}</i>` : ''}</span>`;
    return `<button class="game${g === sel ? ' on' : ''}" data-game="${g.id}" ${g === sel ? 'aria-current="true"' : ''}>
      <span class="side">${logo(g.away)}<span><b>${g.away}</b>${who(a)}</span></span>
      <span class="mid">${mid}${g.no ? `<small>DH ${g.no}차전</small>` : ''}</span>
      <span class="side r">${logo(g.home)}<span><b>${g.home}</b>${who(h)}</span></span>
    </button>`;
  }).join('')}</section>`;
}

function duel(g) {
  const a = starter(g, 'a'), h = starter(g, 'h');
  for (const s of [a, h]) if (s.kind === 'far') s.ranked = farPreds(s.team)[g.id]?.ranked;
  const done = g.status === '종료';
  const half = (s, side) => {
    const l = g[side];
    const today1 = done && l.ip ? `${ipText(outs(l.ip))}이닝 ${l.er ?? 0}자책 ${l.np ?? '-'}구` : '';
    const top = s.top;
    const list = s.name ? startsBy(s.team, s.name, g.date) : [];
    const rest = list.length ? dayNum(g.date) - list.at(-1).day - 1 : null;
    const why = done ? today1 : top && s.name ? reason(top) : s.name && rest !== null ? `${rest}일 휴식` : '';
    return `<div class="half" style="--team:${TEAMS[s.team][1]}">
      <div class="t">${logo(s.team, 'big')}<span>${s.team}</span></div>
      ${s.name
        ? `<button class="name" data-pitcher="${esc(s.name)}" data-team="${s.team}">${esc(s.name)}</button>`
        : '<span class="name none">미정</span>'}
      <span class="tag ${s.kind}">${s.kind === 'none' ? '&nbsp;' : s.label}</span>
      <span class="why">${why || '&nbsp;'}</span>
      <span class="power">${s.name ? rankText(s.team, g.date, s.name) : s.kind === 'far' ? rotationText(s.team) : ''}</span>
    </div>`;
  };
  return `<div class="duel">${half(a, 'a')}
    <div class="center">${done || g.status === '노게임' ? `<b>${g.as ?? '-'}<i>:</i>${g.hs ?? '-'}</b>` : '<b class="vs">vs</b>'}<span>${esc(statusText(g))}</span><span>${esc(venue(g.venue))}</span></div>
    ${half(h, 'h')}</div>${bars(g, a, h)}${assumeBox(g)}${compare(g, a, h)}${recent(g, a, h)}`;
}

function bars(g, a, h) {
  if (!a.ranked && !h.ranked) {
    const open = g.status === '예정' && !a.name && !h.name;
    if (!open) return '';
    return '<p class="note">팀마다 5경기를 치르면 예측을 시작해요. 그 전에는 예고 선발만 보여줘요.</p>';
  }
  const far = [a, h].some((s) => s.kind === 'far');
  const col = (s) => {
    if (!s.ranked) return `<div class="cands"><p class="fixed">${s.name ? `${esc(s.name)} ${s.label}` : ''}</p></div>`;
    const rows = s.ranked.filter((x) => x.p >= 0.03).slice(0, s.kind === 'far' ? 7 : 5);
    return `<div class="cands" style="--team:${TEAMS[s.team][1]}">${rows.map((x) => `<button class="cand${x === s.top ? ' pick' : ''}" ${x.name === OTHER ? 'disabled' : `data-pitcher="${esc(x.name)}" data-team="${s.team}"`}>
      <span class="cn">${esc(x.name)}</span><span class="cp">${pct(x.p)}</span>
      <span class="bar"><i style="width:${Math.max(2, x.p * 100)}%"></i></span>
      <span class="cw">${far ? warText(s.team, x.name, g.date) : [reason(x), warText(s.team, x.name, g.date)].filter(Boolean).join(', ')}${s.top && x !== s.top && x.name !== OTHER && x.p > s.top.p ? ', 가까운 다른 날 등판 예상' : ''}</span></button>`).join('')}</div>`;
  };
  return `<section><h3>선발 확률</h3>${far ? '<p class="lead">열 경기 넘게 남아서 한 명을 짚기는 일러요. 지금 로테이션으로 본 후보와 전력만 참고하세요. 로테이션 전력은 팀의 최근 열 경기 선발을 평균 낸 순위예요.</p>' : ''}<div class="pair">${col(a)}${col(h)}</div></section>`;
}

function warText(team, name, date) {
  if (name === OTHER) return '';
  const w = seasonLine(team, name, date).war;
  return w === null ? '' : `WAR ${w}`;
}

function compare(g, a, h) {
  if (!a.name && !h.name) return '';
  const x = a.name ? seasonLine(a.team, a.name, g.date) : {}, y = h.name ? seasonLine(h.team, h.name, g.date) : {};
  const rows = [['WAR (추정)', 'war', 1], ['선발 등판', 'n', 0], ['이닝', 'ip', 0], ['평균자책점', 'era', -1], ['WHIP', 'whip', -1],
    ['FIP', 'fip', -1], ['삼진율', 'k', 1, '%'], ['사사구율', 'bb', -1, '%']];
  const has = ([, k]) => (x[k] ?? null) !== null || (y[k] ?? null) !== null;
  const cell = (v, w, better, u = '') => `<td class="${better && v && w && (better > 0 ? +v > +w : +v < +w) ? 'best' : ''}">${v === null || v === undefined ? '-' : v + u}</td>`;
  return `<section><h3>시즌 기록</h3><table class="vs-table"><thead class="sr"><tr><th>${esc(a.name)}</th><th>항목</th><th>${esc(h.name)}</th></tr></thead><tbody>${rows.filter(has).map(([t, k, b, u]) =>
    `<tr>${cell(x[k], y[k], b, u)}<th scope="row">${t}</th>${cell(y[k], x[k], b, u)}</tr>`).join('')}</tbody></table>
    <p class="fine">이 경기 전까지의 선발 등판만 계산했어요. WAR은 KBO 기록으로 추정한 값이고 네이버 WAR과 평균 0.2 정도 차이 나요. 전력 순위는 3경기 이상 던진 선발을 9이닝당 WAR로 줄 세운 거예요. WHIP에는 몸에 맞는 공이 포함돼 공식 기록보다 조금 높아요.</p></section>`;
}

function startTable(team, name, before, n) {
  const all = startsBy(team, name, before);
  const rows = all.map((s, i) => ({ ...s, rest: restOf(all, i) })).slice(-n).reverse();
  if (!rows.length) return '<p class="fine">이번 시즌 선발 등판이 없어요.</p>';
  return `<table class="log"><thead><tr><th>날짜</th><th>상대</th><th>이닝</th><th>자책</th><th>안타</th><th>투구</th><th>휴식</th></tr></thead><tbody>${rows.map((s) =>
    `<tr><td>${slash(s.date)}</td><td>${s.opp}</td><td>${s.line.ip ? ipText(outs(s.line.ip)) : '-'}</td><td>${s.line.er ?? '-'}</td><td>${s.line.h ?? '-'}</td><td>${s.line.np ?? '-'}</td><td>${s.rest === null ? '-' : s.rest + '일'}</td></tr>`).join('')}</tbody></table>`;
}
function recent(g, a, h) {
  const one = (s) => (s.name ? `<div><h4>${logo(s.team)}${esc(s.name)}</h4>${startTable(s.team, s.name, g.date, 5)}</div>` : '');
  return a.name || h.name ? `<section><h3>최근 5번의 선발 등판</h3><div class="pair wide">${one(a)}${one(h)}</div></section>` : '';
}

function assumeBox(g) {
  if (g.assumed) return `<section class="what"><h3>가정해보기</h3><button class="btn" data-unrain="${g.id}">취소 가정 되돌리기</button></section>`;
  const known = [g.away, g.home].some((t) => preds(t)[g.id]?.ranked.length || (g.status === '예정' && startsOf(teamGames(games(), t)).length >= 5));
  if (g.status !== '예정' || g.date < today() || !known) return '';
  return `<section class="what"><h3>가정해보기</h3>
    <p>이 경기가 취소되거나 선발이 바뀌면 뒤 경기 예측이 어떻게 달라지는지 볼 수 있어요. 투수 이름을 누르면 휴식이나 제외도 가정할 수 있어요.</p>
    <div class="row"><button class="btn" data-rain="${g.id}">우천취소로 가정</button>
    <button class="btn" data-manual="${g.away}">${g.away} 선발 바꾸기</button><button class="btn" data-manual="${g.home}">${g.home} 선발 바꾸기</button></div></section>`;
}

function viewGame() {
  const list = games().filter((g) => g.date === S.date);
  const mineFirst = (g) => (g.away === S.team || g.home === S.team ? 0 : 1);
  list.sort((x, y) => mineFirst(x) - mineFirst(y));
  const sel = list.find((g) => g.id === S.focus) || list[0];
  S.shown = sel;
  const next = games().find((g) => g.date > S.date);
  const body = sel ? duel(sel)
    : `<div class="empty"><p>${md(S.date)}은 경기가 없어요.</p>${next ? `<button class="btn" data-go="${next.date}">다음 경기일로 (${md(next.date)})</button>` : ''}</div>`;
  return `${offseason()}<div class="cols">${calendar()}<article class="detail">${body}</article>${sel ? gameList(list, sel) : ''}</div>`;
}
function offseason() {
  if (S.replay) return `<p class="banner"><span>2026년 ${md(today())} 시점으로 되돌려 본 화면이에요.</span><button class="text" data-act="leave">나가기</button></p>`;
  const first = cur().games[0]?.date;
  if (!first || today() >= first) return '';
  return `<p class="banner"><span><b>${cur().season} 개막까지 ${dayNum(first) - dayNum(today())}일</b> 남았어요.</span><button class="text" data-act="replay">지난 시즌으로 예측 체험하기</button></p>`;
}

// ── 로테이션 화면 ────────────────────────────────────────────────────────
function viewRotation() {
  const order = [S.team, ...Object.keys(TEAMS).filter((t) => t !== S.team)];
  const rows = order.map((t) => {
    const list = teamGames(games(), t).filter((g) => g.status !== '취소');
    const past = list.filter((g) => g.status === '종료' || g.status === '노게임').slice(-5);
    const next = list.filter((g) => (g.status === '예정' || g.status === '진행') && g.date >= today()).slice(0, 5);
    const raw = new Map(games().map((g) => [g.id, g]));
    const cell = (g, old) => {
      if (!g) return '<td></td>';
      const s = starter(raw.get(g.id), g.home ? 'h' : 'a');
      return `<td class="${old ? 'past' : s.kind}"><button data-go="${g.date}" data-focus="${g.id}"><small>${slash(g.date)} ${g.home ? '' : '@'}${g.opp}</small><b>${esc(s.name || '미정')}</b><i>${old ? '' : s.p ? pct(s.p) : s.name ? s.label.replace(' 선발', '') : ''}</i></button></td>`;
    };
    const pad = (a, front) => { const e = Array(5 - a.length).fill(null); return front ? [...e, ...a] : [...a, ...e]; };
    return `<tr${t === S.team ? ' class="mine"' : ''}><th scope="row">${logo(t)}<span>${t}</span></th>${pad(past, true).map((g) => cell(g, true)).join('')}${pad(next).map((g) => cell(g, false)).join('')}</tr>`;
  });
  const any = games().some((g) => g.status === '종료');
  return `${offseason()}<h1>팀별 로테이션</h1><p class="lead">왼쪽은 지난 다섯 경기의 실제 선발, 오른쪽은 앞으로 다섯 경기의 선발이에요. 칸을 누르면 그 경기로 이동해요.</p>
    <div class="scroll" id="rot"><table class="rot"><thead><tr><th></th><th colspan="5">지난 경기</th><th colspan="5">앞으로</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
    ${any ? '' : '<p class="note">팀마다 5경기를 치르면 예측을 시작해요. 그 전에는 예고 선발만 보여줘요.</p>'}`;
}

// ── 적중률 화면 ──────────────────────────────────────────────────────────
async function viewAccuracy() {
  let a = cur().accuracy, borrowed = false;
  if (!a) {
    const prev = S.index.seasons.filter((y) => y < cur().season).at(-1);
    if (prev) { a = (await loadSeason(prev)).accuracy; borrowed = true; }
  }
  if (!a) return '<div class="empty"><p>아직 채점할 경기가 부족해요.</p></div>';
  const H = Object.entries(a.byHorizon);
  const r = (s, k) => s[k] / s.n;
  const total = (k) => H.reduce((t, [, s]) => t + s[k], 0) / H.reduce((t, [, s]) => t + s.n, 0);
  const src = a.method === 'forward'
    ? `${a.season} 시즌 ${md(a.from)} 이후 경기를, 매번 그 전까지의 기록만으로 학습해서 다시 예측한 결과예요.`
    : `${a.season} 시즌 경기를 그 시점에 알 수 있던 정보만으로 예측한 결과예요.`;
  return `<h1>적중률</h1><p class="lead">${borrowed ? '새 시즌 경기가 쌓이기 전이라 지난 시즌 결과를 보여줘요. ' : ''}${src} 예고 선발은 빼고 예측만 채점했어요.</p>
  <section><h3>몇 경기 뒤를 예측했을 때</h3>
    <table class="acc"><thead><tr><th>예측 대상</th><th>1순위 적중</th><th>3순위 안</th><th>예전 앱</th></tr></thead><tbody>${H.map(([h, s]) =>
    `<tr><th scope="row">${h === '1' ? '다음 경기' : `${h}경기 뒤`}</th><td><span class="meter"><i style="width:${r(s, 'top1') * 100}%"></i></span><b>${pct(r(s, 'top1'))}</b></td><td>${pct(r(s, 'top3'))}</td><td class="dim">${s.old ? pct(r(s, 'old')) : '-'}</td></tr>`).join('')}
    <tr class="sum"><th scope="row">평균</th><td><span class="meter"><i style="width:${total('top1') * 100}%"></i></span><b>${pct(total('top1'))}</b></td><td>${pct(total('top3'))}</td><td class="dim">${total('old') ? pct(total('old')) : '-'}</td></tr></tbody></table></section>
  <section><h3>확률을 믿어도 되는지</h3><p class="lead">화면에 표시된 확률과 실제로 맞은 비율이 비슷할수록 믿을 만한 확률이에요.</p>
    <table class="acc"><thead><tr><th>표시된 확률</th><th>예측 수</th><th>평균 확률</th><th>실제 적중</th></tr></thead><tbody>${a.bins.filter((b) => b.n).map((b) =>
    `<tr><th scope="row">${b.lo ? `${pct(b.lo)} 이상` : ''}${b.lo && b.hi < 1 ? ' ' : ''}${b.hi < 1 ? `${pct(b.hi)} 미만` : ''}</th><td>${b.n}</td><td>${pct(b.p)}</td><td><b>${pct(b.hit)}</b></td></tr>`).join('')}</tbody></table></section>
  <section><h3>최근 채점 (2경기 뒤 예측)</h3>
    <table class="log wide"><thead><tr><th>날짜</th><th>팀</th><th>상대</th><th>예측</th><th>확률</th><th>실제</th></tr></thead><tbody>${a.log.slice(0, 30).map((l) =>
    `<tr><td>${slash(l.date)}</td><td>${l.team}</td><td>${l.opp}</td><td>${esc(l.pick)}</td><td>${pct(l.p)}</td><td class="${l.pick === l.actual ? 'hit' : 'miss'}">${esc(l.actual)}</td></tr>`).join('')}</tbody></table></section>`;
}

// ── 창 ───────────────────────────────────────────────────────────────────
const sheet = $('#sheet');
function open(html) {
  sheet.innerHTML = `<button class="close" data-act="close" aria-label="닫기"><svg viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8"/></svg></button>${html}`;
  if (!sheet.open) sheet.showModal();
}
function pitcher(team, name) {
  const g = S.shown;
  const before = g?.date ?? '9999';
  const s = seasonLine(team, name, before);
  const can = g && g.status === '예정' && g.date >= today() && (g.away === team || g.home === team);
  const offDay = cur().off[team]?.[baseName(name)];
  const v = (t, x, u = '') => x === null ? '' : `<div><dt>${t}</dt><dd>${x + u}</dd></div>`;
  open(`<div class="p-head">${logo(team, 'big')}<div><h2>${esc(name)}</h2><p>${team}${offDay ? `, ${slash(offDay)} 1군 말소` : ''}</p></div></div>
    <dl class="stats">${v('WAR 추정', s.war)}${v('등판', s.n)}${v('이닝', s.ip)}${v('ERA', s.era)}${v('WHIP', s.whip)}${v('FIP', s.fip)}${v('삼진율', s.k, '%')}${v('사사구율', s.bb, '%')}</dl>
    ${startTable(team, name, before, 8)}
    ${can ? `<h3>가정해보기</h3><div class="row"><button class="btn" data-as="start" data-team="${team}" data-name="${esc(name)}">이 경기 선발로</button>
      <button class="btn" data-as="rest" data-team="${team}" data-name="${esc(name)}">10일 휴식</button><button class="btn" data-as="out" data-team="${team}" data-name="${esc(name)}">로테이션에서 제외</button></div>` : ''}`);
}
function manual(team) {
  open(`<h2>${team} 선발 바꾸기</h2><p>${md(S.shown.date)} 경기 선발을 직접 정해요. 이 기기에서만 적용돼요.</p>
    <form class="row" data-form="${team}"><input name="p" autocomplete="off" maxlength="20" placeholder="투수 이름" aria-label="투수 이름" required><button class="btn on">적용</button></form>`);
}

// ── 이동과 그리기 ────────────────────────────────────────────────────────
function go(date, focus = null) {
  location.hash = `game/${date}${focus ? `/${focus}` : ''}`;
}
async function ensureSeason(date) {
  if (S.replay) return;
  const y = +date.slice(0, 4);
  if (y !== S.season && S.index.seasons.includes(y)) { S.season = y; await loadSeason(y); S.assume = []; cache = {}; }
}
async function route() {
  const [tab, date, focus] = decodeURIComponent(location.hash.slice(1)).split('/');
  S.tab = ['game', 'rotation', 'accuracy'].includes(tab) ? tab : 'game';
  if (S.tab === 'game') {
    S.date = /^\d{4}-\d\d-\d\d$/.test(date) ? date : defaultDate();
    await ensureSeason(S.date);
    S.focus = focus || null;
    S.month = S.date.slice(0, 7);
  }
  await render();
  jump();
}
function defaultDate() {
  const g = cur().games, t = today();
  if (!g.length || (t >= g[0].date && t <= g.at(-1).date)) return t;
  return t < g[0].date ? g[0].date : g.at(-1).date;
}
async function render() {
  const app = $('#app');
  document.documentElement.style.setProperty('--my', TEAMS[S.team][1]);
  $('#myLogo').src = `logos/${TEAMS[S.team][0]}.png`;
  for (const a of document.querySelectorAll('.tabs a')) a.toggleAttribute('aria-current', a.dataset.tab === S.tab);
  const box = $('#assume');
  box.hidden = !S.assume.length;
  box.innerHTML = S.assume.length ? `<div class="wrap"><span>${S.assume.map((c, i) => `<button class="chip" data-drop="${i}" aria-label="가정 지우기">${esc(describe(c))}<svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6"/></svg></button>`).join('')}</span><button class="text" data-act="reset">모두 지우기</button></div>` : '';
  app.innerHTML = S.tab === 'game' ? viewGame() : S.tab === 'rotation' ? viewRotation() : await viewAccuracy();
  if (S.tab === 'rotation') { const el = $('#rot'), c = $('.rot tr.mine td:nth-child(7)'); if (c) el.scrollLeft = c.offsetLeft - $('.rot tr.mine th').offsetWidth; }
  const t = new Date(S.index.updatedAt);
  $('#updated').textContent = `${t.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })} 갱신`;
}
function describe(c) {
  if (c.type === '우천취소') return `${slash(c.date)} ${c.team} 경기 취소`;
  if (c.type === '선발 지정') return `${slash(c.date)} ${c.team} ${c.player} 선발`;
  if (c.type === '휴식/말소') return `${c.player} ${slash(c.date)}까지 휴식`;
  return `${c.player} 제외`;
}

document.addEventListener('click', async (e) => {
  if (e.target === sheet) return sheet.close();
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  const d = b.dataset;
  if (d.go) {
    sheet.close();
    // 휴대폰에서는 달력이 화면을 거의 채우므로, 날짜를 누르면 그날 경기로 내려준다
    S.jump = 'pickday' in d && innerWidth < 900 && !S.fold;
    return d.go === S.date && !d.focus ? jump() : go(d.go, d.focus);
  }
  if (d.game) { S.jump = innerWidth < 900; return d.game === S.shown?.id ? jump() : go(S.date, d.game); }
  if (d.pitcher) return pitcher(d.team, d.pitcher);
  if (d.cal) { S.month = d.cal; return render(); }
  if (d.season) { sheet.close(); await loadSeason(+d.season); const g = S.seasons[d.season].games; const t = today(); return go(t >= g[0].date && t <= g.at(-1).date ? t : t < g[0].date ? g[0].date : g.at(-1).date); }
  if (d.rain) return setAssume([...S.assume, { type: '우천취소', team: S.shown.home, date: S.shown.date, local: true }]);
  if (d.unrain) return setAssume(S.assume.filter((c) => !(c.type === '우천취소' && c.date === S.shown.date && [S.shown.away, S.shown.home].includes(c.team))));
  if (d.manual) return manual(d.manual);
  if (d.drop) return setAssume(S.assume.filter((_, i) => i !== +d.drop));
  if (d.as) {
    sheet.close();
    const c = { team: d.team, player: d.name, local: true };
    if (d.as === 'start') return addStart(d.team, d.name);
    if (d.as === 'rest') return setAssume([...S.assume, { ...c, type: '휴식/말소', date: isoDay(dayNum(today()) + 10) }]);
    return setAssume([...S.assume, { ...c, type: '로테이션 제외' }]);
  }
  if (d.act === 'fold') { S.fold = !S.fold; S.month = S.date.slice(0, 7); store.set('fold', S.fold); return render(); }
  if (d.act === 'close') return sheet.close();
  if (d.act === 'reset') return setAssume([]);
  if (d.act === 'replay') { await loadSeason('replay'); S.replay = true; S.assume = []; cache = {}; return go(today()); }
  if (d.act === 'leave') { S.replay = false; S.assume = []; cache = {}; S.season = S.index.seasons.at(-1); return go(defaultDate()); }
});
function jump() {
  if (!S.jump) return;
  S.jump = false;
  $('.detail')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
}
function addStart(team, player) {
  const date = S.shown.date;
  setAssume([...S.assume.filter((c) => !(c.type === '선발 지정' && c.team === team && c.date === date)), { type: '선발 지정', team, player, date, local: true }]);
}
document.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = new FormData(e.target).get('p').trim();
  if (!name) return;
  sheet.close();
  addStart(e.target.dataset.form, name);
});
$('#myTeam').innerHTML = Object.keys(TEAMS).map((t) => `<option${t === S.team ? ' selected' : ''}>${t}</option>`).join('');
$('#myTeam').addEventListener('change', (e) => { S.team = e.target.value; store.set('team', S.team); S.focus = null; if (S.tab === 'game') go(S.date); render(); });
addEventListener('hashchange', route);

try {
  [S.index, S.model] = await Promise.all([getJson('data/index.json'), getJson('model.json')]);
  S.season = S.index.seasons.at(-1);
  await loadSeason(S.season);
  await route();
} catch (err) {
  console.error(err);
  $('#app').innerHTML = '<div class="empty"><p>데이터를 불러오지 못했어요. 인터넷 연결을 확인하고 새로고침해 주세요.</p></div>';
}
