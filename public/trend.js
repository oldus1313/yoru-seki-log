import { el, span, pad } from './lib/dom.js';
import { hours, days, counted, range, short } from './lib/nights.js';

const $ = id => document.getElementById(id);

// ---------- 1時間ごとの帯 ----------
export function strip(n, trim) {
  const list = hours(n, trim), max = Math.max(...list.map(h => h.count)), ol = el('ol', 'hours');
  ol.append(...list.map(h => {
    const li = el('li', 'l' + (h.count ? Math.ceil(h.count / max * 4) : 0));
    li.append(el('b', '', h.count), el('span', '', h.label));
    if (h.secs < 3300) li.append(el('small', '', `${Math.max(1, Math.round(h.secs / 60))}分`));   // 端の、1時間に満たないところ
    li.setAttribute('aria-label', `${h.label} ${h.count}回`);
    return li;
  }));
  return ol;
}
export function busiest(n, trim) {
  const list = hours(n, trim), max = Math.max(...list.map(h => h.count)), top = list.filter(h => h.count === max);
  return n.start != null && max >= 3 && top.length <= 2 ? `いちばん多いのは${top.map(h => h.label + '台').join('と')}で、${max}回です。` : '';
}

// ---------- 日ごとの推移 ----------
let mode = 'count', len = 7, open = null, undo = null;
const MODES = { count: '回数', rate: '1時間あたり' };
const week = day => '日月火水木金土'[new Date(day + 'T12:00').getDay()];

// nights: 全部の夜 / trim: 数えない時間 / now: いま表示している夜の日付 / why: 推移に入らない理由 / drop, restore: 消す・戻す
export function drawTrend({ nights, trim, now, why, failed, drop, restore }) {
  const again = () => drawTrend({ nights, trim, now, why, failed, drop, restore });
  const old = days(nights, trim, 7).length && days(nights, trim, 30).slice(0, 23).some(d => d.count != null);
  if (!old) len = 7;
  const list = days(nights, trim, len), value = d => d.count == null ? null : mode === 'count' ? d.count : d.count / (d.secs / 3600);
  if (!list.some(d => d.day === open && d.count != null)) open = null;
  const max = Math.max(1, ...list.map(d => value(d) ?? 0)), text = v => mode === 'count' ? String(v) : v.toFixed(1);
  const hot = open ?? (list.some(d => d.day === now && d.count != null) ? now : list.at(-1)?.day);

  $('trend').hidden = !nights.length && !why && !undo;
  $('trendPick').hidden = !nights.length;
  const choice = (label, on, f) => { const b = el('button', '', label); b.setAttribute('aria-pressed', on); b.onclick = () => { f(); again(); }; return b; };
  $('trendPick').replaceChildren(...Object.keys(MODES).map(k => choice(MODES[k], mode === k, () => { mode = k; })),
    ...(old ? [7, 30].map(k => choice(`${k}日`, len === k, () => { len = k; })) : []));

  $('trendBars').className = len > 7 ? 'many' : '';
  $('trendBars').replaceChildren(...list.map((d, i) => {
    const li = el('li'), v = value(d), date = el('span', 'date', len === 7 || (list.length - 1 - i) % 7 === 0 ? short(d.day) : '');
    if (v == null) { li.className = 'blank'; const plot = el('span', 'plot'); plot.append(el('span', 'val', len === 7 ? '－' : '')); li.append(plot, date); li.setAttribute('aria-label', `${short(d.day)} 録音なし`); return li; }
    const b = el('button', d.day === hot ? 'hot' : ''), bar = el('i');
    bar.style.height = v / max * 140 + 'px';
    const plot = el('span', 'plot'); plot.append(el('span', 'val', len === 7 || d.day === hot || v === max ? text(v) : ''), bar);
    b.append(plot, date);
    b.setAttribute('aria-label', `${short(d.day)} ${text(v)}回`); b.setAttribute('aria-expanded', d.day === open);
    b.onclick = () => { open = open === d.day ? null : d.day; undo = null; again(); };
    li.append(b); return li;
  }));

  const x = list.find(d => d.day === open); $('trendDay').hidden = !x;
  if (x) {
    const del = el('button', 'plain', 'この日の記録を消す');
    del.onclick = () => { undo = { nights: x.nights, text: `${short(x.day)}の記録を消しました。` }; open = null; drop(x.nights); };
    $('trendDay').replaceChildren(el('h4', '', `${short(x.day)}（${week(x.day)}）`), ...x.nights.flatMap(n => {
      const d = new Date(n.start), [a, b] = range(n, trim), c = counted(n, trim).length;
      return [el('p', '', `${c}回（1時間あたり${(c / ((b - a) / 3600)).toFixed(1)}回）　${d.getHours()}:${pad(d.getMinutes())}から${span(n.duration)}`), strip(n, trim)];
    }), del);
  }

  $('trendUndo').replaceChildren();
  if (undo) $('trendUndo').append(undo.text);
  if (undo?.nights) { const b = el('button', 'plain', '元に戻す'), back = undo.nights; b.onclick = () => { undo = null; restore(back); }; $('trendUndo').append(b); }
  $('trendClear').hidden = !nights.length;
  $('trendClear').onclick = () => { undo = { nights: nights.slice(), text: '推移の記録をすべて消しました。' }; open = null; drop(undo.nights); };

  const cut = [trim.head && `最初の${trim.head}分`, trim.tail && `最後の${trim.tail}分`].filter(Boolean).join('と');
  $('trendNote').textContent = [why, failed && 'この端末には記録を残せませんでした。画面を閉じると、今回の分は推移から消えます。',
    nights.length && `日付は起きた日です。棒を押すと、その日の時間帯が見られます。${cut ? `どの日も${cut}は数えていません。` : ''}スマホの置き場所が変わると、拾える回数も変わります。`].filter(Boolean).join('');
  $('trendKeep').hidden = !nights.length || navigator.standalone !== false;   // iPhoneのSafariで開いているときだけ
}
export const say = text => { undo = text ? { text } : null; };           // 推移の欄に一言出す。空なら消す
