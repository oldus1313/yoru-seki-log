// 使う人の「違う」「数える」を覚え、次の録音から似た音を自動で振り分ける。
// すべて端末の中で行う。覚えるのは音そのものではなく、AIが付けた521種類の点数を並べた「音の特徴」。
// 基準値の根拠は README の「使うほど合っていく」を参照。
const LIKE = 0.85;        // 特徴がこれ以上近ければ「似た音」とみなす（1が同じ音）
const SURER = 0.3;        // 咳らしい点数が高い音ほど、よく似ていないと除かない
const OWN = 40;           // 1つの録音から手本にする「直されなかった咳」の上限
export const KEEP = 60;   // 覚えておく録音の数

const unit = x => { const n = Math.hypot(...x) || 1; return x.map(v => v / n); };
// 点数は小さいものほど細かく比べられるように、対数にしてから長さをそろえる
export const feature = scores => unit(Float32Array.from(scores, v => Math.log10(v + 1e-3) + 3));
export function blend(list) {             // 続けて出た咳は、特徴を平均して1つにする
  const fs = list.filter(Boolean); if (!fs.length) return null;
  return unit(fs[0].map((_, i) => fs.reduce((a, f) => a + f[i], 0)));
}
const near = (f, list) => { let m = -1; for (const g of list) { let s = 0; for (let i = 0; i < f.length; i++) s += f[i] * g.f[i]; if (s > m) m = s; } return m; };

// 1つの録音から覚える内容。bouts は { t, f, mark, counted }。何も直していない録音からは覚えない
export function lesson(id, bouts) {
  const get = list => list.map(({ t, f }) => ({ t, f })), has = bouts.filter(b => b.f);
  const no = get(has.filter(b => b.mark === 'no')), yes = get(has.filter(b => b.mark === 'yes'));
  if (!no.length && !yes.length) return null;
  // 直されなかった咳も「この人の咳」の手本にする。これがないと、本物の咳まで除きやすくなる。
  // ただし「違う」に似たものは、押し忘れかもしれないので手本にしない
  const own = get(has.filter(b => !b.mark && b.counted)).filter(b => near(b.f, no) <= LIKE), step = Math.max(1, own.length / OWN);
  return { id, no, yes, own: Array.from({ length: Math.min(OWN, own.length) }, (_, i) => own[Math.floor(i * step)]) };
}

// 覚えた内容から、音を振り分ける関数を作る。返すのは 'no'（除く）、'yes'（数える）、null（いつもの判定のまま）
export function sorter(lessons) {
  const no = lessons.flatMap(l => l.no), yes = lessons.flatMap(l => l.yes), own = lessons.flatMap(l => l.own);
  return ({ f, score, sure }) => {
    if (!f || !no.length && !yes.length) return null;
    const a = near(f, no), b = near(f, yes);
    if (sure) return a > LIKE + SURER * Math.max(0, score - 0.25) && a > b && a > near(f, own) ? 'no' : null;
    return b > LIKE && b > a ? 'yes' : a > LIKE && a > b ? 'no' : null;
  };
}
