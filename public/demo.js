// テスト版だけの部品。本番 (main) には入れない。
// 録音がなくても新しい表示を試せるように、サンプルの音を使って「見本の一晩」と過去の日の記録を組み立てる。何も保存しない。
import { sample, demo } from './app.js';

const H = 3600, at = (daysAgo, h, m) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(h, m, 0, 0); return d.getTime(); };
const past = (daysAgo, h, m, hours, perHour) => ({
  id: 'demo' + daysAgo, start: at(daysAgo + (h > 12 ? 1 : 0), h, m), duration: hours * H,
  bouts: perHour.flatMap((n, i) => Array.from({ length: n }, (_, k) => { const t = (i + (k + .5) / n) * H; return { t, kept: false, at: [t] }; })),
});

document.getElementById('demo').onclick = async () => {
  const r = await sample(); if (!r) return;
  // [サンプルの何番目の場面を, 何時間後, 何分後に置くか]。最初と最後の1つは、布団に入った直後と起きたあとの音のつもり
  const put = [[6, 0, 4], [2, 2, 10], [3, 3, 20], [4, 4, 50], [0, 5, 20], [6, 7, 8]];
  const bouts = put.map(([i, h, m]) => {
    const b = r.bouts[i % r.bouts.length], d = h * H + m * 60 - b.t;
    return { ...b, li: undefined, mark: null, t: b.t + d, end: b.end + d, from: b.from + d, coughs: b.coughs.map(c => ({ ...c, t: c.t + d, end: c.end + d })) };
  });
  demo({ id: 'demo0', name: '見本の一晩', sample: true, demo: true, start: at(1, 23, 25), startFrom: 'demo', duration: 7.2 * H, bouts },
    [past(5, 23, 40, 7, [4, 3, 5, 6, 8, 14, 12]), past(4, 0, 20, 6.5, [3, 2, 6, 7, 13, 11, 3]), past(2, 23, 10, 7.5, [5, 2, 3, 4, 6, 9, 6, 3]), past(1, 23, 50, 7, [2, 1, 3, 4, 5, 7, 6])]);
};
