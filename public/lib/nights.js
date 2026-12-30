// 夜ごとの記録。端末に残すのは数字だけで、音とファイル名は入れない。
//   { id, start: 録音開始(ms), duration: 秒, bouts: [{ t: 場面の始まり(秒), kept: 手で「数える」にした, at: [咳の位置(秒)] }] }
// 回数ではなく位置を残すので、「数えない時間」を変えたときに過去の夜も同じ条件で数え直せる。
import { pad } from './dom.js';

const dayOf = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
// 日付は録音が終わった日（起きた日）。0時の前と後のどちらに寝ても、続いた夜が1日ずつ並ぶ。
export const wakeDay = n => dayOf(n.start + n.duration * 1000);
export const short = day => day.slice(5).split('-').map(Number).join('/');

// 数える範囲（秒）。除く時間が録音の半分を超えるほど短い録音では、除かずに全部を数える。
export function range(n, trim) {
  const a = trim.head * 60, b = trim.tail * 60;
  return a + b <= n.duration / 2 ? [a, n.duration - b] : [0, n.duration];
}
export const inside = (t, [a, b]) => t >= a && t < b;
export const counted = (n, trim) => { const r = range(n, trim); return n.bouts.filter(b => b.kept || inside(b.t, r)).flatMap(b => b.at); };

// 1時間ごとの回数。開始時刻が分かれば「23時」「0時」…、分からなければ開始からの時間で区切る。
export function hours(n, trim) {
  const d = new Date(n.start ?? 0), known = n.start != null, zero = known ? d.getMinutes() * 60 + d.getSeconds() : 0;
  const [a, b] = range(n, trim), at = counted(n, trim), out = [];
  for (let i = 0; i * 3600 - zero < n.duration; i++) {
    const from = i * 3600 - zero, count = at.filter(t => t >= from && t < from + 3600).length;
    const secs = Math.max(0, Math.min(b, from + 3600) - Math.max(a, from));
    if (secs || count) out.push({ label: known ? `${(d.getHours() + i) % 24}時` : `${i}h〜`, secs, count });
  }
  return out;
}

// 最後の記録までの len 日ぶん。録音のない日は null（0回とは区別する）。同じ日の録音は足し合わせる。
export function days(nights, trim, len) {
  const by = new Map();
  for (const n of nights) {
    const k = wakeDay(n), [a, b] = range(n, trim), x = by.get(k) ?? { count: 0, secs: 0, nights: [] };
    x.count += counted(n, trim).length; x.secs += b - a; x.nights.push(n); by.set(k, x);
  }
  const end = [...by.keys()].sort().pop(); if (!end) return [];
  const [y, m, d] = end.split('-').map(Number);
  return Array.from({ length: len }, (_, i) => { const day = dayOf(new Date(y, m - 1, d - len + 1 + i, 12).getTime()); return { day, ...(by.get(day) ?? { count: null }) }; });
}
