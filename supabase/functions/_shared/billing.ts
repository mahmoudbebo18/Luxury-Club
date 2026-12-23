// Orders ↔ MyFatoorah: make the payment page of an order, and turn a confirmed payment into
// membership (activate_order). Used by create-payment, pay, verify-payment, the webhook and the cron.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { getPaymentStatus, isPaid, sendPayment, TEST_GATEWAY, type PaymentStatus } from './myfatoorah.ts';

export const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// Where MyFatoorah may send the payer back: the real domain, the Pages previews, local dev.
const ALLOWED_ORIGIN = /^(https:\/\/dasman\.the-luxury-club\.com|https:\/\/([a-z0-9-]+\.)?dasman\.pages\.dev|http:\/\/(localhost|127\.0\.0\.1):\d+)$/;
const REUSE_MS = 12 * 3600_000; // links die after 3 days at MyFatoorah; within 12 hours the same one is reused

export async function siteUrl(origin?: unknown) {
  if (typeof origin === 'string' && ALLOWED_ORIGIN.test(origin)) return origin;
  const { data } = await admin.from('app_settings').select('site_url').eq('id', 1).single();
  return data!.site_url.replace(/\/$/, '') as string;
}

/** The payment page of a pending order. Throws payments_closed when this member may not pay (yet). */
export async function paymentPage(orderId: string, base: string, lang: 'ar' | 'en' = 'ar'): Promise<string> {
  const { data: order } = await admin.from('orders').select('*').eq('id', orderId).maybeSingle();
  if (!order || order.status !== 'pending') throw new Error('not_payable');
  const [{ data: allowed }, { data: settings }, { data: member }] = await Promise.all([
    admin.rpc('can_pay', { p_member: order.member_id }),
    admin.from('app_settings').select('payments_test_ids').eq('id', 1).single(),
    admin.from('profiles').select('full_name, email').eq('id', order.member_id).single(),
  ]);
  // On the test gateway a test card would activate a real membership: testers only.
  if (!allowed || (TEST_GATEWAY && !(settings?.payments_test_ids ?? []).includes(order.member_id))) throw new Error('payments_closed');
  if (order.payment_url && order.link_at && Date.now() - new Date(order.link_at).getTime() < REUSE_MS) return order.payment_url;

  const back = `${base}/payment/result?order=${order.id}`;
  const invoice = await sendPayment({
    value: Number(order.total),
    customerName: member?.full_name || 'Member',
    customerEmail: member?.email ?? undefined,
    callbackUrl: back,
    errorUrl: back,
    language: lang,
    reference: order.order_no,
    orderId: order.id,
    itemName: order.plan === 'annual' ? 'DASMAN membership (1 year)' : 'DASMAN membership installment',
    quantity: 1,
  });
  await admin.from('orders').update({ mf_invoice_id: String(invoice.InvoiceId), payment_url: invoice.InvoiceURL, link_at: new Date().toISOString() }).eq('id', order.id);
  return invoice.InvoiceURL;
}

export type Outcome = { status: 'paid' | 'pending' | 'failed'; order_no?: string };

/** Asks MyFatoorah for the real status; nothing sent by a browser is trusted. */
export async function settle(key: { paymentId?: string | null; orderId?: string | null }, source: 'callback' | 'webhook' | 'cron'): Promise<Outcome> {
  const find = async (id: string | null | undefined) =>
    id && /^[0-9a-f-]{36}$/i.test(id) ? (await admin.from('orders').select('*').eq('id', id).maybeSingle()).data : null;

  let order = await find(key.orderId);
  let status: PaymentStatus | null = null;
  if (key.paymentId) status = await getPaymentStatus(key.paymentId, 'PaymentId');
  else if (order?.status === 'paid') return { status: 'paid', order_no: order.order_no };
  else if (order?.mf_invoice_id) status = await getPaymentStatus(order.mf_invoice_id, 'InvoiceId');
  if (!status) return { status: 'failed' };

  // The invoice itself says which order it pays (UserDefinedField), whatever the caller claims.
  if (!order || status.UserDefinedField !== order.id) order = await find(status.UserDefinedField);
  if (!order) return { status: 'failed' }; // the account is shared: this one belongs to Luxury

  const good = status.InvoiceTransactions?.find((t) => t.TransactionStatus === 'Succss' || t.TransactionStatus === 'Success');
  const paymentId = good?.PaymentId ?? null;
  if (!isPaid(status)) return { status: status.InvoiceStatus === 'Pending' && !key.paymentId ? 'pending' : 'failed', order_no: order.order_no };
  await admin.from('payment_events').insert({
    source, reference: `${source}:${status.InvoiceId}:${paymentId ?? 'none'}`, order_id: order.id, payload: status,
  }); // a repeat of the same check breaks the unique reference and is ignored

  if (Math.abs(Number(status.InvoiceValue) - Number(order.total)) > 0.01) {
    console.error('amount mismatch', order.order_no, status.InvoiceValue, order.total);
    return { status: 'failed', order_no: order.order_no };
  }
  const { error } = await admin.rpc('activate_order', { p_order: order.id, p_method: 'myfatoorah', p_payment_id: paymentId });
  if (error) {
    console.error('activate_order', order.order_no, error.message);
    return { status: 'pending', order_no: order.order_no };
  }
  return { status: 'paid', order_no: order.order_no };
}

/** Every 5 minutes: payments whose redirect and webhook were both missed. */
export async function settleOpenOrders() {
  const since = new Date(Date.now() - 4 * 86_400_000).toISOString(); // an invoice lives 3 days
  const { data, error } = await admin.from('orders').select('id, order_no').in('status', ['pending', 'cancelled']).not('mf_invoice_id', 'is', null)
    .gte('link_at', since).order('link_at', { ascending: false }).limit(40);
  if (error) throw error;
  const done: string[] = [];
  let errors = 0;
  for (let i = 0; i < data.length; i += 8) {
    await Promise.all(data.slice(i, i + 8).map(async (o) => {
      try {
        if ((await settle({ orderId: o.id }, 'cron')).status === 'paid') done.push(o.order_no);
      } catch (err) {
        errors++;
        console.error('settle', o.order_no, err);
      }
    }));
  }
  return { checked: data.length, activated: done, errors };
}
