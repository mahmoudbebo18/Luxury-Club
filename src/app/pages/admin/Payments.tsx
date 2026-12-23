// Payments: totals, monthly members to follow up (oldest unpaid installment first), and every order.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { supabase } from '../../../lib/supabase';
import { AdminTitle, Pager, StatCard } from './AdminLayout';
import { METHOD, money, orderLabel, RecordPaymentModal, useBillingActions, type AdminOrder, type DueInstallment } from './BillingTools';
import { Icon } from '../../components/Icon';
import { Dropdown } from '../../components/Dropdown';
import { Tabs } from '../../components/Tabs';
import { Badge, type Tone } from '../../components/StatusBadge';
import { EmptyState, ErrorState, Skeleton } from '../../components/States';
import { Spinner } from '../../components/PageLoader';
import { useToast } from '../../components/Toast';
import { endOfDayRiyadh, formatDate, formatDateTime, formatMoney, isoDay, startOfDayRiyadh } from '../../lib/format';
import { exportExcel } from '../../lib/excel';

const PAGE = 50;
const STATUS: Record<string, { label: string; tone: Tone }> = {
  paid: { label: 'مدفوع', tone: 'active' },
  pending: { label: 'لم يكتمل', tone: 'expired' },
  refunded: { label: 'مسترجع', tone: 'suspended' },
};
type Stats = { month_total: number; all_total: number; late_count: number; late_total: number; stopped: number; monthly_members: number; annual_members: number };

export default function Payments() {
  const [tab, setTab] = useState<'follow' | 'orders'>('follow');
  const stats = useQuery({
    queryKey: ['admin', 'billing-stats'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_billing_stats');
      if (error) throw error;
      return data as unknown as Stats;
    },
  });
  const s = stats.data;
  return (
    <>
      <AdminTitle title="المدفوعات" lead="الاشتراكات والأقساط والمتأخرون. تُحدَّث تلقائيًا من ماي فاتورة." />
      {s && (
        <div className="stats">
          <StatCard icon="wallet" tone="gold" label="محصّل هذا الشهر" value={<>{formatMoney(s.month_total)} <small>ريال</small></>} foot={<>الإجمالي {formatMoney(s.all_total)} ريال</>} />
          <StatCard icon="alert" tone="amber" label="أعضاء عليهم متأخر" value={s.late_count} foot={<>{formatMoney(s.late_total)} ريال</>} />
          <StatCard icon="lock" tone="red" label="موقوفون لعدم الدفع" value={s.stopped} to="/admin/members?status=unpaid" />
          <StatCard icon="users" tone="green" label="مشتركون" value={s.monthly_members + s.annual_members} foot={<>{s.annual_members} سنوي · {s.monthly_members} أقساط</>} />
        </div>
      )}
      <div className="settings-tabs">
        <Tabs value={tab} onChange={setTab} tabs={[{ value: 'follow', label: 'متابعة الأقساط', icon: 'calendar' }, { value: 'orders', label: 'كل المدفوعات', icon: 'history' }]} />
      </div>
      {tab === 'follow' ? <FollowUp /> : <Orders />}
    </>
  );
}

function FollowUp() {
  const actions = useBillingActions();
  const [page, setPage] = useState(0);
  const [record, setRecord] = useState<DueInstallment | null>(null);
  const list = useQuery({
    queryKey: ['admin', 'due-installments', page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data, error, count } = await supabase.from('admin_installments').select('*', { count: 'exact' }).order('due_date').range(page * PAGE, page * PAGE + PAGE - 1);
      if (error) throw error;
      return { rows: data, count: count ?? 0 };
    },
  });
  if (list.isLoading) return <Skeleton rows={5} height={56} />;
  if (list.isError || !list.data) return <ErrorState message="تعذّر تحميل الأقساط." onRetry={() => list.refetch()} />;
  if (!list.data.rows.length) return <div className="surface"><EmptyState icon="calendar" title="لا توجد أقساط قادمة">يظهر هنا القسط القادم لكل مشترك بالأقساط، والمتأخرون أولًا.</EmptyState></div>;
  return (
    <div className="table-card">
      <table className="dtable">
        <thead><tr><th>العضو</th><th>القسط</th><th>الموعد</th><th>الحالة</th><th /></tr></thead>
        <tbody>
          {list.data.rows.map((r) => {
            const late = r.days_late ?? 0;
            return (
              <tr key={r.id}>
                <td className="cell-title"><Link className="cell-strong" to={`/admin/members/${r.member_id}`}>{r.member_name}</Link><small className="cell-sub mono" dir="ltr">{r.member_label}</small></td>
                <td data-label="القسط">{money(r.amount)}<small className="cell-sub">{r.period_no} من 12</small></td>
                <td data-label="الموعد">{formatDate(r.due_date)}</td>
                <td data-label="الحالة">
                  {r.member_status === 'unpaid' ? <Badge tone="suspended">متوقف، متأخر {late} يوم</Badge>
                    : late > 0 ? <Badge tone="expired">في المهلة، متأخر {late} يوم</Badge>
                    : late === 0 ? <Badge tone="gold">موعده اليوم</Badge>
                    : <Badge>بعد {-late} يوم</Badge>}
                </td>
                <td className="cell-actions">
                  <button type="button" className="btn btn-ghost btn-xs" onClick={() => actions.copyLink(r.pay_token!)}><Icon name="copy" />الرابط</button>
                  <button type="button" className="btn btn-ghost btn-xs" onClick={() => actions.remind(r.id!)} disabled={actions.busy === r.id}>{actions.busy === r.id ? <Spinner small /> : <Icon name="bell" />}تذكير</button>
                  <button type="button" className="btn btn-ghost btn-xs" onClick={() => setRecord(r)}><Icon name="wallet" />تسجيل دفعة</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <Pager page={page} pageSize={PAGE} total={list.data.count} onPage={setPage} />
      <RecordPaymentModal open={!!record} onClose={() => setRecord(null)} member={{ id: record?.member_id ?? '', name: record?.member_name ?? '' }} hasOpenPlan />
    </div>
  );
}

function Orders() {
  const toast = useToast();
  const actions = useBillingActions();
  const [status, setStatus] = useState('paid');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);

  const query = (count?: 'exact') => {
    let q = supabase.from('admin_orders').select('*', count ? { count } : undefined);
    q = status ? q.eq('status', status) : q.neq('status', 'cancelled');
    if (from) q = q.gte('created_at', startOfDayRiyadh(from));
    if (to) q = q.lte('created_at', endOfDayRiyadh(to));
    return q.order('created_at', { ascending: false });
  };
  const list = useQuery({
    queryKey: ['admin', 'orders', status, from, to, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data, error, count } = await query('exact').range(page * PAGE, page * PAGE + PAGE - 1);
      if (error) throw error;
      return { rows: data as AdminOrder[], count: count ?? 0 };
    },
  });

  const exportAll = async () => {
    setExporting(true);
    try {
      const rows: AdminOrder[] = [];
      for (let start = 0; ; start += 1000) {
        const { data, error } = await query().range(start, start + 999);
        if (error) throw error;
        rows.push(...(data as AdminOrder[]));
        if (data.length < 1000) break;
      }
      await exportExcel(`dasman-payments-${isoDay(new Date().toISOString())}`, 'المدفوعات', rows.map((o) => ({
        'رقم الطلب': o.order_no ?? '',
        العضو: o.member_name ?? '',
        'رقم العضوية': o.member_label ?? '',
        البريد: o.member_email ?? '',
        النوع: orderLabel(o),
        'المبلغ (ريال)': Number(o.total),
        الحالة: STATUS[o.status!]?.label ?? '',
        الطريقة: o.method ? METHOD[o.method] : '',
        'تاريخ الدفع': o.paid_at ? formatDateTime(o.paid_at) : '',
        'رقم الدفع في ماي فاتورة': o.mf_payment_id ?? '',
        ملاحظات: o.notes ?? '',
      })));
    } catch {
      toast('تعذّر التصدير، حاول مرة أخرى.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const rows = list.data?.rows ?? [];
  return (
    <>
      <div className="toolbar">
        <Dropdown label="الحالة" icon="filter" placeholder="الكل" value={status} onChange={(v) => { setStatus(v); setPage(0); }}
          options={[{ value: 'paid', label: 'مدفوع' }, { value: 'pending', label: 'لم يكتمل' }, { value: 'refunded', label: 'مسترجع' }, { value: '', label: 'الكل' }]} />
        <label className="date-pill"><span>من</span><input type="date" dir="ltr" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setPage(0); }} /></label>
        <label className="date-pill"><span>إلى</span><input type="date" dir="ltr" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setPage(0); }} /></label>
        <button type="button" className="btn btn-ghost btn-sm" onClick={exportAll} disabled={exporting || !list.data?.count}>{exporting ? <Spinner small /> : <Icon name="download" />}تصدير Excel</button>
      </div>
      {list.isLoading ? <Skeleton rows={5} height={56} /> : list.isError ? <ErrorState message="تعذّر تحميل المدفوعات." onRetry={() => list.refetch()} /> : !rows.length ? (
        <div className="surface"><EmptyState icon="wallet" title="لا توجد مدفوعات">تظهر هنا كل دفعة فور تأكيدها.</EmptyState></div>
      ) : (
        <div className="table-card">
          <table className="dtable">
            <thead><tr><th>العضو</th><th>النوع</th><th>المبلغ</th><th>الحالة</th><th>التاريخ</th><th /></tr></thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.id}>
                  <td className="cell-title">{o.member_id ? <Link className="cell-strong" to={`/admin/members/${o.member_id}`}>{o.member_name}</Link> : 'عضو محذوف'}<small className="cell-sub mono" dir="ltr">{o.order_no}</small></td>
                  <td data-label="النوع">{orderLabel(o)}{o.notes && <small className="cell-sub order-note">{o.notes}</small>}</td>
                  <td data-label="المبلغ">{money(o.total)}</td>
                  <td data-label="الحالة"><Badge tone={STATUS[o.status!]?.tone}>{STATUS[o.status!]?.label}</Badge>{o.method && <small className="cell-sub">{METHOD[o.method]}</small>}</td>
                  <td data-label="التاريخ">{formatDateTime(o.paid_at ?? o.created_at)}</td>
                  <td className="cell-actions">
                    {o.status === 'paid' && <button type="button" className="btn btn-ghost btn-xs btn-danger-text" onClick={() => actions.refund(o)} disabled={actions.busy === o.id}>{actions.busy === o.id ? <Spinner small /> : <Icon name="undo" />}استرجاع</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager page={page} pageSize={PAGE} total={list.data?.count ?? 0} onPage={setPage} />
        </div>
      )}
    </>
  );
}
