// 画面づくりの小さな道具と、日時の書き方
export const pad = n => String(n).padStart(2, '0');
export const span = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h}時間${m}分` : m ? `${m}分${s % 60 ? s % 60 + '秒' : ''}` : `${s}秒`; };
export function el(tag, cls = '', text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
export const svg = (tag, at, text) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in at) e.setAttribute(k, at[k]); if (text != null) e.textContent = text; return e; };
