// Signed-in member → payment page of his own order.
import { admin, cors, json, paymentPage, siteUrl } from '../_shared/billing.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const { data } = await admin.auth.getUser((req.headers.get('Authorization') ?? '').replace(/^Bearer /i, ''));
    if (!data.user) return json({ error: 'not_signed_in' }, 401);
    const { order_id, origin, lang } = await req.json();
    const { data: order } = await admin.from('orders').select('member_id').eq('id', order_id).maybeSingle();
    if (!order || order.member_id !== data.user.id) return json({ error: 'not_found' }, 404);
    return json({ url: await paymentPage(order_id, await siteUrl(origin), lang === 'en' ? 'en' : 'ar') });
  } catch (err) {
    console.error(err);
    const message = String((err as Error).message ?? err);
    return json({ error: ['payments_closed', 'not_payable'].includes(message) ? message : 'gateway' }, message === 'payments_closed' ? 403 : 502);
  }
});
