// 音の受け取りは取りやめた。送る・聞く・一覧の口はすべてなくしてある。
// 保存場所を消す設定を入れるまでのあいだ、期限（180日）で消す処理だけを残している。
import { DurableObject } from 'cloudflare:workers';

export default { fetch: () => new Response('Not found', { status: 404 }) };

const DAY = 86_400_000, dayOf = t => new Date(t + 9 * 3_600_000).toISOString().slice(0, 10);
export class Clips extends DurableObject {
  async alarm() {
    const sql = this.ctx.storage.sql;
    sql.exec('DELETE FROM clips WHERE day < ?', dayOf(Date.now() - 180 * DAY));
    if (sql.exec('SELECT 1 FROM clips LIMIT 1').toArray().length) await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
}
