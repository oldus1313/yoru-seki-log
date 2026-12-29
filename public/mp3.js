// 16ビットの音声を受け取り、mp3にして返す。画面が固まらないようにワーカーで動かす。
import { Mp3Encoder } from './vendor/lamejs.js';

onmessage = ({ data: { pcm, rate } }) => {
  const enc = new Mp3Encoder(1, rate, 64), out = [], N = 1152 * 50;
  for (let i = 0; i < pcm.length; i += N) out.push(enc.encodeBuffer(pcm.subarray(i, i + N)));
  out.push(enc.flush());
  postMessage(new Blob(out, { type: 'audio/mpeg' }));
};
