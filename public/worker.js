// 音声の一部分を受け取り、咳の候補にAIのスコアを付けて返す。
import { FilesetResolver, AudioClassifier } from './vendor/audio_bundle.mjs';
import { SR, WIN, PARAMS, enhance, findOnsets, windowStarts, cutWindow } from './lib/detect.js';
import { feature } from './lib/learn.js';

const url = p => new URL(p, import.meta.url).href;
let model, labels;   // labels: { cough: 番号, sneeze: 番号, ... }
async function load() {
  const [files, pack] = await Promise.all([
    FilesetResolver.forAudioTasks(url('vendor'), true),
    fetch(url('vendor/yamnet.json')).then(r => { if (!r.ok) throw new Error(`モデルを読み込めません (${r.status})`); return r.json(); }),
  ]);
  labels = pack.labels;
  const modelAssetBuffer = Uint8Array.from(atob(pack.tflite), c => c.charCodeAt(0));
  return AudioClassifier.createFromOptions(files, { baseOptions: { modelAssetBuffer }, maxResults: -1 });
}

function classify(m, x, starts) {
  const scores = [], N = 32, names = Object.entries(labels);
  for (let a = 0; a < starts.length; a += N) {
    const part = starts.slice(a, a + N), buf = new Float32Array(part.length * WIN);
    part.forEach((s, i) => cutWindow(x, s, buf, i * WIN));
    const r = m.classify(buf, SR);
    part.forEach((_, i) => {
      const all = new Map(r[i].classifications[0].categories.map(c => [c.index, c.score]));
      scores.push({ ...Object.fromEntries(names.map(([k, n]) => [k, all.get(n) ?? 0])), all });
    });
  }
  return scores;
}

onmessage = async ({ data }) => {
  try {
    model ??= load();
    const m = await model;
    if (data.type === 'init') return postMessage({ type: 'ready', id: data.id });
    const { id, pcm, base, from, to } = data;
    const on = findOnsets(pcm).filter(o => base + o.t >= from && base + o.t < to);
    const starts = [...new Set(on.flatMap(o => windowStarts(o.t)))];
    const sc = classify(m, starts.length ? enhance(pcm) : pcm, starts), by = new Map(starts.map((s, i) => [s, sc[i]]));
    for (const o of on) {
      const w = windowStarts(o.t).map(s => by.get(s));
      for (const k of Object.keys(labels)) o[k] = w.reduce((a, q) => a + q[k], 0) / w.length;
      if (Math.max(o.cough, o.sneeze) >= PARAMS.reviewScore) o.f = feature(Array.from({ length: 521 }, (_, n) => w.reduce((a, q) => a + (q.all.get(n) ?? 0), 0) / w.length));   // 覚えるときに使う
      o.t += base; o.end += base;
    }
    postMessage({ type: 'result', id, onsets: on, windows: starts.length });
  } catch (e) { postMessage({ type: 'error', id: data.id, message: String(e?.message || e) }); }
};
