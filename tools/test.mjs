// node --test tools/test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { forecast, applyChanges, isoDay, dayNum, OTHER } from '../web/engine.js';
import { readJson } from './lib.mjs';

const { weights } = readJson('web/model.json');
const five = ['가', '나', '다', '라', '마'];
const D0 = dayNum('2027-04-06'); // 화요일
/** 월요일마다 쉬는 5인 로테이션 */
function schedule(played, future) {
  const out = [];
  for (let d = D0; out.length < played + future; d++) {
    if (new Date(d * 864e5).getUTCDay() === 1) continue;
    const i = out.length, done = i < played;
    out.push({ id: `g${i}`, date: isoDay(d), no: 0, away: '삼성', home: 'LG', status: done ? '종료' : '예정', a: done ? { sp: five[i % 5] } : {}, h: done ? { sp: five[i % 5] + 'L' } : {} });
  }
  return out;
}
const run = (games, opt = {}) => forecast(applyChanges(games, opt.changes ?? []), '삼성', { weights, today: games.find((g) => g.status === '예정').date, ...opt });

test('규칙적인 로테이션은 순서대로 예측한다', () => {
  const p = run(schedule(25, 5));
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => p[`g${25 + i}`].pick), five);
});
test('확률의 합은 1이다', () => {
  for (const x of Object.values(run(schedule(25, 5)))) assert.ok(Math.abs(x.ranked.reduce((t, r) => t + r.p, 0) - 1) < 1e-9);
});
test('막 말소된 투수는 열흘 동안 나오지 않는다', () => {
  const g = schedule(25, 5);
  const p = run(g, { off: { 가: g[24].date } });
  assert.ok(!p.g25.ranked.some((r) => r.name === '가'));
});
test('제외하거나 쉬게 한 투수는 나오지 않는다', () => {
  const g = schedule(25, 5);
  for (const c of [{ type: '로테이션 제외' }, { type: '휴식/말소', date: g[29].date }]) {
    const p = run(g, { changes: [{ team: '삼성', player: '가', ...c }] });
    assert.ok(!p.g25.ranked.some((r) => r.name === '가'));
  }
});
test('우천취소로 가정하면 그 경기는 예측에서 빠진다', () => {
  const g = schedule(25, 5);
  const p = run(g, { changes: [{ type: '우천취소', team: 'LG', date: g[25].date, local: true }] });
  assert.equal(p.g25, undefined);
  assert.equal(p.g26.pick, '가');
});
test('예고 선발은 등록값보다 우선하고, 화면의 가정은 예고보다 우선한다', () => {
  const g = schedule(25, 5);
  g[25].a = { sp: '나' };
  const c = { type: '선발 지정', team: '삼성', player: '다', date: g[25].date };
  assert.equal(run(g, { changes: [c] }).g25.pick, '나');
  assert.equal(run(g, { changes: [{ ...c, local: true }] }).g25.pick, '다');
});
test('5경기 전에는 예측하지 않는다', () => {
  assert.equal(run(schedule(4, 3)).g4, null);
  assert.equal(OTHER, '대체 선발');
});
