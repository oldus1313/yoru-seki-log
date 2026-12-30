import test from 'node:test';
import assert from 'node:assert/strict';
import { wakeDay, short, range, counted, hours, days } from '../public/lib/nights.js';

const at = (...x) => new Date(...x).getTime(), H = 3600, off = { head: 0, tail: 0 };
const night = (start, h, ts, id = String(start)) => ({ id, start, duration: h * H, bouts: ts.map(t => ({ t, kept: false, at: [t] })) });

test('日付は起きた日。0時の前に寝ても後に寝ても、続いた夜は続いた日になる', () => {
  assert.equal(wakeDay(night(at(2026, 11, 28, 23, 30), 7, [])), '2026-12-29');
  assert.equal(wakeDay(night(at(2026, 11, 30, 0, 40), 6, [])), '2026-12-30');
  assert.equal(wakeDay(night(at(2026, 11, 31, 23, 0), 8, [])), '2027-01-01');
  assert.equal(short('2026-01-05'), '1/5');
});

test('数えない時間: 最初と最後を除く。手で数えた音は残る。短い録音では除かない', () => {
  const n = night(at(2026, 11, 29, 23, 0), 7, [60, 599, 600, 5000, 7 * H - 301, 7 * H - 300]);
  assert.equal(counted(n, off).length, 6);
  assert.deepEqual(counted(n, { head: 10, tail: 5 }), [600, 5000, 7 * H - 301]);
  n.bouts[0].kept = true;
  assert.equal(counted(n, { head: 10, tail: 5 }).length, 4);
  assert.deepEqual(range({ duration: 1200 }, { head: 10, tail: 5 }), [0, 1200]);
  assert.deepEqual(range({ duration: 1800 }, { head: 10, tail: 5 }), [600, 1500]);
});

test('1時間ごと: 時計の時刻で区切り、端の短い時間も分かる。合計は全体の回数と同じ', () => {
  const n = night(at(2026, 11, 29, 23, 40), 2, [0, 1199, 1200, 4799, 4800, 7199]);
  assert.deepEqual(hours(n, off), [{ label: '23時', secs: 1200, count: 2 }, { label: '0時', secs: 3600, count: 2 }, { label: '1時', secs: 2400, count: 2 }]);
  assert.deepEqual(hours({ ...n, start: null }, off).map(h => [h.label, h.count]), [['0h〜', 3], ['1h〜', 3]]);
  assert.deepEqual(hours(n, { head: 30, tail: 0 }).map(h => [h.label, h.secs, h.count]), [['0時', 3000, 1], ['1時', 2400, 2]]);
});

test('推移: 録音のない日は0回と区別し、同じ日の録音は足す。古い日は範囲から外れる', () => {
  const list = [night(at(2026, 11, 10, 23), 7, [1]), night(at(2026, 11, 27, 23), 7, [1, 2, 3]), night(at(2026, 11, 29, 23), 3, [5]), night(at(2026, 11, 30, 3), 2, [6, 7]), night(at(2026, 11, 30, 23), 7, [])];
  const d = days(list, off, 5);
  assert.deepEqual(d.map(x => [short(x.day), x.count]), [['12/27', null], ['12/28', 3], ['12/29', null], ['12/30', 3], ['12/31', 0]]);
  assert.equal(d[3].secs, 5 * H);
  assert.deepEqual(days([], off, 7), []);
});
