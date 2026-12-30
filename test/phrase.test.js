import test from 'node:test';
import assert from 'node:assert/strict';
import { phrases } from '../public/lib/phrase.js';

test('言葉の途中では切らない', () => {
  assert.deepEqual(phrases('ご自分で「この音を提供」を押した音のほかは、'), ['ご自分で', '「この音を提供」を', '押した', '音のほかは、']);
  assert.deepEqual(phrases('ページを開いて「取り消す」'), ['ページを', '開いて', '「取り消す」']);
  assert.deepEqual(phrases('ひと晩の録音を選ぶと'), ['ひと晩の', '録音を', '選ぶと']);
  assert.equal(phrases('ご自分で聞いて、お使いください。').join(''), 'ご自分で聞いて、お使いください。');
});
