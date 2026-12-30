// 音のデータを、ブラウザで再生できるwavにする
import { SR } from './detect.js';

export function wav(pcm) {
  const h = new DataView(new ArrayBuffer(44)), n = pcm.length * 2, put = (p, s) => [...s].forEach((c, i) => h.setUint8(p + i, c.charCodeAt(0)));
  put(0, 'RIFF'); h.setUint32(4, 36 + n, true); put(8, 'WAVEfmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
  h.setUint32(24, SR, true); h.setUint32(28, SR * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); put(36, 'data'); h.setUint32(40, n, true);
  return new Blob([h, pcm], { type: 'audio/wav' });
}
