import { statusTone, type MembershipStatus } from '../lib/format';

const AR: Record<MembershipStatus, string> = { active: 'سارية', expired: 'منتهية', suspended: 'موقوفة', pending: 'بانتظار الدفع', unpaid: 'موقوفة: قسط متأخر' };

export type Tone = 'neutral' | 'active' | 'expired' | 'suspended' | 'gold';

export function StatusBadge({ status, label }: { status: MembershipStatus; label?: string }) {
  return <span className={`badge badge--${statusTone(status)}`}>{label ?? AR[status]}</span>;
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: React.ReactNode }) {
  return <span className={`badge badge--${tone}`}>{children}</span>;
}
