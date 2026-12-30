import test from 'node:test';
import assert from 'node:assert/strict';
import { feature, blend, lesson, sorter } from '../public/lib/learn.js';

// 種類ごとに高い点数の場所が違う、521個の点数を作る
const sound = (seed, wobble = 0) => feature(Array.from({ length: 521 }, (_, i) => (i * 7 + seed * 131) % 521 < 40 ? 0.3 + wobble * ((i * 13) % 7) / 40 : 0.0005));
const cough = w => sound(1, w), dog = w => sound(2, w), door = w => sound(3, w);
const ask = (f, score = 0.4, sure = true) => ({ f, score, sure });

test('「違う」とした音に似た音だけを、次から除く', () => {
  const l = lesson('a', [{ t: 1, f: dog(), mark: 'no', counted: false }, { t: 9, f: cough(), mark: null, counted: true }]), s = sorter([l]);
  assert.equal(s(ask(dog(1))), 'no');
  assert.equal(s(ask(cough(1))), null);
  assert.equal(s(ask(door())), null);
});
test('「数える」とした音に似た要確認の音は、次から数える', () => {
  const s = sorter([lesson('a', [{ t: 1, f: door(), mark: 'yes', counted: true }])]);
  assert.equal(s(ask(door(1), 0.2, false)), 'yes');
  assert.equal(s(ask(dog(1), 0.2, false)), null);
});
test('何も直していない録音からは覚えない。覚えたことがなければ、いつもの判定のまま', () => {
  assert.equal(lesson('a', [{ t: 1, f: cough(), mark: null, counted: true }]), null);
  assert.equal(sorter([])(ask(dog())), null);
  assert.equal(sorter([lesson('a', [{ t: 1, f: dog(), mark: 'no' }])])({ f: null, score: 0.4, sure: true }), null);
});
test('「違う」に似たまま残っている音は、咳の手本にしない', () => {
  const l = lesson('a', [{ t: 1, f: dog(), mark: 'no' }, { t: 5, f: dog(0.5), mark: null, counted: true }, { t: 9, f: cough(), mark: null, counted: true }]);
  assert.deepEqual(l.own.map(x => x.t), [9]);
  assert.equal(sorter([l])(ask(dog(1))), 'no');
});
test('手本にする咳は40個まで。特徴の長さは1にそろう', () => {
  const l = lesson('a', [{ t: 0, f: dog(), mark: 'no' }, ...Array.from({ length: 200 }, (_, i) => ({ t: i + 1, f: cough(i / 200), mark: null, counted: true }))]);
  assert.equal(l.own.length, 40);
  assert.ok(Math.abs(Math.hypot(...blend([cough(), dog(), undefined])) - 1) < 1e-5);
});
