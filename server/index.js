// 音の受け取りは取りやめた。保存場所を消す設定を反映するためだけに、一時的に残している。
export default { fetch: () => new Response('Not found', { status: 404 }) };
