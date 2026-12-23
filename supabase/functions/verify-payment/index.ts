// /payment/result asks here for the real status after MyFatoorah sends the payer back. Works signed
// out too (email links): it only reports paid / pending / failed.
import { cors, json, settle } from '../_shared/billing.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const { payment_id, order_id } = await req.json();
    if (!payment_id && !order_id) return json({ status: 'failed' }, 400);
    return json(await settle({ paymentId: payment_id ?? null, orderId: order_id ?? null }, 'callback'));
  } catch (err) {
    console.error(err);
    return json({ status: 'pending' }); // MyFatoorah unreachable: the cron settles it
  }
});
