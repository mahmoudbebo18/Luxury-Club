// Sends pending rows of email_queue through Brevo, within the daily budget.
// Called hourly by the Cloudflare cron Worker (header x-cron-secret). Once a day (8:00 Riyadh)
// it also queues membership-expiry notices and pings Brevo so the API key never goes idle.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { settleOpenOrders } from '../_shared/billing.ts';
import { activityEmail, fill, formatDate, formatDateTime, layout, type Activity } from '../_shared/email.ts';

const DAILY_LIMIT = 250; // Brevo free plan: 300/day, the rest is left for Auth emails
const PER_RUN = 60;
const BULK = ['campaign', 'activity_new']; // to many members at once: sent after the automatic emails

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
const BREVO_KEY = Deno.env.get('BREVO_API_KEY')!;
const CRON_SECRET = Deno.env.get('CRON_SECRET')!;

type QueueRow = {
  id: number;
  campaign_id: string | null;
  member_id: string | null;
  kind: string;
  to_email: string;
  to_name: string | null;
  subject: string | null;
  body_html: string | null;
  vars: Record<string, string>;
};

function riyadhDayStart() {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
  return new Date(`${day}T00:00:00+03:00`).toISOString();
}

async function sendBrevo(sender: { name: string; email: string }, replyTo: string, row: QueueRow, subject: string, html: string) {
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': BREVO_KEY, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender,
      replyTo: { email: replyTo },
      to: [{ email: row.to_email, ...(row.to_name ? { name: row.to_name } : {}) }],
      subject,
      htmlContent: html,
      tags: [row.kind],
    }),
  });
  if (!res.ok) throw new Error(`brevo ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

Deno.serve(async (req) => {
  if (req.headers.get('x-cron-secret') !== CRON_SECRET) return new Response('forbidden', { status: 403 });
  const body = await req.json().catch(() => ({}));
  const report: Record<string, unknown> = {};

  // Payments whose redirect and webhook were both missed.
  try {
    report.payments = await settleOpenOrders();
  } catch (err) {
    report.payments = `error: ${(err as Error).message}`;
  }

  // Daily jobs: the worker runs every 5 minutes, so only the 8:00–8:04 Riyadh run does them.
  const riyadhHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: 'numeric', hour12: false }).format(new Date()));
  if (body.daily || (riyadhHour === 8 && new Date().getUTCMinutes() < 5)) {
    const { data, error } = await supabase.rpc('queue_expiry_notices');
    report.expiry_notices = error ? `error: ${error.message}` : data;
    const reminders = await supabase.rpc('queue_activity_reminders');
    report.activity_reminders = reminders.error ? `error: ${reminders.error.message}` : reminders.data;
    const ping = await fetch('https://api.brevo.com/v3/account', { headers: { 'api-key': BREVO_KEY } });
    report.brevo_ping = ping.status;
  }

  // Installment reminders: any run between 8:00 and 21:00 (each stage is queued once, so a missed run is caught up).
  if (body.daily || (riyadhHour >= 8 && riyadhHour < 21)) {
    const { data, error } = await supabase.rpc('queue_installment_notices');
    report.installment_notices = error ? `error: ${error.message}` : data;
  }

  // Budget for today
  const { count: sentToday } = await supabase
    .from('email_queue')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'sent')
    .gte('sent_at', riyadhDayStart());
  const budget = Math.min(PER_RUN, DAILY_LIMIT - (sentToday ?? 0));
  report.sent_today_before = sentToday;
  if (budget <= 0) return Response.json({ ...report, sent: 0, reason: 'daily limit reached' });

  // Automatic emails first, campaigns and activity announcements after
  const auto = await supabase.from('email_queue').select('*').eq('status', 'pending').not('kind', 'in', `(${BULK.join(',')})`).order('id').limit(budget);
  const rows: QueueRow[] = auto.data ?? [];
  if (rows.length < budget) {
    const camp = await supabase.from('email_queue').select('*').eq('status', 'pending').in('kind', BULK).order('id').limit(budget - rows.length);
    rows.push(...(camp.data ?? []));
  }
  if (!rows.length) return Response.json({ ...report, sent: 0 });

  const [{ data: settings }, { data: templates }] = await Promise.all([
    supabase.from('app_settings').select('*').eq('id', 1).single(),
    supabase.from('email_templates').select('*'),
  ]);
  const tpl = new Map((templates ?? []).map((t) => [t.kind, t]));
  const memberIds = [...new Set(rows.map((r) => r.member_id).filter(Boolean))] as string[];
  const { data: members } = await supabase.from('profiles').select('id, full_name, member_no, expires_at').in('id', memberIds);
  const memberMap = new Map((members ?? []).map((m) => [m.id, m]));
  const sender = { name: settings!.sender_name, email: settings!.sender_email };
  const siteUrl = settings!.site_url.replace(/\/$/, '');

  // Announcements read the activity as it is now, so an edit after publishing is in the email.
  const activityIds = [...new Set(rows.filter((r) => r.kind === 'activity_new').map((r) => r.vars.activity_id))];
  const { data: activities, error: activityError } = activityIds.length
    ? await supabase.from('activities').select('*').in('id', activityIds)
    : { data: [], error: null };
  if (activityError) throw activityError;
  const activityMap = new Map((activities as Activity[]).map((a) => [a.id, a]));

  const campaignIds = new Set<string>();
  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    if (row.campaign_id) {
      if (!campaignIds.has(row.campaign_id)) await supabase.from('email_campaigns').update({ status: 'sending' }).eq('id', row.campaign_id).eq('status', 'queued');
      campaignIds.add(row.campaign_id);
    }
    const activity = row.kind === 'activity_new' ? activityMap.get(row.vars.activity_id) : undefined;
    // Cancelled, hidden or deleted before this email left: nobody else is told about it.
    if (row.kind === 'activity_new' && activity?.status !== 'published') {
      await supabase.from('email_queue').delete().eq('id', row.id);
      continue;
    }
    try {
      const m = row.member_id ? memberMap.get(row.member_id) : undefined;
      const vars: Record<string, string> = {
        name: m?.full_name || row.to_name || '',
        member_no: m ? 'DSM-' + String(m.member_no).padStart(4, '0') : '',
        account_url: `${siteUrl}/account`,
        activities_url: `${siteUrl}/account/activities`,
        ambassador_url: `${siteUrl}/account/ambassador`,
        admin_url: `${siteUrl}/admin`,
        checkout_url: `${siteUrl}/account/billing`,
        ...row.vars,
      };
      vars.expires_at = formatDate(row.vars.expires_at ?? m?.expires_at);
      for (const key of ['due_date', 'stop_date', 'next_due']) if (row.vars[key]) vars[key] = formatDate(row.vars[key]);
      if (row.vars.pay_token) vars.pay_url = `${siteUrl}/pay/${row.vars.pay_token}`;
      vars.next_line = row.vars.next_due ? `القسط القادم: ${row.vars.next_amount} ريال في ${vars.next_due}. نذكّرك قبل موعده برابط الدفع.` : '';
      vars.plan_label = row.vars.order_kind === 'installment' ? 'قسط شهري' : row.vars.plan === 'monthly' ? 'اشتراك جديد بالأقساط' : 'اشتراك سنة كاملة';
      if (row.vars.activity_at) vars.activity_date = formatDateTime(row.vars.activity_at);
      if (row.vars.referral_code) vars.referral_url = `${siteUrl}/register?ref=${row.vars.referral_code}`;
      vars.team_line = row.vars.team_name ? `الفريق: ${row.vars.team_name} · عدد الأعضاء: ${row.vars.team_size ?? ''}` : '';

      const special = activity ? activityEmail(activity, siteUrl, row.vars.member_status) : undefined;
      Object.assign(vars, special?.vars);

      let subject = row.subject;
      let html = row.body_html;
      if (!subject || !html) {
        const t = tpl.get(row.kind);
        if (!t) throw new Error(`no template for ${row.kind}`);
        subject = t.subject;
        html = t.body_html;
      }
      // A line whose only content was an empty variable (e.g. the team line of a solo sign-up) is dropped.
      const body = fill(html!, vars, special?.html).replace(/<p>\s*<\/p>\n?/g, '');
      await sendBrevo(sender, settings!.reply_to, row, fill(subject!, vars).replace(/&amp;/g, '&'), layout(body, siteUrl, special?.hero));
      await supabase.from('email_queue').update({ status: 'sent', sent_at: new Date().toISOString(), error: null }).eq('id', row.id);
      sent++;
    } catch (err) {
      const message = String((err as Error).message ?? err).slice(0, 500);
      await supabase.from('email_queue').update({ status: 'failed', error: message }).eq('id', row.id);
      failed++;
      // A rate-limit or auth problem will fail every row: stop and retry next hour.
      if (/brevo (401|403|429)/.test(message)) {
        await supabase.from('email_queue').update({ status: 'pending' }).eq('id', row.id);
        report.stopped = message;
        break;
      }
    }
  }

  // Campaign progress
  for (const id of campaignIds) {
    const counts = await Promise.all(
      ['sent', 'failed', 'pending'].map((s) =>
        supabase.from('email_queue').select('id', { count: 'exact', head: true }).eq('campaign_id', id).eq('status', s),
      ),
    );
    const [s, f, p] = counts.map((c) => c.count ?? 0);
    await supabase
      .from('email_campaigns')
      .update({ sent: s, failed: f, status: p === 0 ? (s === 0 && f > 0 ? 'failed' : 'done') : 'sending' })
      .eq('id', id);
  }

  return Response.json({ ...report, sent, failed });
});
