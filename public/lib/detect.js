// 咳検出の信号処理部分。DOMにもモデルにも依存しない純粋な関数だけを置く。
export const SR = 16000;
export const WIN = 15600;            // YAMNetの入力長 (0.975秒)
const HOP = 160, NFFT = 512;         // 10msごとに分析

// 判定の基準値。値の根拠は README の「精度の測り方」を参照。
export const PARAMS = {
  riseDb: 7,          // 立ち上がりの急さ
  aboveFloorDb: 8,    // その時点の背景音との差
  countScore: 0.25,   // これ以上は咳・くしゃみとして数える
  reviewScore: 0.15,  // これ以上は「要確認」。確実な咳の前後2秒以内なら数える
  minGap: 0.24,       // 咳どうしの最短間隔 (秒)
  echoGap: 0.5,       // 直前の咳の「声の部分」を2回目と数えないための範囲 (秒)
  echoDb: 9,          // 直前の咳より高音域がこれ以上弱ければ同じ咳とみなす
  quietDb: 26,        // 同じ窓の中でいちばん大きい音よりこれ以上弱い音は数えない
  boutGap: 2,         // 2秒以内に続く咳は「ひとまとまり」
  sneezeRatio: 2,     // くしゃみのスコアが咳の何倍なら「くしゃみっぽい」と印を付けるか
  sneezeGap: 0.8,     // くしゃみ1回の「ハッ…クション」を2回と数えないための間隔 (秒)
};

const cosT = new Float64Array(NFFT / 2), sinT = new Float64Array(NFFT / 2);
for (let i = 0; i < NFFT / 2; i++) { cosT[i] = Math.cos(2 * Math.PI * i / NFFT); sinT[i] = Math.sin(2 * Math.PI * i / NFFT); }
const rev = new Uint16Array(NFFT);
for (let i = 0; i < NFFT; i++) { let r = 0; for (let b = 0; b < 9; b++) r |= ((i >> b) & 1) << (8 - b); rev[i] = r; }
const hann = Float64Array.from({ length: NFFT }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / NFFT));

function fft(re, im) {
  for (let size = 2; size <= NFFT; size *= 2) {
    const half = size / 2, step = NFFT / size;
    for (let i = 0; i < NFFT; i += size) for (let j = 0, k = 0; j < half; j++, k += step) {
      const a = i + j, b = a + half;
      const tr = re[b] * cosT[k] + im[b] * sinT[k], ti = im[b] * cosT[k] - re[b] * sinT[k];
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    }
  }
}

// 判定の前に、ずっと鳴っている背景音（エアコン、換気扇、録音のノイズ）を弱める。
// 周波数ごとに背景音の量を見積もり、その分だけ引く。floor は消しすぎて音が不自然になるのを防ぐ下限。
export function enhance(x, { noise = 3, floor = 0.15 } = {}) {
  const H = 128, n = Math.ceil((x.length + NFFT) / H), K = NFFT / 2 + 1;
  const P = new Float32Array(n * K), re = new Float64Array(NFFT), im = new Float64Array(NFFT);
  const load = (f, a, b) => { const s0 = f * H - NFFT / 2, s1 = s0 + H; for (let i = 0; i < NFFT; i++) { const r = rev[i]; a[r] = (x[s0 + i] || 0) * hann[i]; b[r] = (x[s1 + i] || 0) * hann[i]; } };
  for (let f = 0; f < n; f += 2) {
    load(f, re, im); fft(re, im);
    for (let k = 0; k < K; k++) {
      const m = (NFFT - k) % NFFT, ar = re[k] + re[m], ai = im[k] - im[m], br = im[k] + im[m], bi = re[m] - re[k];
      P[f * K + k] = (ar * ar + ai * ai) / 4;
      if (f + 1 < n) P[(f + 1) * K + k] = (br * br + bi * bi) / 4;
    }
  }
  // 背景音: 周波数ごとに、10秒区切りの下位25%の値
  const B = Math.max(1, Math.round(n * H / SR / 10)), N = new Float32Array(B * K), size = n / B, tmp = [];
  for (let b = 0; b < B; b++) {
    const a = Math.floor(b * size), e = Math.floor((b + 1) * size), st = Math.max(1, Math.floor((e - a) / 150));
    for (let k = 0; k < K; k++) { tmp.length = 0; for (let f = a; f < e; f += st) tmp.push(P[f * K + k]); tmp.sort((p, q) => p - q); N[b * K + k] = tmp[tmp.length >> 2] * 2.4; }
  }
  const out = new Float32Array(x.length), g0 = new Float32Array(K), g1 = new Float32Array(K), y = new Float64Array(NFFT), z = new Float64Array(NFFT);
  const gain = (f, g) => {
    const b = Math.min(B - 1, Math.floor(f / size));
    for (let k = 0; k < K; k++) {
      const v = 1 - noise * N[b * K + k] / (P[f * K + k] + 1e-20);
      g[k] = v > floor * floor ? Math.sqrt(v) : floor;
    }
  };
  for (let f = 0; f < n; f += 2) {
    load(f, re, im); fft(re, im); gain(f, g0); if (f + 1 < n) gain(f + 1, g1); else g1.fill(0);
    // 実数信号2本を分けて、それぞれのゲインを掛け、まとめて逆変換する
    for (let k = 0; k < K; k++) {
      const m = (NFFT - k) % NFFT;
      const ar = (re[k] + re[m]) / 2 * g0[k], ai = (im[k] - im[m]) / 2 * g0[k], br = (im[k] + im[m]) / 2 * g1[k], bi = (re[m] - re[k]) / 2 * g1[k];
      const a = rev[k], c = rev[m];
      y[a] = ar - bi; z[a] = -(ai + br); y[c] = ar + bi; z[c] = -(br - ai);   // 共役を取って順変換＝逆変換
    }
    fft(y, z);
    const s0 = f * H - NFFT / 2, s1 = s0 + H;
    for (let i = 0; i < NFFT; i++) {
      const w = hann[i] / (NFFT * 1.5);                                        // Hann²を1/4ずらしで足すと1.5
      if (s0 + i >= 0 && s0 + i < out.length) out[s0 + i] += y[i] * w;
      if (s1 + i >= 0 && s1 + i < out.length) out[s1 + i] -= z[i] * w;
    }
  }
  return out;
}

// 10msごとの音量 (dB)。hi: 2〜7.5kHz（咳の破裂音が出る帯域） / all: 0.2〜7.5kHz
// 2フレームを実部と虚部に入れて、FFT 1回で処理する。
export function envelope(x) {
  const n = Math.max(0, Math.floor(x.length / HOP));
  const hi = new Float32Array(n), all = new Float32Array(n);
  const re = new Float64Array(NFFT), im = new Float64Array(NFFT);
  const kLo = Math.round(200 * NFFT / SR), kHi = Math.round(2000 * NFFT / SR), kEnd = Math.round(7500 * NFFT / SR);
  for (let f = 0; f < n; f += 2) {
    const s0 = f * HOP + HOP / 2 - NFFT / 2, s1 = s0 + HOP;
    for (let i = 0; i < NFFT; i++) { const r = rev[i]; re[r] = (x[s0 + i] || 0) * hann[i]; im[r] = (x[s1 + i] || 0) * hann[i]; }
    fft(re, im);
    let h0 = 0, h1 = 0, a0 = 0, a1 = 0;
    for (let k = kLo; k <= kEnd; k++) {
      const m = NFFT - k;
      const ar = re[k] + re[m], ai = im[k] - im[m], br = im[k] + im[m], bi = re[m] - re[k];
      const p0 = ar * ar + ai * ai, p1 = br * br + bi * bi;
      a0 += p0; a1 += p1;
      if (k >= kHi) { h0 += p0; h1 += p1; }
    }
    const c = 1 / (4 * NFFT * NFFT);
    hi[f] = 10 * Math.log10(h0 * c + 1e-12); all[f] = 10 * Math.log10(a0 * c + 1e-12);
    if (f + 1 < n) { hi[f + 1] = 10 * Math.log10(h1 * c + 1e-12); all[f + 1] = 10 * Math.log10(a1 * c + 1e-12); }
  }
  return { hi, all };
}

// 背景音の大きさ。10秒ごとの下位20%の値を、線形補間でつなぐ。
export function noiseFloor(db) {
  const n = db.length, B = 1000, out = new Float32Array(n);
  if (!n) return out;
  const nb = Math.max(1, Math.round(n / B)), size = n / nb, v = [];
  for (let b = 0; b < nb; b++) {
    const s = Float32Array.from(db.subarray(Math.floor(b * size), Math.floor((b + 1) * size))).sort();
    v.push(s[Math.floor(s.length * 0.2)]);
  }
  for (let i = 0; i < n; i++) {
    const p = Math.min(nb - 1, Math.max(0, i / size - 0.5)), k = Math.floor(p);
    out[i] = v[k] + (v[Math.min(nb - 1, k + 1)] - v[k]) * (p - k);
  }
  return out;
}

// 急に大きくなった瞬間をすべて拾う。ここでは咳かどうかは決めない。
export function findOnsets(x, P = PARAMS) {
  const { hi, all } = envelope(x), fl = noiseFloor(hi), n = hi.length;
  // デジタル無音のクリップでも背景音の基準が極端に低くならないようにする
  const floor = i => Math.max(fl[i], -90);
  const at = i => i < 0 ? floor(0) : hi[Math.min(n - 1, i)];
  const rise = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const after = (at(i) + at(i + 1) + at(i + 2)) / 3;
    const before = (at(i - 2) + at(i - 3) + at(i - 4) + at(i - 5)) / 4;
    rise[i] = after - Math.max(before, floor(i));
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    if (rise[i] < P.riseDb) continue;
    let top = true;
    for (let j = Math.max(0, i - 5); j <= Math.min(n - 1, i + 5); j++) if (rise[j] > rise[i] || (rise[j] === rise[i] && j < i)) { top = false; break; }
    if (!top) continue;
    let pk = -200, pa = -200;
    for (let j = i; j < Math.min(n, i + 10); j++) { pk = Math.max(pk, hi[j]); pa = Math.max(pa, all[j]); }
    if (pk - floor(i) < P.aboveFloorDb) continue;
    // 終わり: 音量が背景近く、またはピークから25dB下まで落ちて0.1秒続いたところ
    const end = Math.max(floor(i) + 5, pk - 25);
    let e = i + 5, low = 0;
    while (e < n && e < i + 120 && low < 10) { low = hi[e] < end ? low + 1 : 0; e++; }
    out.push({ t: i * HOP / SR, end: (e - low) * HOP / SR, hi: pk, all: pa, rise: rise[i], snr: pk - floor(i) });
  }
  return out;
}

// 立ち上がりごとに、AIに聞かせる区間の開始サンプルを決める。
// 同じ音を位置をずらして3回聞かせ、平均で判定する（1回だけの偶然の高得点を避けるため）。
export const windowStarts = t => [0.02, 0.2, 0.5].map(d => Math.round((t - d) * SR));

// 区間を切り出し、小さな音でも同じ大きさで聞かせるために音量をそろえる。
export function cutWindow(x, start, out, off) {
  let m = 0;
  for (let i = 0; i < WIN; i++) { const v = x[start + i] || 0; out[off + i] = v; m = Math.max(m, Math.abs(v)); }
  const g = m > 1e-5 ? Math.min(300, 0.5 / m) : 1;
  for (let i = 0; i < WIN; i++) out[off + i] *= g;
}

// スコア付きの立ち上がりから、咳・くしゃみ1回ずつの一覧を作る。
// 咳とくしゃみは確実には区別できないので、どちらでも1回と数え、くしゃみ寄りの音にだけ sneezy を付ける。
// sure: true は回数に入れる音、false は「要確認」。
export function decide(onsets, P = PARAMS) {
  const all = onsets.map(o => ({ ...o, score: Math.max(o.cough, o.sneeze) })).sort((a, b) => a.t - b.t);
  const seeds = all.filter(o => o.score >= P.countScore).map(o => o.t);
  const out = [];
  let k = 0;
  for (let i = 0; i < all.length; i++) {
    const o = all[i];
    while (k < seeds.length && seeds[k] < o.t - P.boutGap) k++;
    const near = k < seeds.length && seeds[k] <= o.t + P.boutGap;
    if (o.score < P.reviewScore) continue;
    let loud = o.hi;
    for (let j = i - 1; j >= 0 && all[j].t > o.t - 0.9; j--) loud = Math.max(loud, all[j].hi);
    for (let j = i + 1; j < all.length && all[j].t < o.t + 0.9; j++) loud = Math.max(loud, all[j].hi);
    if (o.hi < loud - P.quietDb) continue;
    const p = out[out.length - 1], gap = p ? o.t - p.t : Infinity;
    const sneezes = p && Math.max(p.sneeze, o.sneeze) > Math.max(p.cough, o.cough);
    if (gap < P.minGap || (gap < P.echoGap && o.hi < p.hi - P.echoDb) || (sneezes && gap < P.sneezeGap)) {
      for (const f of ['end', 'cough', 'sneeze', 'score', 'hi']) p[f] = Math.max(p[f], o[f]);
      p.sure ||= near;
    } else out.push({ ...o, sure: near });
  }
  for (const o of out) o.sneezy = o.sneeze >= P.sneezeRatio * o.cough;
  return out;
}

// 続けて出た咳をひとまとまりにする。
export function bouts(coughs, P = PARAMS) {
  const out = [];
  for (const c of coughs) {
    const b = out[out.length - 1];
    if (b && c.t - b.end < P.boutGap) { b.coughs.push(c); b.end = Math.max(b.end, c.end); }
    else out.push({ t: c.t, end: c.end, coughs: [c] });
  }
  for (const b of out) { b.score = Math.max(...b.coughs.map(c => c.score)); b.sure = b.coughs.some(c => c.sure); }
  return out;
}
