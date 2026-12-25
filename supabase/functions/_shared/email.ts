// The look of every DASMAN email, and the parts of the "new activity" one that need more than text.
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function formatDate(value: string | null | undefined) {
  if (!value) return '';
  return new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { timeZone: 'Asia/Riyadh', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value));
}

export function formatDateTime(value: string | null | undefined) {
  if (!value) return '';
  return new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
    timeZone: 'Asia/Riyadh', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit',
  }).format(new Date(value));
}

/** Fills {{keys}}; values are escaped, except those in `html`, which are built here. */
export function fill(template: string, vars: Record<string, string>, html: Record<string, string> = {}) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => html[key] ?? esc(vars[key] ?? ''));
}

export function layout(bodyHtml: string, siteUrl: string, hero = '') {
  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4efe4;font-family:Tahoma,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4efe4;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:18px;overflow:hidden;">
<tr><td style="background:#41472a;padding:22px;text-align:center;">
<img src="${siteUrl}/imgs/dasman-logo-light.png" alt="دسمان" width="120" style="display:inline-block;height:auto;border:0;">
</td></tr>
${hero}<tr><td dir="rtl" style="padding:28px 26px;color:#1d2016;font-size:16px;line-height:1.9;text-align:right;">
${bodyHtml}
</td></tr>
<tr><td style="padding:16px 26px 24px;border-top:1px solid #e9dfcb;color:#6a6d60;font-size:13px;text-align:center;line-height:1.8;">
دسمان · The Luxury Club<br><a href="${siteUrl}" style="color:#7c5e2e;">${siteUrl.replace('https://', '')}</a>
</td></tr>
</table></td></tr></table></body></html>`
    .replace(/<h2>/g, '<h2 style="margin:0 0 14px;color:#41472a;font-size:24px;line-height:1.5;">')
    .replace(/<a class="btn" href="([^"]+)">([^<]+)<\/a>/g,
      '<a href="$1" style="display:inline-block;background:#41472a;color:#ffffff;text-decoration:none;padding:12px 26px;border-radius:999px;font-weight:bold;">$2</a>');
}

export type Activity = {
  id: string; title: string; description: string; image_url: string | null; location: string;
  starts_at: string; ends_at: string | null; registration_closes_at: string | null;
  mode: string; capacity: number; team_min: number | null; team_max: number | null; status: string;
};

const DESCRIPTION_MAX = 900; // the rest is on the activity page

/** Variables, ready-made HTML and the cover image of an activity announcement. */
export function activityEmail(a: Activity, siteUrl: string, memberStatus: string | undefined) {
  const url = `${siteUrl}/account/activities?open=${a.id}`;
  const text = a.description.trim();
  const cut = text.length > DESCRIPTION_MAX ? text.slice(0, DESCRIPTION_MAX).replace(/\s+\S*$/, '') + '…' : text;
  const rows: [string, string][] = [
    ['الموعد', formatDateTime(a.starts_at)],
    ['ينتهي', formatDateTime(a.ends_at)],
    ['المكان', a.location.trim()],
    ['التسجيل', a.mode === 'team'
      ? `فرق من ${a.team_min === a.team_max ? a.team_max : `${a.team_min} إلى ${a.team_max}`} أشخاص · عدد الفرق: ${a.capacity}`
      : `فردي · عدد المقاعد: ${a.capacity}`],
    ['آخر موعد للتسجيل', formatDateTime(a.registration_closes_at)],
  ];
  const shown = rows.filter(([, v]) => v);
  const details = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;background:#f9f5ec;border:1px solid #e9dfcb;border-radius:14px;">
${shown.map(([k, v], i) => {
    const line = i < shown.length - 1 ? 'border-bottom:1px solid #e9dfcb;' : '';
    return `<tr><td width="34%" style="padding:11px 16px;color:#7c5e2e;font-size:14px;vertical-align:top;${line}">${k}</td><td style="padding:11px 16px;font-size:15px;font-weight:bold;${line}">${esc(v)}</td></tr>`;
  }).join('\n')}
</table>`;
  const hero = a.image_url
    ? `<tr><td style="padding:0;line-height:0;font-size:0;"><a href="${esc(url)}"><img src="${esc(a.image_url)}" alt="${esc(a.title)}" width="560" style="display:block;width:100%;max-width:560px;height:auto;border:0;"></a></td></tr>\n`
    : '';
  return {
    vars: {
      activity_title: a.title,
      activity_date: formatDateTime(a.starts_at),
      activity_location: a.location.trim() || '—',
      activity_url: url,
      membership_line: memberStatus && memberStatus !== 'active' ? 'التسجيل متاح لأصحاب العضوية السارية. فعّل عضويتك من حسابك لتحجز مكانك.' : '',
    },
    html: { activity_details: details, activity_description: esc(cut).replace(/\r?\n/g, '<br>') },
    hero,
  };
}
