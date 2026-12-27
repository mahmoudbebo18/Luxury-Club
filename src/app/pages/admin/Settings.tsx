// Sender details and the automatic email templates. Templates use a list + editor layout
// (pick one on the side, edit with a live preview) instead of one long page.
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { supabase } from '../../../lib/supabase';
import { AdminTitle } from './AdminLayout';
import { Icon } from '../../components/Icon';
import { Tabs } from '../../components/Tabs';
import { TextField } from '../../components/Field';
import { ErrorState, Skeleton } from '../../components/States';
import { Spinner } from '../../components/PageLoader';
import { useToast } from '../../components/Toast';
import { useConfirm } from '../../components/Modal';
import type { Tables } from '../../types/database';
import { emailKind, kindOrder } from '../../lib/emailKinds';

type Template = Tables<'email_templates'>;

const ACTIVITY_KINDS = ['activity_new', 'activity_registered', 'activity_team_added', 'activity_reminder', 'registration_cancelled', 'activity_cancelled', 'admin_activity_registration'];
const ADMIN_KINDS = ['admin_activity_registration', 'ambassador_request', 'admin_payment'];
const DUE_KINDS = ['installment_due', 'installment_late', 'installment_stopped'];

const VARS: { key: string; label: string; sample: string; only?: string[] }[] = [
  { key: 'name', label: 'اسم العضو', sample: 'محمد العتيبي' },
  { key: 'member_no', label: 'رقم العضوية', sample: 'DSM-0042' },
  { key: 'expires_at', label: 'تاريخ الانتهاء', sample: '21 أكتوبر 2027' },
  { key: 'account_url', label: 'رابط الحساب', sample: 'https://dasman.the-luxury-club.com/account' },
  { key: 'checkout_url', label: 'رابط صفحة الاشتراك', sample: 'https://dasman.the-luxury-club.com/account/billing', only: ['welcome_pending', 'activate_reminder', 'expiry_30', 'expired'] },
  { key: 'amount', label: 'المبلغ', sample: '99', only: [...DUE_KINDS, 'payment_receipt', 'admin_payment'] },
  { key: 'due_date', label: 'موعد القسط', sample: '23 يناير 2027', only: DUE_KINDS },
  { key: 'stop_date', label: 'آخر يوم في المهلة', sample: '2 فبراير 2027', only: DUE_KINDS },
  { key: 'installment_no', label: 'رقم القسط', sample: '2', only: DUE_KINDS },
  { key: 'pay_url', label: 'رابط الدفع', sample: 'https://dasman.the-luxury-club.com/pay/…', only: DUE_KINDS },
  { key: 'order_no', label: 'رقم الطلب', sample: 'DS-2026-00001', only: ['payment_receipt', 'admin_payment'] },
  { key: 'next_line', label: 'سطر القسط القادم', sample: 'القسط القادم: 99 ريال في 23 يناير 2027.', only: ['payment_receipt'] },
  { key: 'plan_label', label: 'نوع الدفعة', sample: 'قسط شهري', only: ['admin_payment'] },
  { key: 'coupon_title', label: 'عنوان الكوبون', sample: 'خصم 50 ريال على أي طلب', only: ['coupon'] },
  { key: 'coupon_value', label: 'قيمة الكوبون', sample: '50', only: ['coupon'] },
  { key: 'partner', label: 'الكافيه', sample: 'كافيه الورد', only: ['coupon'] },
  { key: 'coupon_expires', label: 'انتهاء الكوبون', sample: '30 نوفمبر 2026', only: ['coupon'] },
  { key: 'activity_title', label: 'اسم النشاط', sample: 'بطولة دسمان للبادل', only: ACTIVITY_KINDS },
  { key: 'activity_date', label: 'موعد النشاط', sample: 'الخميس، 12 نوفمبر 2026، 8:00 م', only: ACTIVITY_KINDS },
  { key: 'activity_location', label: 'مكان النشاط', sample: 'ملاعب الياسمين', only: ACTIVITY_KINDS },
  { key: 'activity_details', label: 'جدول التفاصيل', sample: '<table style="width:100%;margin:0 0 14px;background:#f9f5ec;border-radius:14px"><tr><td style="padding:10px 14px;color:#7c5e2e">الموعد</td><td style="padding:10px 14px"><b>الخميس، 12 نوفمبر 2026، 8:00 م</b></td></tr><tr><td style="padding:10px 14px;color:#7c5e2e">المكان</td><td style="padding:10px 14px"><b>ملاعب الياسمين</b></td></tr></table>', only: ['activity_new'] },
  { key: 'activity_description', label: 'وصف النشاط', sample: 'بطولة ودية للأعضاء مع جوائز للفائزين.', only: ['activity_new'] },
  { key: 'membership_line', label: 'سطر تفعيل العضوية', sample: 'التسجيل متاح لأصحاب العضوية السارية. فعّل عضويتك من حسابك لتحجز مكانك.', only: ['activity_new'] },
  { key: 'activity_url', label: 'رابط النشاط', sample: 'https://dasman.the-luxury-club.com/account/activities', only: ['activity_new'] },
  { key: 'activities_url', label: 'رابط الأنشطة', sample: 'https://dasman.the-luxury-club.com/account/activities', only: ACTIVITY_KINDS },
  { key: 'team_name', label: 'اسم الفريق', sample: 'صقور الملقا', only: ACTIVITY_KINDS },
  { key: 'team_line', label: 'سطر الفريق', sample: 'الفريق: صقور الملقا · عدد الأعضاء: 5', only: ['activity_registered'] },
  { key: 'captain_name', label: 'اسم القائد', sample: 'عبدالله السبيعي', only: ['activity_team_added'] },
  { key: 'team_size', label: 'عدد أعضاء الفريق', sample: '5', only: ['admin_activity_registration'] },
  { key: 'seats_taken', label: 'المحجوز', sample: '12', only: ['admin_activity_registration'] },
  { key: 'seats_total', label: 'العدد الكلي', sample: '16', only: ['admin_activity_registration'] },
  { key: 'seats_left', label: 'المتبقي', sample: '4', only: ['admin_activity_registration'] },
  { key: 'member_name', label: 'اسم العضو', sample: 'محمد العتيبي', only: ADMIN_KINDS },
  { key: 'university', label: 'الجامعة', sample: 'جامعة الملك سعود', only: ['ambassador_request'] },
  { key: 'motivation', label: 'سبب التقديم', sample: 'أحب تنظيم الفعاليات وعندي شبكة واسعة في الجامعة…', only: ['ambassador_request'] },
  { key: 'admin_url', label: 'رابط لوحة الإدارة', sample: 'https://dasman.the-luxury-club.com/admin', only: ADMIN_KINDS },
  { key: 'referral_url', label: 'رابط الدعوة', sample: 'https://dasman.the-luxury-club.com/register?ref=K7Q2MX', only: ['ambassador_approved'] },
  { key: 'referral_code', label: 'كود الدعوة', sample: 'K7Q2MX', only: ['ambassador_approved'] },
  { key: 'ambassador_url', label: 'رابط صفحة السفير', sample: 'https://dasman.the-luxury-club.com/account/ambassador', only: ['ambassador_approved'] },
  { key: 'admin_note', label: 'رسالة الإدارة', sample: 'نتمنى أن تقدّم في الفصل القادم.', only: ['ambassador_rejected'] },
];

const fillSample = (html: string) => VARS.reduce((s, v) => s.replaceAll(`{{${v.key}}}`, v.sample), html);

export default function Settings() {
  const [tab, setTab] = useState<'membership' | 'payments' | 'templates' | 'sender'>('membership');
  const data = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: async () => {
      const [settings, tpl] = await Promise.all([
        supabase.from('app_settings').select('*').eq('id', 1).single(),
        supabase.from('email_templates').select('*').order('kind'),
      ]);
      if (settings.error) throw settings.error;
      if (tpl.error) throw tpl.error;
      return { settings: settings.data, templates: [...tpl.data].sort((a, b) => kindOrder(a.kind) - kindOrder(b.kind)) };
    },
  });

  return (
    <>
      <AdminTitle title="الإعدادات" lead="مدة العضوية، والأسعار والأقساط، وقوالب الرسائل التلقائية، وبيانات المرسل." />
      <div className="settings-tabs">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'membership', label: 'العضوية', icon: 'calendar' },
            { value: 'payments', label: 'الدفع والأقساط', icon: 'wallet' },
            { value: 'templates', label: 'قوالب الرسائل', icon: 'file' },
            { value: 'sender', label: 'المرسل', icon: 'mail' },
          ]}
        />
      </div>
      {data.isLoading ? (
        <Skeleton rows={3} height={90} />
      ) : data.isError || !data.data ? (
        <ErrorState message="تعذّر تحميل الإعدادات." onRetry={() => data.refetch()} />
      ) : tab === 'membership' ? (
        <Membership settings={data.data.settings} />
      ) : tab === 'payments' ? (
        <PaymentSettings settings={data.data.settings} />
      ) : tab === 'templates' ? (
        <Templates initial={data.data.templates} />
      ) : (
        <Sender settings={data.data.settings} />
      )}
    </>
  );
}

function Templates({ initial }: { initial: Template[] }) {
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const [list, setList] = useState(initial);
  const [current, setCurrent] = useState(initial[0]?.kind ?? '');
  const [view, setView] = useState<'edit' | 'preview'>('edit');
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => setList(initial), [initial]);

  const tpl = list.find((t) => t.kind === current);
  const saved = initial.find((t) => t.kind === current);
  const dirty = (t: Template) => {
    const s = initial.find((x) => x.kind === t.kind);
    return !!s && (s.subject !== t.subject || s.body_html !== t.body_html);
  };

  const edit = (patch: Partial<Template>) => setList((l) => l.map((t) => (t.kind === current ? { ...t, ...patch } : t)));

  const pick = async (kind: string) => {
    if (kind === current) return;
    if (tpl && dirty(tpl) && !(await confirm({ title: 'تغييرات غير محفوظة', message: `لم تحفظ تعديلات «${tpl.label}». هل تريد المتابعة بدون حفظ؟`, confirm: 'متابعة بدون حفظ', cancel: 'البقاء' }))) return;
    if (tpl && dirty(tpl)) setList((l) => l.map((t) => (t.kind === current && saved ? saved : t)));
    setCurrent(kind);
  };

  const insert = (key: string) => {
    const el = area.current;
    if (!el || !tpl) return;
    const token = `{{${key}}}`;
    const start = el.selectionStart ?? tpl.body_html.length;
    const end = el.selectionEnd ?? start;
    edit({ body_html: tpl.body_html.slice(0, start) + token + tpl.body_html.slice(end) });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const save = async () => {
    if (!tpl) return;
    setBusy(true);
    const { error } = await supabase
      .from('email_templates')
      .update({ subject: tpl.subject, body_html: tpl.body_html, updated_at: new Date().toISOString() })
      .eq('kind', tpl.kind);
    setBusy(false);
    if (error) return toast('تعذّر حفظ القالب.', 'error');
    toast(`تم حفظ قالب «${tpl.label}».`);
    queryClient.invalidateQueries({ queryKey: ['admin', 'settings'] });
  };

  return (
    <div className="tpl">
      <nav className="tpl-list" aria-label="القوالب">
        {list.map((t) => (
          <button key={t.kind} type="button" className={t.kind === current ? 'tpl-item is-active' : 'tpl-item'} onClick={() => pick(t.kind)}>
            <span className="tpl-item-icon"><Icon name={emailKind(t.kind).icon} /></span>
            <span className="tpl-item-body">
              <strong>{t.label}{dirty(t) && <i className="dot" aria-label="غير محفوظ" />}</strong>
              <small>{emailKind(t.kind).when}</small>
            </span>
          </button>
        ))}
      </nav>

      <AnimatePresence mode="wait">
        {tpl && (
          <motion.section key={tpl.kind} className="surface tpl-editor" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 10 }} transition={{ duration: 0.2 }}>
            <div className="surface-head">
              <h2><Icon name={emailKind(tpl.kind).icon} />{tpl.label}</h2>
              <Tabs value={view} onChange={setView} tabs={[{ value: 'edit', label: 'تعديل', icon: 'edit' }, { value: 'preview', label: 'معاينة', icon: 'eye' }]} />
            </div>

            {view === 'edit' ? (
              <div className="ui-form">
                <TextField label="عنوان الرسالة" icon="file" value={tpl.subject} onChange={(e) => edit({ subject: e.target.value })} />
                <div className="ui-field">
                  <label className="ui-label" htmlFor="tplBody">المحتوى (HTML)</label>
                  <textarea id="tplBody" ref={area} className="ui-input ui-textarea code-area" rows={12} dir="rtl" value={tpl.body_html} onChange={(e) => edit({ body_html: e.target.value })} />
                  <div className="var-chips">
                    <span>إدراج متغير:</span>
                    {VARS.filter((v) => !v.only || v.only.includes(tpl.kind)).map((v) => (
                      <button key={v.key} type="button" className="var-chip" onClick={() => insert(v.key)} title={`{{${v.key}}}`}>
                        {v.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="mail-preview">
                <div className="mail-preview-head">
                  <span className="avatar">د</span>
                  <span><strong>دسمان</strong><small dir="ltr">dasman@the-luxury-club.com</small></span>
                </div>
                <div className="mail-preview-subject">{fillSample(tpl.subject)}</div>
                <div className="mail-preview-body" dangerouslySetInnerHTML={{ __html: fillSample(tpl.body_html) }} />
                <p className="ui-hint">المعاينة ببيانات تجريبية.{tpl.kind === 'activity_new' && ' صورة النشاط تظهر أعلى الرسالة تلقائيًا.'}</p>
              </div>
            )}

            <div className="tpl-actions">
              {dirty(tpl) && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => saved && setList((l) => l.map((t) => (t.kind === current ? saved : t)))}>
                  <Icon name="undo" />
                  تراجع
                </button>
              )}
              <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={busy || !dirty(tpl)}>
                {busy ? <Spinner small /> : <><Icon name="check" />حفظ القالب</>}
              </button>
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}

function Sender({ settings }: { settings: Tables<'app_settings'> }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ sender_name: settings.sender_name, reply_to: settings.reply_to, notify_email: settings.notify_email, whatsapp: settings.whatsapp_group_url ?? '' });
  const [busy, setBusy] = useState(false);
  const changed = form.sender_name !== settings.sender_name || form.reply_to !== settings.reply_to || form.notify_email !== settings.notify_email || form.whatsapp !== (settings.whatsapp_group_url ?? '');
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const save = async () => {
    if (!form.sender_name.trim()) return toast('اكتب اسم المرسل.', 'error');
    if (form.reply_to && !email.test(form.reply_to.trim())) return toast('بريد «الرد على» غير صحيح.', 'error');
    if (form.notify_email.trim() && !email.test(form.notify_email.trim())) return toast('بريد تنبيهات الإدارة غير صحيح.', 'error');
    // The part after "?" only tells WhatsApp how the link was shared.
    const whatsapp = form.whatsapp.trim().split('?')[0];
    if (whatsapp && !/^https:\/\/chat\.whatsapp\.com\/[\w-]+\/?$/.test(whatsapp)) return toast('رابط المجموعة يبدأ بـ https://chat.whatsapp.com/', 'error');
    setBusy(true);
    const { error } = await supabase
      .from('app_settings')
      .update({ sender_name: form.sender_name.trim(), reply_to: form.reply_to.trim(), notify_email: form.notify_email.trim().toLowerCase(), whatsapp_group_url: whatsapp })
      .eq('id', 1);
    setBusy(false);
    if (error) return toast('تعذّر الحفظ.', 'error');
    setForm((f) => ({ ...f, whatsapp }));
    toast('تم حفظ بيانات المرسل.');
    queryClient.invalidateQueries({ queryKey: ['admin', 'settings'] });
  };

  return (
    <motion.section className="surface sender" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
      <h2 className="surface-title"><Icon name="mail" />المرسل</h2>
      <div className="ui-grid">
        <TextField label="اسم المرسل" icon="user" value={form.sender_name} onChange={(e) => setForm({ ...form, sender_name: e.target.value })} hint="يظهر للأعضاء في صندوق الوارد." />
        <TextField label="الرد على" icon="send" type="email" dir="ltr" value={form.reply_to} onChange={(e) => setForm({ ...form, reply_to: e.target.value })} hint="عندما يرد العضو تصل الرسالة إلى هذا البريد." />
        <TextField label="بريد الإرسال" icon="lock" full dir="ltr" value={settings.sender_email} disabled readOnly hint="موثّق في Brevo على دومين الموقع، وتغييره يحتاج توثيق دومين جديد." />
        <TextField
          label="بريد تنبيهات الإدارة"
          icon="bell"
          full
          type="email"
          dir="ltr"
          value={form.notify_email}
          onChange={(e) => setForm({ ...form, notify_email: e.target.value })}
          hint="يصله بريد مع كل دفعة جديدة وكل تسجيل في نشاط أو طلب سفير. اتركه فارغًا لإيقاف التنبيهات."
        />
        <TextField
          label="رابط مجموعة الواتساب"
          icon="whatsapp"
          full
          type="url"
          dir="ltr"
          value={form.whatsapp}
          onChange={(e) => setForm({ ...form, whatsapp: e.target.value })}
          placeholder="https://chat.whatsapp.com/…"
          hint="يُستخدم في زر «دعوة الواتساب» عند كتابة رسالة، ومنه يُنشأ الباركود. لو أعدت تعيين الرابط من واتساب، حدّثه هنا."
        />
      </div>
      <div className="tpl-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={busy || !changed}>
          {busy ? <Spinner small /> : <><Icon name="check" />حفظ</>}
        </button>
      </div>
    </motion.section>
  );
}

const PRESETS = [7, 14, 30, 365];

function Membership({ settings }: { settings: Tables<'app_settings'> }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [days, setDays] = useState(String(settings.new_member_days));
  const [remind, setRemind] = useState(String(settings.reminder_days));
  const [busy, setBusy] = useState(false);
  const d = Number(days);
  const r = Number(remind);
  const valid = Number.isInteger(d) && d >= 1 && d <= 3650 && Number.isInteger(r) && r >= 1 && r <= 365;
  const changed = d !== settings.new_member_days || r !== settings.reminder_days;
  const label = (n: number) => (n === 365 ? 'سنة' : n === 30 ? 'شهر' : `${n} يوم`);

  const save = async () => {
    if (!valid) return toast('اكتب أرقامًا صحيحة.', 'error');
    if (r >= d) return toast('التذكير يجب أن يكون أقل من مدة العضوية.', 'error');
    setBusy(true);
    const { error } = await supabase.from('app_settings').update({ new_member_days: d, reminder_days: r }).eq('id', 1);
    setBusy(false);
    if (error) return toast('تعذّر الحفظ.', 'error');
    toast('تم حفظ إعدادات العضوية.');
    queryClient.invalidateQueries({ queryKey: ['admin', 'settings'] });
  };

  return (
    <motion.section className="surface sender" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
      <h2 className="surface-title"><Icon name="calendar" />مدة العضوية للمسجلين الجدد</h2>
      <p className="surface-lead">تبدأ العضوية يوم التسجيل وتنتهي بعد هذه المدة. التغيير يسري على المسجلين من الآن فقط، ولا تتغير تواريخ الأعضاء الحاليين.</p>
      <div className="presets" role="group" aria-label="مدد سريعة">
        {PRESETS.map((p) => (
          <button key={p} type="button" className={d === p ? 'preset is-on' : 'preset'} onClick={() => setDays(String(p))}>
            {label(p)}
          </button>
        ))}
      </div>
      <div className="ui-grid">
        <TextField label="مدة العضوية (أيام)" icon="calendar" type="number" min={1} max={3650} dir="ltr" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
        <TextField
          label="رسالة التذكير قبل الانتهاء بـ (أيام)"
          icon="bell"
          type="number"
          min={1}
          max={365}
          dir="ltr"
          inputMode="numeric"
          value={remind}
          onChange={(e) => setRemind(e.target.value)}
          hint="لا تُرسل لعضوية بدأت داخل مدة التذكير."
        />
      </div>
      {settings.payments_open ? (
        <div className="adm-note">
          <Icon name="info" />
          <span>الدفع مفتوح للأعضاء، فلا توجد مدة مجانية: عضوية المسجل الجديد تبدأ مع أول دفعة. المدة هنا لا تُستخدم الآن.</span>
        </div>
      ) : d < 365 && (
        <div className="adm-note">
          <Icon name="info" />
          <span>بعد انتهاء المدة تصبح العضوية «منتهية» وتختفي الكوبونات. إلى أن يُفتح الدفع للأعضاء يكون التجديد يدويًا من ملف العضو.</span>
        </div>
      )}
      <div className="tpl-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={busy || !changed || !valid}>
          {busy ? <Spinner small /> : <><Icon name="check" />حفظ</>}
        </button>
      </div>
    </motion.section>
  );
}

/** "7، 3, 1" → [7, 3, 1] (Arabic or Latin commas); null when something isn't a whole number in range. */
function parseDays(text: string, max: number) {
  const parts = text.split(/[,،\s]+/).filter(Boolean).map(Number);
  return parts.every((x) => Number.isInteger(x) && x >= 0 && x <= max) ? [...new Set(parts)].sort((a, b) => b - a) : null;
}

function PaymentSettings({ settings }: { settings: Tables<'app_settings'> }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const initial = {
    annual: String(settings.price_annual),
    monthly: String(settings.price_monthly),
    grace: String(settings.grace_days),
    before: settings.pay_remind_before.join('، '),
    after: settings.pay_remind_after.join('، '),
  };
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value });
  const changed = (Object.keys(form) as (keyof typeof form)[]).some((k) => form[k] !== initial[k]);

  const save = async () => {
    const annual = Number(form.annual), monthly = Number(form.monthly), grace = Number(form.grace);
    const before = parseDays(form.before, 27);
    const after = parseDays(form.after, 60);
    if (!(annual > 0) || !(monthly > 0)) return toast('اكتب أسعارًا صحيحة.', 'error');
    if (!form.grace.trim() || !Number.isInteger(grace) || grace < 0 || grace > 60) return toast('المهلة من 0 إلى 60 يومًا.', 'error');
    if (!before?.length) return toast('اكتب أيام التذكير قبل الموعد، من 0 إلى 27.', 'error');
    if (!after || after.some((x) => x < 1 || x > grace)) return toast('أيام التذكير بعد الموعد يجب أن تكون داخل المهلة.', 'error');
    setBusy(true);
    const { error } = await supabase.from('app_settings')
      .update({ price_annual: annual, price_monthly: monthly, grace_days: grace, pay_remind_before: before, pay_remind_after: after.reverse() }).eq('id', 1);
    setBusy(false);
    if (error) return toast('تعذّر الحفظ.', 'error');
    toast('تم حفظ إعدادات الدفع.');
    queryClient.invalidateQueries({ queryKey: ['admin'] });
  };

  return (
    <motion.section className="surface sender" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
      <h2 className="surface-title"><Icon name="wallet" />الأسعار والأقساط</h2>
      <p className="surface-lead">{settings.payments_open ? 'الدفع مفتوح للأعضاء.' : 'الدفع مقفول للأعضاء حاليًا.'} السعر الجديد يسري على الاشتراكات الجديدة فقط، والأقساط القائمة تبقى بقيمتها.</p>
      <div className="ui-grid">
        <TextField label="سعر السنة (ريال)" icon="wallet" type="number" min={1} dir="ltr" inputMode="decimal" value={form.annual} onChange={set('annual')} hint="شامل الضريبة. غيّره في صفحة الشروط أيضًا." />
        <TextField label="القسط الشهري (ريال)" icon="calendar" type="number" min={1} dir="ltr" inputMode="decimal" value={form.monthly} onChange={set('monthly')} hint="12 قسطًا، شامل الضريبة." />
        <TextField label="المهلة بعد الموعد (أيام)" icon="clock" full type="number" min={0} max={60} dir="ltr" inputMode="numeric" value={form.grace} onChange={set('grace')} hint="بعدها تتوقف العضوية، وتعود تلقائيًا عند الدفع." />
        <TextField label="التذكير قبل الموعد (أيام)" icon="bell" dir="ltr" value={form.before} onChange={set('before')} hint="0 يعني يوم القسط نفسه." />
        <TextField label="التذكير بعد الموعد (أيام)" icon="bell" dir="ltr" value={form.after} onChange={set('after')} hint="خلال المهلة. ويصل بريد عند الإيقاف." />
      </div>
      <div className="tpl-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={busy || !changed}>
          {busy ? <Spinner small /> : <><Icon name="check" />حفظ</>}
        </button>
      </div>
    </motion.section>
  );
}
