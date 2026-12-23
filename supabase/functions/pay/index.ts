// The link in installment emails: /pay/<token> on the site redirects here, and this opens a fresh
// MyFatoorah page for what is due. No sign-in needed; the token only allows paying.
import { admin, paymentPage, siteUrl } from '../_shared/billing.ts';

const go = (url: string) => new Response(null, { status: 302, headers: { Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });

Deno.serve(async (req) => {
  if (req.method === 'HEAD') return new Response(null, { status: 200 }); // mail scanners
  const base = await siteUrl();
  try {
    const { data, error } = await admin.rpc('order_for_token', { p_token: new URL(req.url).pathname.split('/').pop() ?? '' });
    if (error) throw error;
    if (!data.order_id) return go(`${base}/payment/result?state=${data.error}`);
    return go(await paymentPage(data.order_id, base));
  } catch (err) {
    console.error(err);
    return go(`${base}/payment/result?state=error`);
  }
});
