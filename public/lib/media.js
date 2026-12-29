// 長時間の録音を、全体を展開せずに好きな区間だけ読み出す。
// m4a / mp4 / mov / qta はサンプル表を読んで、必要な部分だけの小さなファイルを組み直してからデコードする。
import { SR } from './detect.js';

const str = (d, p) => String.fromCharCode(d.getUint8(p), d.getUint8(p + 1), d.getUint8(p + 2), d.getUint8(p + 3));
const view = async (file, a, b) => new DataView(await file.slice(a, b).arrayBuffer());

function* boxes(d, p, end) {
  while (p + 8 <= end) {
    let size = d.getUint32(p), head = 8;
    if (size === 1) { size = Number(d.getBigUint64(p + 8)); head = 16; }
    if (size === 0) size = end - p;
    if (size < head || p + size > end) return;
    yield { type: str(d, p + 4), at: p, body: p + head, end: p + size };
    p += size;
  }
}
const kids = (d, b) => Object.fromEntries([...boxes(d, b.body, b.end)].map(k => [k.type, k]));

async function openMp4(file) {
  let ftyp, moov, d; const moofs = [];
  for (let p = 0; p + 8 <= file.size;) {
    const h = await view(file, p, p + 16);
    let size = h.getUint32(0);
    const type = str(h, 4);
    if (size === 1) size = Number(h.getBigUint64(8));
    if (size === 0) size = file.size - p;
    if (size < 8) break;
    if (type === 'ftyp') ftyp = new Uint8Array(await file.slice(p, p + size).arrayBuffer());
    if (type === 'moov') { moov = true; d = await view(file, p, p + size); }
    if (type === 'moof') moofs.push({ at: p, size });
    p += size;
  }
  if (!moov) throw new Error('録音の目次情報が見つかりません。録音が途中で壊れている可能性があります。');
  const root = kids(d, [...boxes(d, 0, d.byteLength)][0]);

  let created = null;
  if (root.mvhd) {
    const v1 = d.getUint8(root.mvhd.body) === 1;
    const s = v1 ? Number(d.getBigUint64(root.mvhd.body + 4)) : d.getUint32(root.mvhd.body + 4);
    const ms = (s - 2082844800) * 1000;           // 1904年起点 → 1970年起点
    if (ms > Date.UTC(2007, 0) && ms < Date.now() + 864e5) created = ms;
  }

  const tracks = [];
  for (const t of boxes(d, [...boxes(d, 0, d.byteLength)][0].body, d.byteLength)) {
    if (t.type !== 'trak') continue;
    const mdia = kids(d, kids(d, t).mdia);
    if (str(d, mdia.hdlr.body + 8) !== 'soun') continue;
    const v1 = d.getUint8(mdia.mdhd.body) === 1, stbl = kids(d, kids(d, mdia.minf).stbl);
    const tk = kids(d, t).tkhd;
    tracks.push({
      stbl, id: d.getUint32(tk.body + (d.getUint8(tk.body) === 1 ? 20 : 12)),
      scale: d.getUint32(mdia.mdhd.body + (v1 ? 20 : 12)),
      codec: str(d, stbl.stsd.body + 12),
      stsd: new Uint8Array(d.buffer.slice(stbl.stsd.at, stbl.stsd.end)),
    });
  }
  if (!tracks.length) throw new Error('音声が入っていないファイルです。');
  // 空間オーディオの録音には、普通のAACも一緒に入っている。読める方を選ぶ。
  const rank = c => ({ 'mp4a': 0, 'alac': 1 })[c] ?? 2;
  const tr = tracks.sort((a, b) => rank(a.codec) - rank(b.codec))[0], S = tr.stbl;

  let n = d.getUint32(S.stsz.body + 8), offset, size, dur;
  if (n) {
    const fixed = d.getUint32(S.stsz.body + 4);
    offset = new Float64Array(n); size = new Uint32Array(n); dur = new Uint32Array(n);
    for (let i = 0; i < n; i++) size[i] = fixed || d.getUint32(S.stsz.body + 12 + i * 4);
    for (let e = 0, i = 0, p = S.stts.body + 8; e < d.getUint32(S.stts.body + 4); e++, p += 8)
      for (let c = d.getUint32(p); c-- && i < n;) dur[i++] = d.getUint32(p + 4);
    const co = S.stco || S.co64, big = !S.stco, nc = d.getUint32(co.body + 4), ns = d.getUint32(S.stsc.body + 4);
    for (let c = 0, i = 0, e = 0; c < nc; c++) {
      while (e + 1 < ns && d.getUint32(S.stsc.body + 8 + (e + 1) * 12) <= c + 1) e++;
      let o = big ? Number(d.getBigUint64(co.body + 8 + c * 8)) : d.getUint32(co.body + 8 + c * 4);
      for (let k = d.getUint32(S.stsc.body + 12 + e * 12); k-- && i < n; i++) { offset[i] = o; o += size[i]; }
    }
  } else {
    // 断片化されたファイル (moof) の場合
    const O = [], Z = [], D = [];
    const mvex = root.mvex ? [...boxes(d, root.mvex.body, root.mvex.end)].filter(b => b.type === 'trex') : [];
    const trex = mvex.find(b => d.getUint32(b.body + 4) === tr.id);
    for (const m of moofs) {
      const f = await view(file, m.at, m.at + m.size);
      for (const t of boxes(f, 8, m.size)) {
        if (t.type !== 'traf') continue;
        const list = [...boxes(f, t.body, t.end)], h = list.find(b => b.type === 'tfhd');
        if (f.getUint32(h.body + 4) !== tr.id) continue;
        const fl = f.getUint32(h.body) & 0xffffff;
        let p = h.body + 8, base = m.at, dd = trex ? d.getUint32(trex.body + 12) : 1024, dz = trex ? d.getUint32(trex.body + 16) : 0;
        if (fl & 1) { base = Number(f.getBigUint64(p)); p += 8; }
        if (fl & 2) p += 4;
        if (fl & 8) { dd = f.getUint32(p); p += 4; }
        if (fl & 16) { dz = f.getUint32(p); p += 4; }
        let o = base;
        for (const r of list.filter(b => b.type === 'trun')) {
          const rf = f.getUint32(r.body) & 0xffffff, c = f.getUint32(r.body + 4);
          let q = r.body + 8;
          if (rf & 1) { o = base + f.getInt32(q); q += 4; }
          if (rf & 4) q += 4;
          for (let i = 0; i < c; i++) {
            let du = dd, z = dz;
            if (rf & 0x100) { du = f.getUint32(q); q += 4; }
            if (rf & 0x200) { z = f.getUint32(q); q += 4; }
            if (rf & 0x400) q += 4;
            if (rf & 0x800) q += 4;
            O.push(o); Z.push(z); D.push(du); o += z;
          }
        }
      }
    }
    n = O.length; offset = Float64Array.from(O); size = Uint32Array.from(Z); dur = Uint32Array.from(D);
  }
  if (!n) throw new Error('音声データが空です。');
  const time = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) time[i + 1] = time[i] + dur[i] / tr.scale;

  const find = t => { let a = 0, b = n; while (a < b) { const m = (a + b) >> 1; if (time[m + 1] <= t) a = m + 1; else b = m; } return a; };
  return {
    duration: time[n], created, codec: tr.codec,
    async part(t0, t1) {
      const i0 = Math.max(0, find(t0) - 3), i1 = Math.min(n, find(t1) + 2);  // 前後に少し余分に読む
      let lo = Infinity, hi = 0, total = 0;
      for (let i = i0; i < i1; i++) { lo = Math.min(lo, offset[i]); hi = Math.max(hi, offset[i] + size[i]); total += size[i]; }
      if (hi > file.size) throw new Error('録音ファイルが途中で切れています。もう一度書き出してください。');
      const src = new Uint8Array(await file.slice(lo, hi).arrayBuffer()), data = new Uint8Array(total);
      for (let i = i0, p = 0; i < i1; i++) { data.set(src.subarray(offset[i] - lo, offset[i] - lo + size[i]), p); p += size[i]; }
      const sz = size.subarray(i0, i1), tries = [() => miniMp4(ftyp, tr, sz, dur.subarray(i0, i1), data)];
      if (tr.codec === 'mp4a') tries.push(() => adts(tr.stsd, sz, data));
      return { tries, start: time[i0], length: time[i1] - time[i0] };
    },
  };
}

function miniMp4(ftyp, tr, size, dur, data) {
  const u32 = (...a) => { const b = new Uint8Array(a.length * 4), v = new DataView(b.buffer); a.forEach((x, i) => v.setUint32(i * 4, x)); return b; };
  const cat = parts => { const o = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let p = 0; for (const q of parts) { o.set(q, p); p += q.length; } return o; };
  const box = (type, ...parts) => { const b = cat(parts); return cat([u32(b.length + 8), new TextEncoder().encode(type), b]); };
  const total = dur.reduce((a, b) => a + b, 0), id = [65536, 0, 0, 0, 65536, 0, 0, 0, 0x40000000];
  const runs = [];
  for (const x of dur) { if (runs.length && runs[runs.length - 1] === x) runs[runs.length - 2]++; else runs.push(1, x); }
  const head = ftyp ?? box('ftyp', new TextEncoder().encode('M4A '), u32(0), new TextEncoder().encode('M4A mp42isom'));
  const moov = at => box('moov',
    box('mvhd', u32(0, 0, 0, tr.scale, total, 0x10000, 0x01000000, 0, 0, ...id, 0, 0, 0, 0, 0, 0, 2)),
    box('trak',
      box('tkhd', u32(7, 0, 0, 1, 0, total, 0, 0, 0, 0x01000000, ...id, 0, 0)),
      box('mdia',
        box('mdhd', u32(0, 0, 0, tr.scale, total, 0x55c40000)),
        box('hdlr', u32(0, 0), new TextEncoder().encode('soun'), u32(0, 0, 0), new Uint8Array(1)),
        box('minf', box('smhd', u32(0, 0)), box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))),
          box('stbl', tr.stsd, box('stts', u32(0, runs.length / 2, ...runs)), box('stsc', u32(0, 1, 1, size.length, 1)),
            box('stsz', u32(0, 0, size.length), u32(...size)), box('stco', u32(0, 1, at)))))));
  return cat([head, moov(head.length + moov(0).length + 8), box('mdat', data)]).buffer;
}

// AACのパケットに短いヘッダーを付けるだけの形式。miniMp4 を読めない端末のための予備。
function adts(stsd, size, data) {
  // esds の中の DecoderSpecificInfo (タグ0x05) から、AACの種類・周波数・チャンネル数を取り出す
  let p = stsd.findIndex((_, i) => i > 3 && stsd[i - 4] === 0x65 && stsd[i - 3] === 0x73 && stsd[i - 2] === 0x64 && stsd[i - 1] === 0x73) + 4;
  const tag = want => { while (stsd[p] !== want) { if (p >= stsd.length) throw new Error('AACの設定を読み取れません'); p++; } p++; while (stsd[p] & 0x80) p++; p++; };
  tag(3); p += 3; tag(4); p += 13; tag(5);
  const kind = stsd[p] >> 3, freq = (stsd[p] & 7) << 1 | stsd[p + 1] >> 7, ch = stsd[p + 1] >> 3 & 15;
  const out = new Uint8Array(data.length + size.length * 7);
  let a = 0, b = 0;
  for (const n of size) {
    const len = n + 7;
    out.set([0xff, 0xf1, (Math.min(kind, 4) - 1) << 6 | freq << 2 | ch >> 2, (ch & 3) << 6 | len >> 11, len >> 3 & 255, (len & 7) << 5 | 31, 0xfc], b);
    out.set(data.subarray(a, a + n), b + 7); a += n; b += len;
  }
  return out.buffer;
}

async function openWav(file) {
  const d = await view(file, 0, Math.min(file.size, 1 << 16));
  let p = 12, fmt;
  while (p + 8 <= d.byteLength) {
    const id = str(d, p), n = d.getUint32(p + 4, true);
    if (id === 'fmt ') fmt = new Uint8Array(d.buffer.slice(p + 8, p + 8 + n));
    if (id === 'data' && fmt) {
      const f = new DataView(fmt.buffer), rate = f.getUint32(4, true), al = f.getUint16(12, true), from = p + 8;
      const bytes = Math.min(n || Infinity, file.size - from);
      return {
        duration: bytes / al / rate, created: null, codec: 'wav',
        async part(t0, t1) {
          const a = Math.max(0, Math.floor(t0 * rate)) * al, b = Math.min(bytes, Math.ceil(t1 * rate) * al);
          const body = new Uint8Array(await file.slice(from + a, from + b).arrayBuffer());
          const o = new Uint8Array(28 + fmt.length + body.length), v = new DataView(o.buffer), put = (q, s) => o.set(new TextEncoder().encode(s), q);
          put(0, 'RIFF'); v.setUint32(4, o.length - 8, true); put(8, 'WAVEfmt '); v.setUint32(16, fmt.length, true); o.set(fmt, 20);
          put(20 + fmt.length, 'data'); v.setUint32(24 + fmt.length, body.length, true); o.set(body, 28 + fmt.length);
          return { tries: [() => o.buffer], start: a / al / rate, length: body.length / al / rate };
        },
      };
    }
    p += 8 + n + (n & 1);
  }
  throw new Error('WAVファイルの中身を読み取れませんでした。');
}

async function decodeAny(tries) {
  let err;
  for (const make of tries) try { return await decode(make()); } catch (e) { err = e; }
  throw new Error(`この録音の音声を読み取れませんでした（${err?.message || err}）`);
}
const decode = async bytes => {
  const b = await new OfflineAudioContext(1, 1, SR).decodeAudioData(bytes);   // 16kHzへの変換もここで行われる
  const x = b.getChannelData(0);
  if (b.numberOfChannels === 1) return x;
  const y = new Float32Array(x.length);
  for (let c = 0; c < b.numberOfChannels; c++) { const z = b.getChannelData(c); for (let i = 0; i < y.length; i++) y[i] += z[i] / b.numberOfChannels; }
  return y;
};

export async function openAudio(file) {
  const h = await view(file, 0, 12);
  if (h.byteLength < 12) throw new Error('ファイルが空です。');
  let src;
  if (str(h, 0) === 'RIFF') src = await openWav(file);
  else if (['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(str(h, 4))) src = await openMp4(file);
  else {
    if (file.size > 60e6) throw new Error('この形式の長い録音には対応していません。ボイスメモから書き出した m4a を選んでください。');
    const pcm = await decode(await file.arrayBuffer());
    return { duration: pcm.length / SR, created: null, codec: 'other', read: async (a, b) => pcm.slice(Math.max(0, a * SR | 0), b * SR | 0) };
  }
  return {
    ...src,
    // t0〜t1秒を16kHzモノラルで返す。範囲外は切り詰める。
    async read(t0, t1) {
      t0 = Math.max(0, t0); t1 = Math.min(src.duration, t1);
      const { tries, start, length } = await src.part(t0, t1), x = await decodeAny(tries);
      // デコーダーによっては先頭を少し捨てるので、終わりをそろえて位置を合わせる
      const head = Math.min(0, x.length - Math.round(length * SR)), from = Math.round((t0 - start) * SR) + head;
      const out = new Float32Array(Math.round((t1 - t0) * SR));
      out.set(x.subarray(Math.max(0, from), Math.max(0, from) + out.length - Math.max(0, -from)), Math.max(0, -from));
      return out;
    },
  };
}
