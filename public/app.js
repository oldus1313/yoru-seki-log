import { openAudio } from './lib/media.js';
import { SR, PARAMS, decide, bouts } from './lib/detect.js';

const $ = id => document.getElementById(id);
const CORE = 60, EDGE = 1.6;              // 60秒ずつ解析し、つなぎ目は前後1.6秒重ねる
let run = null;                           // 解析中の作業。やめるボタンで stop が立つ
let R = null;                             // 表示中の結果
let tab = 'yes', shown = 40, undo = null;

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

async function analyze(file, name) {
  const job = run = { stop: false, workers: [] };
  show('busy'); $('error').hidden = true;
  $('busyName').textContent = name;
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
    R = { name, duration: src.duration, start: src.created, startFrom: src.created ? 'file' : null, bouts: list };
    tab = 'yes'; shown = 40; undo = null;
    keep(); render(); show('result');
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
function show(id) { stopPlay(); for (const s of ['home', 'busy', 'result']) $(s).hidden = s !== id; $('back').hidden = !R; $('note').textContent = ''; scrollTo(0, 0); if (id === 'result') draw(); }

// ---------- 数え方と書式 ----------
const state = b => b.mark ?? (b.sure ? 'yes' : 'maybe');
const size = b => b.mark === 'yes' ? b.coughs.length : b.coughs.filter(c => c.sure).length || b.coughs.length;
const pick = s => R.bouts.filter(b => state(b) === s);
const pad = n => String(n).padStart(2, '0');
const span = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h}時間${m}分` : m ? `${m}分${s % 60 ? s % 60 + '秒' : ''}` : `${s}秒`; };
const clock = (t, sec = true) => {
  if (R.start != null) { const d = new Date(R.start + t * 1000); return `${d.getHours()}:${pad(d.getMinutes())}${sec ? ':' + pad(d.getSeconds()) : ''}`; }
  const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = Math.floor(t % 60);
  if (R.duration < 3600) return `${m}:${pad(s)}`;        // 1時間未満の録音は、どこでも「分:秒」で表す
  return `${h}:${pad(m)}${sec ? ':' + pad(s) : ''}`;
};

// ---------- 結果の表示 ----------
function render() {
  const yes = pick('yes'), total = yes.reduce((a, b) => a + size(b), 0), sneezy = yes.reduce((a, b) => a + b.coughs.filter(c => c.sneezy).length, 0);
  $('src').textContent = `${R.name}　${span(R.duration)}の録音`;
  $('lead').textContent = total ? `咳・くしゃみは${total}回` : '咳・くしゃみは見つかりませんでした';
  const long = yes.reduce((m, b) => size(b) > size(m) ? b : m, yes[0]);
  const facts = total ? [
    R.duration < 1800 ? ['1分あたり', (total / (R.duration / 60)).toFixed(1), '回'] : ['1時間あたり', (total / (R.duration / 3600)).toFixed(1), '回'],
    ['出た場面', yes.length, '回'],
    ['いちばん続いた場面', size(long), `回（${clock(long.t, false)}）`],
    ['うち、くしゃみっぽい音', sneezy, '回'],
  ] : [];
  $('facts').replaceChildren(...facts.map(([k, v, u]) => { const d = el('div'), dd = el('dd', '', String(v)); dd.append(el('small', '', u)); d.append(el('dt', '', k), dd); return d; }));
  if (R.start != null) { const d = new Date(R.start); $('start').value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; } else $('start').value = '';
  $('startNote').textContent = R.startFrom === 'file' ? '録音ファイルに書かれていた日時です。違っていたら直してください。' : R.start == null ? '入れると、グラフと一覧が実際の時刻になります。今は録音開始からの経過時間です。' : '';
  draw(); renderList();
}

function el(tag, cls = '', text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
const svg = (tag, at, text) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in at) e.setAttribute(k, at[k]); if (text != null) e.textContent = text; return e; };

let hits = [];
function draw() {
  const box = $('chart'), W = box.clientWidth; if (!R || !W) return;
  const H = 250, L = 38, top = 26, base = 176, iw = W - L - 4;
  const step = [5, 10, 30, 60, 120, 300, 600, 900, 1800, 3600].find(s => R.duration / s <= Math.min(32, iw / 11)) ?? 3600;
  // 時刻が分かっているときは、棒の区切りを「2:00〜2:30」のようにきりのよい時刻に合わせる
  const zero = R.start != null ? ((new Date(R.start).getHours() * 60 + new Date(R.start).getMinutes()) * 60 + new Date(R.start).getSeconds()) % step : 0;
  const n = Math.ceil((R.duration + zero) / step), bins = Array.from({ length: n }, () => 0);
  for (const b of pick('yes')) for (const c of (b.mark === 'yes' ? b.coughs : b.coughs.filter(c => c.sure))) bins[Math.min(n - 1, Math.floor((c.t + zero) / step))]++;
  const max = Math.max(...bins), tick = [1, 2, 5, 10, 20, 50, 100, 200, 500].find(s => max / s <= 4) ?? 1000, yTop = Math.max(tick, Math.ceil(max / tick) * tick);
  const X = t => L + (t + zero) / (n * step) * iw, Y = v => base - v / yTop * (base - top);
  const unit = step >= 60 ? `${step / 60 >= 60 ? '1時間' : step / 60 + '分'}` : `${step}秒`;
  $('chartTitle').textContent = max ? `${unit}ごとの回数` : 'この録音の時間の流れ';
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${unit}ごとの咳・くしゃみの回数。最も多い区間は${max}回。` });
  if (max) for (let v = tick; v <= yTop; v += tick) s.append(svg('line', { class: 'grid', x1: L, x2: W, y1: Y(v), y2: Y(v) }), svg('text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end' }, v));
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
  info.append(el('div', 'when', clock(b.t)), el('div', 'what', `${n}回${only ? '　くしゃみっぽい' : some ? '　くしゃみっぽい音あり' : ''}`));
  const act = (text, to) => { const x = el('button', 'plain', text); x.onclick = () => { stopPlay(); undo = { b, was: b.mark, text: `${clock(b.t)}の音を${to === 'yes' ? '数えました' : '除きました'}。` }; b.mark = to; changed(); }; judge.append(x); };
  if (tab !== 'yes') act('数える', 'yes');
  if (tab !== 'no') act('違う', 'no');
  li.append(play, info, judge, cv);
  requestAnimationFrame(() => wave(cv, b));
  return li;
}
function changed() { keep(); render(); }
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
function wav(pcm) {
  const h = new DataView(new ArrayBuffer(44)), n = pcm.length * 2, put = (p, s) => [...s].forEach((c, i) => h.setUint8(p + i, c.charCodeAt(0)));
  put(0, 'RIFF'); h.setUint32(4, 36 + n, true); put(8, 'WAVEfmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
  h.setUint32(24, SR, true); h.setUint32(28, SR * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); put(36, 'data'); h.setUint32(40, n, true);
  return new Blob([h, pcm], { type: 'audio/wav' });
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
const keep = () => { const copy = { ...R, bouts: R.bouts.map(({ li, ...b }) => b) }; store('readwrite', s => s.put(copy, 'last')).catch(() => {}); };  // 保存できなくても表示は続ける

// ---------- 操作 ----------
const take = f => f && analyze(f, f.name);
$('file').onchange = e => { take(e.target.files[0]); e.target.value = ''; };
$('drop').ondragover = e => { e.preventDefault(); $('drop').classList.add('over'); };
$('drop').ondragleave = () => $('drop').classList.remove('over');
$('drop').ondrop = e => { e.preventDefault(); $('drop').classList.remove('over'); take(e.dataTransfer.files[0]); };
$('sample').onclick = async () => {
  try { const r = await fetch(new URL('sample.mp3', import.meta.url)); if (!r.ok) throw new Error('サンプルを読み込めませんでした。'); await analyze(new File([await r.blob()], 'サンプル'), 'サンプル'); }
  catch (e) { $('error').textContent = e.message; $('error').hidden = false; }
};
$('cancel').onclick = () => { if (run) { run.stop = true; run.workers.forEach(w => w.end()); } show(R ? 'result' : 'home'); };
$('again').onclick = () => show('home');
$('erase').onclick = async () => {
  try { await store('readwrite', s => s.delete('last')); } catch { return $('status').textContent = '消せませんでした。もう一度押してください。'; }
  R = null; undo = null; show('home'); $('note').textContent = '結果を端末から消しました。';
};
$('back').onclick = () => show('result');
$('more').onclick = () => { shown += 40; renderList(); };
$('start').onchange = e => { R.start = e.target.value ? new Date(e.target.value).getTime() : null; R.startFrom = 'user'; changed(); };

const last = await store('readonly', s => s.get('last')).catch(() => null);
if (last && !run && !R) { R = last; render(); show('result'); }
