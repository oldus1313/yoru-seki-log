import { openAudio } from './lib/media.js';
import { SR, PARAMS, decide, bouts } from './lib/detect.js';
import { el, svg, pad, span } from './lib/dom.js';
import { wakeDay, short, range, inside } from './lib/nights.js';
import { strip, busiest, drawTrend, say } from './trend.js';
import { wav } from './lib/sound.js';
import { tidy } from './lib/phrase.js';
import { blend, lesson, sorter, KEEP } from './lib/learn.js';

const $ = id => document.getElementById(id);
tidy(document.querySelector('main'));
const CORE = 60, EDGE = 1.6;              // 60秒ずつ解析し、つなぎ目は前後1.6秒重ねる
let run = null;                           // 解析中の作業。やめるボタンで stop が立つ
let R = null;                             // 表示中の結果
let tab = 'yes', shown = 40, undo = null;
let named = false;                        // ファイル名を見せているか。住所が入ることがあるので、開くたびに隠した状態から始める
let lessons = [];                         // 覚えたこと。録音ごとに { id, at, no, yes, own }
let nights = [], failed = false;          // 夜ごとの記録（数字だけ）
let trim = { head: 0, tail: 0 };          // 数えない時間（分）
try { trim = { ...trim, ...JSON.parse(localStorage.getItem('yoru-seki-trim')) }; } catch {}

// ---------- 解析 ----------
function makeWorker() {
  const w = new Worker(new URL('worker.js', import.meta.url), { type: 'module' });
  const wait = new Map(); let id = 0, dead = null;
  const fail = e => { dead = e; for (const p of wait.values()) p.no(e); wait.clear(); };
  w.onmessage = ({ data }) => {
    const p = wait.get(data.id); wait.delete(data.id);
    if (data.type === 'error') p?.no(new Error(data.message)); else p?.ok(data);
  };
  w.onerror = e => fail(new Error(e.message || '解析プログラムを読み込めませんでした'));
  return {
    ask: (msg, move = []) => dead ? Promise.reject(dead) : new Promise((ok, no) => { wait.set(++id, { ok, no }); w.postMessage({ ...msg, id }, move); }),
    end() { w.terminate(); fail(new Error('stopped')); },
  };
}

async function analyze(file, sample = false) {
  const job = run = { stop: false, workers: [] };
  show('busy'); $('error').hidden = true;
  $('busyName').textContent = sample ? 'サンプル' : '録音データ';
  progress(0, '準備しています');
  let lock; try { lock = await navigator.wakeLock?.request('screen'); } catch {}
  // 画面を点けたままにできない環境では、自動ロックで止まることを伝える
  $('awake').textContent = lock ? '' : '画面が自動で消えると解析が止まります。ときどき画面に触れるか、iPhoneの「設定」→「画面表示と明るさ」→「自動ロック」を一時的に「なし」にしてください。';
  try {
    const src = await openAudio(file);
    if (src.duration < 0.5) throw new Error('録音が短すぎます。');
    const n = Math.ceil(src.duration / CORE), count = Math.min(n, (navigator.hardwareConcurrency || 2) >= 4 ? 2 : 1);
    job.workers = Array.from({ length: count }, makeWorker);
    await Promise.all(job.workers.map(w => w.ask({ type: 'init' })));
    const onsets = []; let next = 0, done = 0; const t0 = performance.now();
    await Promise.all(job.workers.map(async w => {
      while (next < n && !job.stop) {
        const i = next++, from = i * CORE, to = (i + 1) * CORE, base = Math.max(0, from - EDGE);
        const pcm = await src.read(base, to + EDGE);
        const r = await w.ask({ type: 'pcm', pcm, base, from, to }, [pcm.buffer]);
        onsets.push(...r.onsets); done++;
        const left = (performance.now() - t0) / done * (n - done) / 1000;
        progress(done / n * 0.95, `${span(Math.min(src.duration, done * CORE))} / ${span(src.duration)}` + (done > 3 && left > 5 ? `　あと約${left > 90 ? Math.round(left / 60) + '分' : Math.ceil(left / 5) * 5 + '秒'}` : ''));
      }
    }));
    if (job.stop) return;
    const list = bouts(decide(onsets));
    for (const [i, b] of list.entries()) {
      if (job.stop) return;
      b.from = Math.max(0, b.t - 0.4);
      const x = await src.read(b.from, b.end + 0.5);
      b.pcm = Int16Array.from(x, v => Math.max(-32768, Math.min(32767, Math.round(v * 32767))));
      b.mark = null;
      if (i % 10 === 0) progress(0.95 + 0.05 * i / list.length, `音を切り出しています　${i + 1} / ${list.length}`);
    }
    for (const b of list) { b.f = blend(b.coughs.map(c => c.f)); for (const c of b.coughs) delete c.f; }
    R = { id: `${src.created ?? file.lastModified}-${Math.round(src.duration)}`, name: file.name, sample, duration: src.duration, start: src.created, startFrom: src.created ? 'file' : null, bouts: list };
    tab = 'yes'; shown = 40; undo = null; named = false; say(); $('learnUndo').replaceChildren();
    recall(); sort(); keep(); render(); show('result');
  } catch (e) {
    if (job.stop) return;
    console.error(e);
    $('error').textContent = `解析できませんでした。${e.message || e}`; $('error').hidden = false;
    show('home');
  } finally {
    job.workers.forEach(w => w.end()); lock?.release().catch(() => {});
    if (run === job) run = null;
  }
}

function progress(p, text) {
  $('fill').style.width = p * 100 + '%'; $('busyText').textContent = text;
  document.querySelector('.bar').setAttribute('aria-valuenow', Math.round(p * 100));
}
function show(id) {
  stopPlay();
  if (id !== 'result' && R?.demo) { ({ R, nights } = before); undo = null; say(); if (R) render(); }   // 見本を閉じたら、元の結果と記録に戻す
  for (const s of ['home', 'busy', 'result']) $(s).hidden = s !== id;
  $('back').hidden = !R; $('note').textContent = '';
  // 推移は、最初の画面では案内の下、結果の画面ではグラフの下に置く
  if (id !== 'busy') { document.querySelector(id === 'home' ? '.intro' : '.night').after($('trend')); trend(); }
  scrollTo(0, 0); if (id === 'result') draw();
}

// ---------- 数え方と書式 ----------
const cut = b => b.mark == null && !inside(b.t, range(R, trim));     // 数えない時間に入っている音
const auto = b => b.learned ?? (b.sure ? 'yes' : 'maybe');           // 覚えたことがあれば、それを優先する
const state = b => b.mark ?? (cut(b) ? 'no' : auto(b));
const sureOf = b => (b.mark ?? b.learned) === 'yes' ? b.coughs : b.coughs.filter(c => c.sure);
const size = b => sureOf(b).length || b.coughs.length;
const pick = s => R.bouts.filter(b => state(b) === s);
const clock = (t, sec = true) => {
  if (R.start != null) { const d = new Date(R.start + t * 1000); return `${d.getHours()}:${pad(d.getMinutes())}${sec ? ':' + pad(d.getSeconds()) : ''}`; }
  const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = Math.floor(t % 60);
  if (R.duration < 3600) return `${m}:${pad(s)}`;        // 1時間未満の録音は、どこでも「分:秒」で表す
  return `${h}:${pad(m)}${sec ? ':' + pad(s) : ''}`;
};

// ---------- 結果の表示 ----------
function render() {
  const yes = pick('yes'), total = yes.reduce((a, b) => a + size(b), 0), sneezy = yes.reduce((a, b) => a + b.coughs.filter(c => c.sneezy).length, 0);
  const [from, to] = range(R, trim), secs = to - from;
  $('src').textContent = `${R.sample ? R.name : named ? R.name : `録音データ${R.start != null ? `（${short(wakeDay(R))}）` : ''}`}　${span(R.duration)}の録音`;
  $('name').hidden = !!R.sample; $('name').textContent = named ? 'ファイル名を隠す' : 'ファイル名を表示';
  $('lead').textContent = total ? `咳・くしゃみは${total}回` : '咳・くしゃみは見つかりませんでした';
  const long = yes.reduce((m, b) => size(b) > size(m) ? b : m, yes[0]);
  const facts = total ? [
    R.duration < 1800 ? ['1分あたり', (total / (secs / 60)).toFixed(1), '回'] : ['1時間あたり', (total / (secs / 3600)).toFixed(1), '回'],
    ['出た場面', yes.length, '回'],
    ['いちばん続いた場面', size(long), `回（${clock(long.t, false)}）`],
    ['うち、くしゃみっぽい音', sneezy, '回'],
  ] : [];
  $('facts').replaceChildren(...facts.map(([k, v, u]) => { const d = el('div'), dd = el('dd', '', String(v)); dd.append(el('small', '', u)); d.append(el('dt', '', k), dd); return d; }));
  if (R.start != null) { const d = new Date(R.start); $('start').value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; } else $('start').value = '';
  $('startNote').textContent = R.startFrom === 'file' ? '録音ファイルに書かれていた日時です。違っていたら直してください。' : R.start == null ? `入れると、グラフと一覧が実際の時刻になります${R.sample ? '' : '。日ごとの推移にも加わります'}。今は録音開始からの経過時間です。` : '';
  $('hours').hidden = !total || R.duration < 3600;
  if (!$('hours').hidden) { const n = night(); $('hoursTitle').textContent = R.start != null ? '時間帯ごとの回数' : '録音開始からの1時間ごとの回数'; $('hoursText').textContent = busiest(n, trim); $('hoursStrip').replaceChildren(strip(n, trim)); }
  for (const k of ['head', 'tail']) $(k).value = trim[k];
  const wanted = trim.head + trim.tail > 0;
  $('trimNote').textContent = !wanted ? '布団に入ってすぐの物音や、起きたあとの操作音が多いときに使います。その間の咳も数えなくなります。'
    : secs === R.duration ? 'この録音は短いので、除かずに全部を数えています。' : 'グラフの暗い部分は数えていません。その間の音は「除いた音」にあり、「数える」で戻せます。';
  draw(); renderList(); trend(); learned();
}

// ---------- 夜ごとの記録 ----------
const LONG = 1800;                        // これより短い録音は、ひと晩の記録とみなさない
const night = () => ({ id: R.id, start: R.start, duration: R.duration, bouts: R.bouts.filter(b => (b.mark ?? auto(b)) === 'yes').map(b => ({ t: b.t, kept: b.mark === 'yes', at: sureOf(b).map(c => c.t) })) });
const why = () => !R || R.sample && !R.demo || R.dropped ? '' : R.duration < LONG ? '30分より短い録音は、推移に入れていません。' : R.start == null ? '録音を始めた時刻を入れると、この録音も推移に入ります。' : '';
function trend() {
  const on = !$('result').hidden && R;
  drawTrend({ nights, trim, failed, now: on && R.start != null ? wakeDay(R) : null, why: on ? why() : '', drop: list => forget(list), restore });
}
const saveNights = list => { if (!R?.demo) store('readwrite', s => { for (const n of list) s.put(n, 'night:' + n.id); return s.count(); }).then(() => { failed = false; }, () => { failed = true; trend(); }); };
function remember() {
  if (R.sample || R.dropped || R.duration < LONG) return;
  nights = nights.filter(n => n.id !== R.id);
  if (R.start == null) return store('readwrite', s => s.delete('night:' + R.id)).catch(() => {});
  const n = night(); nights.push(n); saveNights([n]);
  navigator.storage?.persist?.().catch(() => {});
}
function forget(list) {
  const ids = new Set(list.map(n => n.id)); nights = nights.filter(n => !ids.has(n.id));
  if (ids.has(R?.id)) R.dropped = true;   // 消したあとに「違う」などを押しても、勝手に戻さない
  if (!R?.demo) store('readwrite', s => { for (const id of ids) s.delete('night:' + id); return s.count(); }).catch(() => { nights.push(...list); say('消せませんでした。もう一度押してください。'); trend(); });
  trend();
}
function restore(list) { nights.push(...list); if (list.some(n => n.id === R?.id)) R.dropped = false; saveNights(list); trend(); }

let hits = [];
function draw() {
  const box = $('chart'), W = box.clientWidth; if (!R || !W) return;
  const H = 250, L = 38, top = 26, base = 176, iw = W - L - 4;
  const step = [5, 10, 30, 60, 120, 300, 600, 900, 1800, 3600].find(s => R.duration / s <= Math.min(32, iw / 11)) ?? 3600;
  // 時刻が分かっているときは、棒の区切りを「2:00〜2:30」のようにきりのよい時刻に合わせる
  const zero = R.start != null ? ((new Date(R.start).getHours() * 60 + new Date(R.start).getMinutes()) * 60 + new Date(R.start).getSeconds()) % step : 0;
  const n = Math.ceil((R.duration + zero) / step), bins = Array.from({ length: n }, () => 0);
  for (const b of pick('yes')) for (const c of sureOf(b)) bins[Math.min(n - 1, Math.floor((c.t + zero) / step))]++;
  const max = Math.max(...bins), tick = [1, 2, 5, 10, 20, 50, 100, 200, 500].find(s => max / s <= 4) ?? 1000, yTop = Math.max(tick, Math.ceil(max / tick) * tick);
  const X = t => L + (t + zero) / (n * step) * iw, Y = v => base - v / yTop * (base - top);
  const unit = step >= 60 ? `${step / 60 >= 60 ? '1時間' : step / 60 + '分'}` : `${step}秒`;
  $('chartTitle').textContent = max ? `${unit}ごとの回数` : 'この録音の時間の流れ';
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${unit}ごとの咳・くしゃみの回数。最も多い区間は${max}回。` });
  if (max) for (let v = tick; v <= yTop; v += tick) s.append(svg('line', { class: 'grid', x1: L, x2: W, y1: Y(v), y2: Y(v) }), svg('text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end' }, v));
  const [a0, b0] = range(R, trim);         // 数えない時間を暗くする
  for (const [a, b] of [[0, a0], [b0, R.duration]]) if (b > a) s.append(svg('rect', { class: 'off', x: X(a), y: top, width: X(b) - X(a), height: base - top }));
  s.append(svg('line', { class: 'grid', x1: L, x2: W, y1: base + .5, y2: base + .5 }));
  const slot = iw / n, bw = Math.min(24, Math.max(2, slot - 2)), peak = bins.indexOf(max);
  hits = [];
  bins.forEach((v, i) => {
    const x = L + (i + .5) * slot - bw / 2, y = Y(v), r = Math.min(4, bw / 2, base - y);
    if (v) s.append(svg('path', { fill: 'var(--hot)', d: `M${x} ${base}V${y + r}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${base}z` }));
    if (v && i === peak) s.append(svg('text', { class: 'peak', x: Math.max(L + 12, Math.min(W - 14, x + bw / 2)), y: y - 7, 'text-anchor': 'middle' }, v));
    const a = Math.max(0, i * step - zero), b = Math.min(R.duration, (i + 1) * step - zero);
    hits.push({ x0: L + i * slot, x1: L + (i + 1) * slot, text: `${clock(a, step < 60)}〜${clock(b, step < 60)}　${v}回` });
  });
  // 下の段: 1つずつの場所。塗り＝数えた音、中抜き＝要確認
  const row = 222;
  for (const b of R.bouts) {
    const st = state(b); if (st === 'no') continue;
    s.append(svg('circle', { cx: X(b.t), cy: row, r: 4, ...(st === 'yes' ? { fill: 'var(--hot)', stroke: 'var(--up)', 'stroke-width': 1 } : { fill: 'var(--up)', stroke: 'var(--ink)', 'stroke-width': 1.5 }) }));
  }
  // 時刻の目盛り
  const every = [5, 10, 30, 60, 120, 300, 600, 1800, 3600, 7200, 10800].find(e => e >= step && R.duration / e * (step < 60 ? 62 : 48) <= iw) ?? 14400;
  const day0 = R.start != null ? ((new Date(R.start).getHours() * 60 + new Date(R.start).getMinutes()) * 60 + new Date(R.start).getSeconds()) : 0;
  for (let t = (every - day0 % every) % every; t <= R.duration; t += every) {
    const x = X(t); if (x > W - 18) break;
    s.append(svg('line', { class: 'grid', x1: x, x2: x, y1: base, y2: base + 6 }), svg('text', { x: Math.max(L, x), y: base + 22, 'text-anchor': x < L + 14 ? 'start' : 'middle' }, clock(t, every < 60)));
  }
  const maybe = pick('maybe').length;
  s.append(svg('text', { x: L, y: H - 6 }, `●数えた音${maybe ? '　○要確認' : ''}（押すとその音へ移動）`));
  s.addEventListener('pointermove', e => tip(e)); s.addEventListener('pointerleave', () => $('tip').hidden = true);
  s.addEventListener('click', e => {
    const r = s.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; tip(e);
    if (y < base + 26) return;
    const near = R.bouts.filter(b => state(b) !== 'no').map(b => [Math.abs(X(b.t) - x), b]).sort((a, b) => a[0] - b[0])[0];
    if (near && near[0] < 22) jump(near[1]);
  });
  box.replaceChildren(s);
}
function tip(e) {
  const r = $('chart').getBoundingClientRect(), x = e.clientX - r.left, h = hits.find(h => x >= h.x0 && x < h.x1), t = $('tip');
  if (!h || e.clientY - r.top > 200) return t.hidden = true;
  t.textContent = h.text; t.hidden = false;
  const p = $('chart').offsetLeft, w = t.offsetWidth;
  t.style.left = Math.max(p, Math.min(p + r.width - w, p + (h.x0 + h.x1) / 2 - w / 2)) + 'px'; t.style.top = $('chart').offsetTop - 8 + 'px';
}
new ResizeObserver(() => draw()).observe($('chart'));

// ---------- 音の一覧 ----------
const TABS = { yes: '数えた音', maybe: '要確認', no: '除いた音' };
const NOTES = { yes: '違う音が混ざっていたら「違う」を押すと、回数とグラフから除かれます。', maybe: '咳かもしれないけれど自信がない音です。回数には入っていません。', no: '回数から除いた音です。' };
const PLAY = 'M6 3v18l15-9z', STOP = 'M5 5h14v14H5z';
function renderList() {
  $('tabs').replaceChildren(...Object.keys(TABS).map(k => { const b = el('button', '', `${TABS[k]} ${pick(k).length}`); b.role = 'tab'; b.id = 'tab-' + k; b.setAttribute('aria-selected', k === tab); b.onclick = () => { stopPlay(); tab = k; shown = 40; renderList(); }; return b; }));
  $('tabNote').textContent = NOTES[tab];
  const all = pick(tab);
  $('acts').hidden = !all.length; $('more').hidden = all.length <= shown;
  $('list').replaceChildren(...all.slice(0, shown).map(card));
  if (!all.length) $('list').append(el('li', 'none', '該当する音はありません。'));
  $('status').replaceChildren();
  if (undo) { const b = el('button', 'plain', '元に戻す'); b.onclick = () => { undo.b.mark = undo.was; undo = null; changed(); }; $('status').append(undo.text, b); }
}
function card(b) {
  const li = el('li'), info = el('div'), judge = el('div', 'judge'), cv = el('canvas'), n = size(b);
  b.li = li;
  const play = el('button', 'play'); play.setAttribute('aria-label', `${clock(b.t)}の音を聞く`);
  play.append(svg('svg', { viewBox: '0 0 24 24' })); play.firstChild.append(svg('path', { d: PLAY }));
  play.onclick = () => { if (now === b) stopPlay(); else { queue = []; playOne(b); } };
  const only = b.coughs.every(c => c.sneezy), some = b.coughs.some(c => c.sneezy);
  info.append(el('div', 'when', clock(b.t)), el('div', 'what', `${n}回${only ? '　くしゃみっぽい' : some ? '　くしゃみっぽい音あり' : ''}${cut(b) ? '　数えない時間の音' : b.mark == null && b.learned ? `　前に「${b.learned === 'no' ? '違う' : '数える'}」とした音に似ています` : ''}`));
  const act = (text, to) => { const x = el('button', 'plain', text); x.onclick = () => { stopPlay(); undo = { b, was: b.mark, text: `${clock(b.t)}の音を${to === 'yes' ? '数えました' : '除きました'}。` }; b.mark = to; changed(); }; judge.append(x); };
  if (tab !== 'yes') act('数える', 'yes');
  if (tab !== 'no') act('違う', 'no');
  li.append(play, info, judge, cv);
  requestAnimationFrame(() => wave(cv, b));
  return li;
}
function changed() { $('learnUndo').replaceChildren(); teach(); keep(); render(); }

// ---------- 使うほど合っていく ----------
const teach = () => {                     // この録音で直したことを覚え直す
  if (R.sample) return;
  const had = lessons.some(l => l.id === R.id), l = lesson(R.id, R.bouts.map(b => ({ t: b.t, f: b.f, mark: b.mark, counted: b.sure && state(b) === 'yes' })));
  if (!l && !had) return;
  lessons = lessons.filter(x => x.id !== R.id); if (l) lessons.push({ ...l, at: Date.now() });
  const old = lessons.sort((a, b) => a.at - b.at).splice(0, Math.max(0, lessons.length - KEEP));
  store('readwrite', s => { for (const x of old) s.delete('learn:' + x.id); return l ? s.put(lessons.at(-1), 'learn:' + R.id) : s.delete('learn:' + R.id); }).catch(() => {});
};
function recall() {                       // 同じ録音を調べ直したときは、前に直したとおりに戻す
  const l = !R.sample && lessons.find(l => l.id === R.id); if (!l) return;
  for (const k of ['no', 'yes']) for (const { t } of l[k]) { const b = R.bouts.find(b => Math.abs(b.t - t) < 0.3); if (b) b.mark = k; }
}
function sort() { const f = sorter(R.sample ? [] : lessons.filter(l => l.id !== R.id)); for (const b of R.bouts) b.learned = f(b); }
function learned() {
  const n = k => lessons.reduce((a, l) => a + l[k].length, 0), did = R.bouts.filter(b => b.mark == null && b.learned && !cut(b)).length;
  $('learn').hidden = !!R.sample; $('forget').hidden = !lessons.length;
  $('learnText').textContent = R.bouts.length && !R.bouts.some(b => b.f) ? 'この結果は前の版で調べたものです。覚えさせるには、録音をもう一度調べてください。'
    : !lessons.length ? '「違う」「数える」を押すと、この端末の中だけで覚えて、次の録音から似た音を自動で振り分けます。'
    : `覚えた音は${n('no') + n('yes')}個です（違う ${n('no')}、数える ${n('yes')}）。${did ? `この録音では${did}個を自動で振り分けました。間違っていたら、押して直すとまた覚えます。` : '次の録音から、似た音を自動で振り分けます。'}`;
}
$('forget').onclick = () => {
  const old = lessons, put = list => { lessons = list; undo = null; sort(); keep(); render(); };
  stopPlay(); store('readwrite', s => { for (const l of old) s.delete('learn:' + l.id); return s.count(); }).then(() => {
    put([]); const b = el('button', 'plain', '元に戻す');
    b.onclick = () => { store('readwrite', s => { for (const l of old) s.put(l, 'learn:' + l.id); return s.count(); }).catch(() => {}); put(old); };
    $('learnUndo').replaceChildren('覚えたことを消しました。', b);
  }, () => { $('learnUndo').textContent = '消せませんでした。もう一度押してください。'; });
};

function wave(cv, b) {
  const w = cv.clientWidth, h = 48, r = devicePixelRatio || 1; if (!w) return;
  cv.width = w * r; cv.height = h * r;
  const g = cv.getContext('2d'); g.scale(r, r);
  const x = b.pcm, m = x.reduce((a, v) => Math.max(a, Math.abs(v)), 1), cols = Math.floor(w / 3), per = x.length / cols;
  const css = getComputedStyle(document.documentElement), hot = css.getPropertyValue('--hot'), soft = css.getPropertyValue('--line');
  for (let i = 0; i < cols; i++) {
    let p = 0; for (let k = Math.floor(i * per); k < (i + 1) * per; k++) p = Math.max(p, Math.abs(x[k] || 0));
    const t = b.from + (i + .5) * per / SR, on = b.coughs.some(c => t >= c.t - 0.03 && t <= c.end), y = Math.max(1, p / m * (h / 2 - 1));
    g.fillStyle = on ? hot : soft; g.fillRect(i * 3, h / 2 - y, 2, y * 2);
  }
}
function jump(b) {
  stopPlay(); tab = state(b); shown = Math.max(40, pick(tab).indexOf(b) + 5); renderList();
  b.li.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); b.li.querySelector('.play').focus({ preventScroll: true });
}

// ---------- 再生と保存 ----------
// 音量は1つずつ聞きやすい大きさにそろえる
const level = b => { const m = b.pcm.reduce((a, v) => Math.max(a, Math.abs(v)), 1); return Math.min(40, 24000 / m); };
function join(list, gap = 0) {
  const out = new Int16Array(list.reduce((a, b) => a + b.pcm.length + gap, 0));
  let p = 0; for (const b of list) { const g = level(b); for (const s of b.pcm) out[p++] = s * g; p += gap; }
  return out;
}
const mp3 = pcm => new Promise((ok, no) => {
  const w = new Worker(new URL('mp3.js', import.meta.url), { type: 'module' });
  w.onmessage = e => { w.terminate(); ok(e.data); };
  w.onerror = () => { w.terminate(); no(new Error('mp3に変換できませんでした')); };
  w.postMessage({ pcm, rate: SR }, [pcm.buffer]);
});
let now = null, queue = [], url = null;
function mark(b, on) { if (!b?.li) return; b.li.classList.toggle('now', on); b.li.querySelector('.play path')?.setAttribute('d', on ? STOP : PLAY); }
function stopPlay() { queue = []; $('player').pause(); mark(now, false); now = null; $('playAll').textContent = '続けて聞く'; }
function playOne(b) {
  mark(now, false); now = b;
  if (url) URL.revokeObjectURL(url);
  const a = $('player'); a.src = url = URL.createObjectURL(wav(join([b])));
  if (b.li?.isConnected) { mark(b, true); if (queue.length) b.li.scrollIntoView({ block: 'nearest' }); }
  a.play().catch(e => { if (e.name !== 'AbortError') { stopPlay(); $('status').textContent = '再生できませんでした。もう一度押してください。'; } });
}
$('player').onended = () => { const b = queue.shift(); if (b) playOne(b); else stopPlay(); };
$('playAll').onclick = () => { if (now) return stopPlay(); queue = pick(tab).slice(); $('playAll').textContent = '止める'; playOne(queue.shift()); };
$('save').onclick = async () => {
  const d = R.start != null ? new Date(R.start) : new Date(), say = t => { $('status').textContent = t; };
  const filename = `咳の音_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.mp3`;
  $('save').disabled = true; say('保存する音を用意しています…');
  try {
    const data = await mp3(join(pick(tab), SR * 0.5));
    if (window.claude?.use) {               // claude.aiの中では、保存は用意された機能を通す
      const dl = await window.claude.use('downloads');
      if (!dl) throw { code: 'unavailable' };
      say('確認の画面が出たら、保存を選んでください。');
      await dl.save({ filename, data }); say('保存しました。');
    } else {
      const a = el('a'); a.href = URL.createObjectURL(data); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      say('保存の画面を開きました。');
    }
  } catch (e) {
    say(e?.code === 'declined' ? '保存を取りやめました。' : e?.code === 'rate_limited' ? '少し待ってから、もう一度押してください。'
      : e?.code ? 'この画面からは保存できません。ブラウザで開いて試してください。' : `保存できませんでした。${e?.message || ''}`);
  } finally { $('save').disabled = false; }
};

// ---------- 最後の結果を端末に残す ----------
const db = () => new Promise((ok, no) => { const r = indexedDB.open('yoru-seki', 1); r.onupgradeneeded = () => r.result.createObjectStore('s'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
let line = Promise.resolve();             // 保存と消去が追い越し合わないように、1つずつ順番に行う
const store = (mode, f) => line = line.catch(() => {}).then(async () => {
  const d = await db();
  try { return await new Promise((ok, no) => { const t = d.transaction('s', mode), q = f(t.objectStore('s')); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); }); } finally { d.close(); }
});
const keep = () => { if (R.demo) return; remember(); const copy = { ...R, bouts: R.bouts.map(({ li, ...b }) => b) }; store('readwrite', s => s.put(copy, 'last')).catch(() => {}); };  // 保存できなくても表示は続ける

// ---------- テスト版の見本 (demo.js から使う) ----------
let before = { R: null, nights: [] };
export async function sample() {
  const mine = before = { R, nights };
  await runSample();
  if (R === mine.R || $('result').hidden) return null;     // やめた、または失敗した
  const r = R; R = mine.R;                                 // 自分の結果をサンプルで上書きしない
  if (R) keep(); else store('readwrite', s => s.delete('last')).catch(() => {});
  return r;
}
export function demo(r, list) { R = r; nights = [...list, night()]; tab = 'yes'; undo = null; render(); show('result'); }

// ---------- 操作 ----------
const take = f => f && analyze(f);
$('file').onchange = e => { take(e.target.files[0]); e.target.value = ''; };
$('drop').ondragover = e => { e.preventDefault(); $('drop').classList.add('over'); };
$('drop').ondragleave = () => $('drop').classList.remove('over');
$('drop').ondrop = e => { e.preventDefault(); $('drop').classList.remove('over'); take(e.dataTransfer.files[0]); };
async function runSample() {
  try { const r = await fetch(new URL('sample.mp3', import.meta.url)); if (!r.ok) throw new Error('サンプルを読み込めませんでした。'); await analyze(new File([await r.blob()], 'サンプル'), true); }
  catch (e) { $('error').textContent = e.message; $('error').hidden = false; }
}
$('sample').onclick = runSample;
$('cancel').onclick = () => { if (run) { run.stop = true; run.workers.forEach(w => w.end()); } show(R ? 'result' : 'home'); };
$('again').onclick = () => show('home');
$('erase').onclick = async () => {
  const { id, demo } = R;
  if (!demo) {
    try { await store('readwrite', s => { s.delete('night:' + id); return s.delete('last'); }); } catch { return $('status').textContent = '消せませんでした。もう一度押してください。'; }
    nights = nights.filter(n => n.id !== id); R = null;
  }
  undo = null; show('home'); $('note').textContent = demo ? '' : `結果を端末から消しました。推移からも除いています。${lessons.length ? '覚えたことは残しています。' : ''}`;
};
$('back').onclick = () => show('result');
$('more').onclick = () => { shown += 40; renderList(); };
$('name').onclick = () => { named = !named; render(); };
for (const k of ['head', 'tail']) $(k).onchange = () => { trim[k] = +$(k).value; try { localStorage.setItem('yoru-seki-trim', JSON.stringify(trim)); } catch {} stopPlay(); undo = null; render(); };
$('start').onchange = e => { R.start = e.target.value ? new Date(e.target.value).getTime() : null; R.startFrom = 'user'; changed(); };

const saved = await store('readonly', s => s.getAll(IDBKeyRange.bound('night:', 'night;'))).catch(() => []);
lessons = [...(await store('readonly', s => s.getAll(IDBKeyRange.bound('learn:', 'learn;'))).catch(() => [])).filter(l => !lessons.some(m => m.id === l.id)), ...lessons];
nights = [...saved.filter(n => !nights.some(m => m.id === n.id)), ...nights];
const last = await store('readonly', s => s.get('last')).catch(() => null);
if (last && !run && !R) { R = last; R.id ??= `${R.start}-${Math.round(R.duration)}`; render(); show('result'); }
else if (!run && !R) show('home');
