// Shared by the payments page and the member page: record a cash / bank payment, copy a pay link,
// send a reminder, mark a refund, cancel a plan.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../../lib/supabase';
import { adminError } from './memberFilter';
import { Icon } from '../../components/Icon';
import { Modal, useConfirm } from '../../components/Modal';
import { Alert, SelectField, TextField } from '../../components/Field';
import { Spinner } from '../../components/PageLoader';
import { useToast } from '../../components/Toast';
import { formatMoney } from '../../lib/format';
import type { Tables } from '../../types/database';

export type AdminOrder = Tables<'admin_orders'>;
export type DueInstallment = Tables<'admin_installments'>;

export const METHOD: Record<string, string> = { myfatoorah: 'ماي فاتورة', bank_transfer: 'تحويل بنكي', cash: 'كاش' };
export const orderLabel = (o: Pick<AdminOrder, 'kind' | 'plan' | 'installments'>) =>
  o.kind === 'installment' ? (Number(o.installments) > 1 ? `${o.installments} أقساط` : 'قسط شهري') : o.plan === 'monthly' ? 'اشتراك بالأقساط (القسط الأول)' : 'سنة كاملة';

export function useBillingActions() {
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (key: string, fn: () => PromiseLike<{ error: unknown }>, ok: string) => {
    setBusy(key);
    const { error } = await fn();
    setBusy(null);
    if (error) toast(adminError(error), 'error');
    else {
      toast(ok);
      queryClient.invalidateQueries({ queryKey: ['admin'] });
    }
  };

  return {
    busy,
    copyLink: async (token: string) => {
      try {
        await navigator.clipboard.writeText(`${location.origin}/pay/${token}`);
        toast('تم نسخ رابط الدفع.');
      } catch {
        toast('تعذّر النسخ.', 'error');
      }
    },
    remind: (id: string) => run(id, () => supabase.rpc('admin_remind_installment', { p_installment: id }), 'سيصل التذكير خلال دقائق.'),
    refund: async (o: AdminOrder) => {
      const ok = await confirm({
        title: 'تسجيل استرجاع',
        message: o.kind === 'new'
          ? `نفّذ الاسترجاع أولًا من بوابة ماي فاتورة، ثم سجّله هنا. تنتهي عضوية ${o.member_name ?? ''} الآن وتُلغى أقساطه المتبقية.`
          : 'نفّذ الاسترجاع أولًا من بوابة ماي فاتورة، ثم سجّله هنا. يعود القسط غير مدفوع.',
        confirm: 'تم الاسترجاع، سجّله',
        danger: true,
      });
      if (ok) run(o.id!, () => supabase.rpc('admin_mark_refunded', { p_order: o.id! }), 'تم تسجيل الاسترجاع.');
    },
    cancelPlan: async (id: string, endNow: boolean) => {
      const ok = await confirm({
        title: 'إلغاء الاشتراك؟',
        message: endNow ? 'تنتهي العضوية الآن وتُلغى الأقساط المتبقية.' : 'تُلغى الأقساط المتبقية، وتبقى العضوية حتى نهاية المدة المدفوعة.',
        confirm: 'إلغاء الاشتراك',
        cancel: 'تراجع',
        danger: true,
      });
      if (ok) run(id, () => supabase.rpc('admin_cancel_subscription', { p_subscription: id, p_end_now: endNow }), 'تم إلغاء الاشتراك.');
    },
  };
}

/** Cash or bank transfer: the installments due now, or a new year for a member with no open plan. */
export function RecordPaymentModal({ open, onClose, member, hasOpenPlan }: { open: boolean; onClose: () => void; member: { id: string; name: string }; hasOpenPlan: boolean }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [plan, setPlan] = useState<'annual' | 'monthly'>('annual');
  const [method, setMethod] = useState('bank_transfer');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc('admin_record_payment', { p_member: member.id, p_plan: (hasOpenPlan ? null : plan) as string, p_method: method, p_note: note });
    setBusy(false);
    if (error) return setError(adminError(error));
    toast('سُجّلت الدفعة وتحدّثت العضوية.');
    setNote('');
    onClose();
    queryClient.invalidateQueries({ queryKey: ['admin'] });
  };

  return (
    <Modal
      open={open}
      icon="wallet"
      title="تسجيل دفعة"
      lead={member.name}
      onClose={onClose}
      footer={
        <div className="ui-modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>إلغاء</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>{busy ? <Spinner small /> : <><Icon name="check" />تسجيل</>}</button>
        </div>
      }
    >
      <div className="ui-grid">
        {hasOpenPlan ? (
          <div className="ui-field--full"><Alert tone="info">تُسجَّل الأقساط المستحقة حتى اليوم، أو القسط القادم إن لم يكن هناك مستحق.</Alert></div>
        ) : (
          <SelectField label="الاشتراك" icon="calendar" full value={plan} onChange={(e) => setPlan(e.target.value as typeof plan)}>
            <option value="annual">سنة كاملة</option>
            <option value="monthly">أقساط شهرية (القسط الأول)</option>
          </SelectField>
        )}
        <SelectField label="طريقة الدفع" icon="wallet" full value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="bank_transfer">تحويل بنكي</option>
          <option value="cash">كاش</option>
        </SelectField>
        <TextField label="ملاحظة" icon="file" full value={note} onChange={(e) => setNote(e.target.value)} hint="مثل رقم التحويل (اختياري)." />
        {error && <div className="ui-field--full"><Alert tone="error">{error}</Alert></div>}
      </div>
    </Modal>
  );
}

export const money = (v: number | string | null | undefined) => <><b>{formatMoney(v ?? 0)}</b> ريال</>;
