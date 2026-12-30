// 届いた音を聞く、開発者用の画面。鍵がないと一覧も音も取り出せない（確認は server/index.js）。
import { SR } from './lib/detect.js';
import { el, svg } from './lib/dom.js';
import { wav } from './lib/sound.js';
import { tidy } from './lib/phrase.js';

const $ = id => document.getElementById(id), API = new URL('api/clips', import.meta.url).href;
const KIND = { cough: '咳', sneeze: 'くしゃみ', maybe: '要確認の音', other: '咳ではない音' };
const PLAY = 'M6 3v18l15-9z', STOP = 'M5 5h14v14H5z';
tidy(document.querySelector('main'));
let key = '', clips = [], shown = 50, now = null;
const ready = new Map();                  // 取り出した音。2回目からはすぐ鳴らす

// 「inbox#鍵」で開いたときは鍵を覚え、アドレスからはすぐ消す
try { key = localStorage.getItem('yoru-seki-key') ?? ''; } catch {}
if (location.hash.length > 1) { key = location.hash.slice(1); history.replaceState(null, '', location.pathname); }

const get = path => fetch(API + path, { headers: { authorization: `Bearer ${key}` }, cache: 'no-store' });
async function load() {
  $('door').hidden = !!key; if (!key) return;
  $('status').textContent = '読み込んでいます…';
  try {
    const r = await get('');
    if (r.status === 401) { key = ''; try { localStorage.removeItem('yoru-seki-key'); } catch {} $('door').hidden = false; return $('status').textContent = '鍵が違います。'; }
    if (!r.ok) throw new Error(`status ${r.status}`);
    clips = await r.json(); try { localStorage.setItem('yoru-seki-key', key); } catch {}
    $('leave').hidden = false; draw();
  } catch (e) { console.warn(e); $('status').textContent = '読み込めませんでした。開き直してください。'; }
}
function draw() {
  const n = k => clips.filter(c => c.kind === k).length;
  $('status').textContent = clips.length ? `${clips.length}件　${Object.keys(KIND).filter(n).map(k => `${KIND[k]} ${n(k)}`).join('、')}` : 'まだ届いていません。';
  $('list').replaceChildren(...clips.slice(0, shown).map(card)); $('more').hidden = clips.length <= shown;
}
function card(c) {
  const li = el('li'), info = el('div'), judge = el('div', 'judge'), play = el('button', 'play'), del = el('button', 'plain', '消す');
  c.icon = svg('path', { d: PLAY }); play.append(svg('svg', { viewBox: '0 0 24 24' })); play.firstChild.append(c.icon);
  play.setAttribute('aria-label', '聞く'); play.onclick = () => now === c ? stop() : start(c);
  info.append(el('div', 'when', KIND[c.kind]), el('div', 'what', `${c.day.slice(5).replace('-', '/')}　点数 ${c.score.toFixed(2)}${c.checked ? '　本人が確認' : ''}`));
  del.onclick = async () => {
    if (!confirm('この音を消しますか？元には戻せません。')) return;
    stop(); const r = await fetch(`${API}/${c.id}`, { method: 'DELETE' }).catch(() => null);
    if (r?.ok || r?.status === 404) { clips = clips.filter(x => x !== c); draw(); } else $('status').textContent = '消せませんでした。もう一度押してください。';
  };
  judge.append(del); li.append(play, info, judge); return li;
}
// 届いた音は元の大きさのままなので、聞きやすい大きさにそろえてから鳴らす
async function sound(c) {
  if (ready.has(c.id)) return ready.get(c.id);
  const r = await get('/' + c.id); if (!r.ok) throw new Error(`status ${r.status}`);
  const x = (await new OfflineAudioContext(1, 1, SR).decodeAudioData(await r.arrayBuffer())).getChannelData(0);
  const top = x.reduce((a, v) => Math.max(a, Math.abs(v)), 1e-4), g = Math.min(40 * 32767, 24000 / top);
  const url = URL.createObjectURL(wav(Int16Array.from(x, v => v * g))); ready.set(c.id, url); return url;
}
function stop() { $('player').pause(); now?.icon.setAttribute('d', PLAY); now = null; }
async function start(c) {
  stop(); now = c; c.icon.setAttribute('d', STOP);
  try { const url = ready.get(c.id) ?? await sound(c); if (now !== c) return; $('player').src = url; await $('player').play(); }
  catch (e) { if (e.name === 'AbortError' || now !== c) return; stop(); $('status').textContent = e.name === 'NotAllowedError' ? '用意できました。もう一度押すと聞けます。' : '再生できませんでした。'; }
}
$('player').onended = stop;
$('door').onsubmit = e => { e.preventDefault(); key = $('key').value.trim(); $('key').value = ''; load(); };
$('more').onclick = () => { shown += 50; draw(); };
$('leave').onclick = () => { try { localStorage.removeItem('yoru-seki-key'); } catch {} location.reload(); };
load();
