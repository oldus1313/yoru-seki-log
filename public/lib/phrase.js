// 日本語の文を、言葉の途中ではなく切れ目で改行させる。
// Safariには文節で改行する機能がまだないので、切れ目に <wbr> を入れ、それ以外では折り返さないようにする（style.css の .ph）。
const HEAD = '[一-龠々ァ-ヴA-Za-z0-9「（“]', TAIL = '[ぁ-ん」）”]';
const KEEP = '(?<!この|その|ひと|もう)(?![^「」]{0,8}」)';   // 「この音」「ひと晩」や、短いかぎかっこの中では切らない
const CUT = new RegExp([
  `${KEEP}(?<=${TAIL})(?<![おご])(?<![一-龠][いきぎしちびみり](?=[一-龠]))(?=${HEAD})`,   // 「音の｜一覧」。「取り消す」「ご自分」の中では切らない
  `${KEEP}(?<=を)(?=[ぁ-ん])`, '(?<=[はがでに])(?=(?:この|その|ここ|こちら|どこ|ください|あと|すぐ|いま|もう|まだ))',
].join('|'));
// かぎかっこの直後の「に」「を」などが行の頭に来ないよう、改行を禁じる文字（U+2060）でつなぐ
const GLUE = /(?<=[」”])(?=[ぁ-ん])/;
const glue = s => s.split(GLUE).join('\u2060');
export const phrases = text => text.split(CUT);

function wrap(node) {
  const p = node.parentElement?.closest('p, .how li'); if (!p || p.id === 'src') return;
  p.classList.add('ph'); if (getComputedStyle(p).display === 'flex') return;   // ボタンと並ぶ短い文は、分けるとすき間ができる
  const parts = phrases(node.data); if (parts.length < 2 && !GLUE.test(node.data)) return;
  node.replaceWith(...parts.flatMap((s, i) => i ? [document.createElement('wbr'), glue(s)] : [glue(s)]));
}
// 最初からある文も、あとで書き換わる文も同じように扱う
export function tidy(root) {
  const all = n => { if (n.nodeType === 3) wrap(n); else if (n.nodeType === 1) { const w = document.createTreeWalker(n, 4), list = []; while (w.nextNode()) list.push(w.currentNode); list.forEach(wrap); } };
  all(root); new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.isConnected) all(n); }).observe(root, { childList: true, subtree: true });
}
