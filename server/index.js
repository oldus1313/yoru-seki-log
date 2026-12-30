// 「この音を提供」で届いた音だけを預かる。録音全体を受け取る口はない。
// 画面とプログラムは public/ からそのまま配信され、ここは /api/clips だけを受け持つ。
//   POST   /api/clips?kind=&checked=&score=  だれでも。mp3を1つ預け、取り消し用の番号を受け取る
//   DELETE /api/clips/<番号>                 番号を知っている人（預けた本人か、開発者）
//   GET    /api/clips、/api/clips/<番号>     鍵を持つ開発者だけ
import { DurableObject } from 'cloudflare:workers';

const KEY_HASH = '6a6584dcfb4b3ed6bfddcdb6047e57f86e4eb2acb3e08c5744319ab543d8ab34';   // 鍵そのものはどこにも置かない
const KINDS = ['cough', 'sneeze', 'maybe', 'other'], MAX_BYTES = 400_000;              // 約50秒分
const KEEP_DAYS = 180, PER_DAY = 300, TOTAL = 2000;                                    // 無料枠（1GB）に収める
const DAY = 86_400_000, dayOf = t => new Date(t + 9 * 3_600_000).toISOString().slice(0, 10);   // 日本の日付

const reply = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
async function owner(req) {
  const key = req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
  const got = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
  return crypto.subtle.timingSafeEqual(got, Uint8Array.from(KEY_HASH.match(/../g), h => parseInt(h, 16)));
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), m = url.pathname.match(/^\/api\/clips(?:\/([0-9a-f-]{36}))?$/), id = m?.[1];
    if (!m) return new Response('Not found', { status: 404 });
    const box = env.CLIPS.get(env.CLIPS.idFromName('all'));

    if (req.method === 'POST' && !id) {
      if (req.headers.get('origin') !== url.origin) return reply({ error: 'origin' }, 403);
      if (+(req.headers.get('content-length') ?? 0) > MAX_BYTES) return reply({ error: 'too large' }, 413);
      const audio = await req.arrayBuffer(), h = new Uint8Array(audio, 0, Math.min(2, audio.byteLength));
      if (audio.byteLength > MAX_BYTES) return reply({ error: 'too large' }, 413);
      const kind = url.searchParams.get('kind'), score = +(url.searchParams.get('score') ?? NaN);
      if (h[0] !== 0xff || (h[1] & 0xe0) !== 0xe0 || !KINDS.includes(kind) || !(score >= 0 && score <= 1)) return reply({ error: 'bad request' }, 400);
      const made = await box.add({ kind, checked: url.searchParams.get('checked') === '1' ? 1 : 0, score, audio });
      return made ? reply({ id: made }, 201) : reply({ error: 'full' }, 429);
    }
    if (req.method === 'DELETE' && id) return await box.remove(id) ? reply({ ok: true }) : reply({ error: 'not found' }, 404);
    if (req.method === 'GET') {
      if (!await owner(req)) return reply({ error: 'key' }, 401);
      if (!id) return reply(await box.list());
      const audio = await box.audio(id);
      return audio ? new Response(audio, { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } }) : reply({ error: 'not found' }, 404);
    }
    return reply({ error: 'method' }, 405);
  },
};

export class Clips extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env); this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS clips (id TEXT PRIMARY KEY, day TEXT NOT NULL, kind TEXT NOT NULL, checked INTEGER NOT NULL, score REAL NOT NULL, bytes INTEGER NOT NULL, audio BLOB NOT NULL)');
  }
  async add({ kind, checked, score, audio }) {
    const day = dayOf(Date.now()), n = this.sql.exec('SELECT COUNT(*) AS total, COALESCE(SUM(day = ?), 0) AS today FROM clips', day).one();
    if (n.total >= TOTAL || n.today >= PER_DAY) return null;
    const id = crypto.randomUUID();
    this.sql.exec('INSERT INTO clips VALUES (?, ?, ?, ?, ?, ?, ?)', id, day, kind, checked, score, audio.byteLength, audio);
    if (await this.ctx.storage.getAlarm() == null) await this.ctx.storage.setAlarm(Date.now() + DAY);
    return id;
  }
  remove(id) { return this.sql.exec('DELETE FROM clips WHERE id = ?', id).rowsWritten > 0; }
  list() { return this.sql.exec('SELECT id, day, kind, checked, score, bytes FROM clips ORDER BY day DESC, rowid DESC').toArray(); }
  audio(id) { return this.sql.exec('SELECT audio FROM clips WHERE id = ?', id).toArray()[0]?.audio ?? null; }
  // 1日1回、期限の過ぎた音を消す
  async alarm() {
    this.sql.exec('DELETE FROM clips WHERE day < ?', dayOf(Date.now() - KEEP_DAYS * DAY));
    if (this.sql.exec('SELECT 1 FROM clips LIMIT 1').toArray().length) await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
}
