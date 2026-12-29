import test from 'node:test';
import assert from 'node:assert/strict';
import { SR, PARAMS, enhance, findOnsets, decide, bouts } from '../public/lib/detect.js';

const on = (t, cough, sneeze = 0, hi = -30) => ({ t, end: t + 0.3, hi, cough, sneeze });

test('短い破裂音の位置を見つける', () => {
  const x = new Float32Array(SR * 20);
  let s = 1; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x3fffffff - 1;
  for (let i = 0; i < x.length; i++) x[i] = rnd() * 1e-3;
  for (const t of [3, 9.5]) for (let i = 0; i < SR * 0.2; i++) x[t * SR + i] += rnd() * 0.3 * Math.exp(-i / (SR * 0.05));
  const got = findOnsets(x).map(o => o.t);
  assert.equal(got.length, 2);
  assert.ok(Math.abs(got[0] - 3) < 0.04 && Math.abs(got[1] - 9.5) < 0.04, String(got));
});

test('ノイズ除去: 背景音は下がり、何も引かなければ元の音のまま', () => {
  const x = Float32Array.from({ length: SR * 12 }, (_, i) => Math.sin(i * 0.9) * 0.01 + Math.sin(i * 0.31) * 0.01);
  const same = enhance(x, { noise: 0, floor: 0 });
  for (let i = 1000; i < x.length - 1000; i += 97) assert.ok(Math.abs(same[i] - x[i]) < 1e-6);
  const e = a => a.subarray(SR, SR * 11).reduce((p, v) => p + v * v, 0);
  assert.ok(e(enhance(x)) < e(x) * 0.1);
});

test('咳もくしゃみも数え、くしゃみ寄りの音にだけ印が付く', () => {
  const d = decide([on(1, 0.9), on(10, 0.05, 0.8), on(20, 0.4, 0.5)]);
  assert.deepEqual(d.map(c => [c.sure, c.sneezy]), [[true, false], [true, true], [true, false]]);
});

test('自信のない音は要確認。確実な咳のすぐ近くなら数える', () => {
  const mid = (PARAMS.reviewScore + PARAMS.countScore) / 2;
  assert.deepEqual(decide([on(1, mid)]).map(c => c.sure), [false]);
  assert.deepEqual(decide([on(1, 0.9), on(2, mid)]).map(c => c.sure), [true, true]);
  assert.equal(decide([on(1, PARAMS.reviewScore / 2)]).length, 0);
});

test('1回の咳の後半を2回目と数えない', () => {
  assert.equal(decide([on(1, 0.9, 0, -20), on(1.3, 0.9, 0, -40)]).length, 1);
  assert.equal(decide([on(1, 0.9, 0, -20), on(1.45, 0.9, 0, -22)]).length, 2);
});

test('2秒以内に続く咳は1つの場面にまとまる', () => {
  assert.deepEqual(bouts(decide([on(1, 0.9), on(2, 0.9), on(10, 0.9)])).map(b => b.coughs.length), [2, 1]);
});
