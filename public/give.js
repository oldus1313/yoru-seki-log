// 「この音を提供」で選ばれた音を1つ送る・取り消す。録音全体やファイル名、録音の日時は受け取らない作りにしてある。
const API = new URL('api/clips', import.meta.url).href;
const oops = (say, why) => Object.assign(new Error(why), { say });

async function call(url, init) {
  try { return await fetch(url, init); } catch (e) { throw oops('送れませんでした。電波のよいところで、もう一度押してください。', e.message); }
}
export async function offer(audio, about) {
  const r = await call(`${API}?${new URLSearchParams(about)}`, { method: 'POST', headers: { 'content-type': 'audio/mpeg' }, body: audio });
  if (r.status === 429) throw oops('いまは受け取れる数がいっぱいです。お気持ちだけいただきます。', 'full');
  if (!r.ok) throw oops('送れませんでした。もう一度押してください。', `status ${r.status}`);
  return (await r.json()).id;
}
export async function takeBack(id) {
  const r = await call(`${API}/${id}`, { method: 'DELETE' });
  if (!r.ok && r.status !== 404) throw oops('取り消せませんでした。もう一度押してください。', `status ${r.status}`);   // 404は、もう消えている
}
