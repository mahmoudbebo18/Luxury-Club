// Membership payments: prices and whether this member may pay (payment_options), his plan and
// installments (my_billing), and opening the MyFatoorah page of an order.
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../auth/AuthProvider';
import type { Lang } from '../i18n';

export type PaymentOptions = { open: boolean; can_pay: boolean; price_annual: number; price_monthly: number; grace_days: number };
export type Installment = { no: number; due_date: string; amount: number; status: 'pending' | 'paid' | 'waived'; paid_at: string | null };
export type PaidOrder = {
  id: string; order_no: string; kind: 'new' | 'installment'; plan: 'annual' | 'monthly'; installments: number;
  total: number; status: 'paid' | 'refunded'; method: string | null; paid_at: string;
};
export type Billing = {
  subscription: { id: string; plan: 'annual' | 'monthly'; starts_at: string; ends_at: string } | null;
  installments: Installment[];
  orders: PaidOrder[];
};

export function usePaymentOptions() {
  const { session } = useAuth();
  return useQuery({
    queryKey: ['payment-options', session?.user.id],
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('payment_options');
      if (error) throw error;
      return data as unknown as PaymentOptions;
    },
  });
}

export function useMyBilling() {
  return useQuery({
    queryKey: ['my-billing'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_billing');
      if (error) throw error;
      return data as unknown as Billing;
    },
  });
}

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());

/** What a monthly member pays next: everything due by today, or the next installment. */
export function nextDue(installments: Installment[]) {
  const pending = installments.filter((i) => i.status === 'pending');
  if (!pending.length) return null;
  const due = pending.filter((i) => i.due_date <= today());
  const items = due.length ? due : pending.slice(0, 1);
  const days = Math.round((new Date(items[0].due_date).getTime() - new Date(today()).getTime()) / 86_400_000);
  return { amount: items.reduce((s, i) => s + Number(i.amount), 0), count: items.length, date: items[0].due_date, days };
}

/** Last day the membership still works when the installment of this date isn't paid. */
export function lastGraceDay(dueDate: string, graceDays: number) {
  return new Date(new Date(`${dueDate}T12:00:00+03:00`).getTime() + graceDays * 86_400_000).toISOString();
}

async function openPayment(orderId: string, lang: Lang) {
  const { data, error } = await supabase.functions.invoke('create-payment', { body: { order_id: orderId, origin: location.origin, lang } });
  if (error || !data?.url) throw error ?? new Error('no_url');
  location.assign(data.url as string);
}

export async function payPlan(plan: 'annual' | 'monthly', lang: Lang) {
  const { data, error } = await supabase.rpc('create_checkout', { p_plan: plan, p_agree: true });
  if (error) throw error;
  await openPayment((data as { id: string }).id, lang);
}

export async function payInstallment(lang: Lang) {
  const { data, error } = await supabase.rpc('pay_installment');
  if (error) throw error;
  await openPayment((data as { id: string }).id, lang);
}
