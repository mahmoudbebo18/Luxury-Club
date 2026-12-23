// "My subscription": choose how to pay for the year, or follow and pay the monthly installments.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'motion/react';
import { useT } from '../../i18n';
import { useAuth } from '../../auth/AuthProvider';
import { Icon } from '../../components/Icon';
import { Alert, Checkbox } from '../../components/Field';
import { ErrorState, Skeleton } from '../../components/States';
import { PageLoader, Spinner } from '../../components/PageLoader';
import { Badge } from '../../components/StatusBadge';
import { daysLeft, formatDate, formatMoney, statusOf } from '../../lib/format';
import { lastGraceDay, nextDue, payInstallment, payPlan, useMyBilling, usePaymentOptions } from '../../lib/billing';

const MONTHS = 12;

export default function Billing() {
  const { t, lang } = useT();
  const { profile } = useAuth();
  const options = usePaymentOptions();
  const billing = useMyBilling();
  const [plan, setPlan] = useState<'annual' | 'monthly'>('annual');
  const [agree, setAgree] = useState(false);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  if (!profile || options.isLoading || billing.isLoading) return <PageLoader />;
  if (!options.data || !billing.data) {
    return (
      <div className="container page">
        <ErrorState message={t('common.error')} onRetry={() => { options.refetch(); billing.refetch(); }} retryLabel={t('common.retry')} />
      </div>
    );
  }

  const o = options.data;
  const { subscription, installments, orders } = billing.data;
  const status = statusOf(profile);
  const due = nextDue(installments);
  // A paid year can be renewed in its last 30 days; a trial can be replaced at any time.
  const canBuy = !due && status !== 'suspended' && (profile.is_trial || status !== 'active' || daysLeft(profile.expires_at) <= 30);
  const paidCount = installments.filter((i) => i.status === 'paid').length;
  const suffix = lang === 'en' ? '-en' : '';

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setFailed(false);
    try {
      await fn();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };
  const buy = () => {
    if (!agree) return setMissing(true);
    run(() => payPlan(plan, lang));
  };

  const agreeText = t(plan === 'monthly' ? 'bill.agreeMonthly' : 'bill.agree', { terms: '\u0001', refund: '\u0002' })
    .split(/([\u0001\u0002])/)
    .map((part, i) =>
      part === '\u0001' ? <a key={i} href={`/terms${suffix}`} target="_blank" rel="noopener">{t('bill.terms')}</a>
      : part === '\u0002' ? <a key={i} href={`/refund${suffix}`} target="_blank" rel="noopener">{t('bill.refund')}</a>
      : part,
    );

  return (
    <div className="container page billing">
      <header className="page-head bill-head">
        <Link className="adm-crumb" to="/account"><Icon name="arrow" className="icon-back" />{t('nav.account')}</Link>
        <h1>{t('bill.title')}</h1>
        <p>{t(canBuy ? 'bill.lead' : 'bill.leadActive')}</p>
      </header>

      {failed && <Alert tone="error">{t('bill.failed')}</Alert>}

      {due && (
        <motion.section className={`surface bill-due ${due.days < 0 ? 'is-late' : ''}`} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
          <div>
            <span className="bill-due-label">
              {status === 'unpaid' ? t('bill.stopped') : due.days < 0 ? t('bill.late') : due.days === 0 ? t('bill.today') : t('bill.next')}
            </span>
            <strong><span className="num">{formatMoney(due.amount)}</span> {t('common.sar')}</strong>
            <p>
              {due.count > 1 ? t('bill.countDue', { n: due.count }) : t('bill.dueOn', { date: formatDate(due.date, lang) })}
              {status !== 'unpaid' && due.days < 0 && <> · {t('bill.graceUntil', { date: formatDate(lastGraceDay(due.date, o.grace_days), lang) })}</>}
            </p>
          </div>
          {o.can_pay ? (
            <button type="button" className="btn btn-gold btn-lg" disabled={busy} onClick={() => run(() => payInstallment(lang))}>
              {busy ? <><Spinner small /> {t('bill.redirecting')}</> : <><Icon name="lock" /> {t('bill.payNow')}</>}
            </button>
          ) : <p className="muted">{t('bill.soon')}</p>}
        </motion.section>
      )}

      {canBuy && (o.can_pay ? (
        <motion.section className="surface" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
          <h2 className="surface-title"><Icon name="wallet" />{t('bill.choose')}</h2>
          <div className="bill-plans" role="radiogroup" aria-label={t('bill.choose')}>
            {(['annual', 'monthly'] as const).map((p) => (
              <label key={p} className={plan === p ? 'bill-plan is-on' : 'bill-plan'}>
                <input type="radio" name="plan" value={p} checked={plan === p} onChange={() => setPlan(p)} />
                <span className="bill-plan-name">{t(`bill.${p}`)}</span>
                <span className="bill-plan-price">
                  <b className="num">{formatMoney(p === 'annual' ? o.price_annual : o.price_monthly)}</b> {t('common.sar')}
                  {p === 'monthly' && <small>{t('bill.perMonth')}</small>}
                </span>
                <span className="bill-plan-note">
                  {p === 'annual' ? t('bill.annualNote') : t('bill.monthlyNote', { n: MONTHS, total: formatMoney(Number(o.price_monthly) * MONTHS) })}
                </span>
              </label>
            ))}
          </div>
          <ul className="bill-facts">
            <li><Icon name="check" />{t('bill.fact1')}</li>
            {plan === 'monthly' && <li><Icon name="check" />{t('bill.fact2', { days: o.grace_days })}</li>}
            <li><Icon name="check" />{t('bill.fact3')}</li>
          </ul>
          <Checkbox checked={agree} onChange={(e) => { setAgree(e.target.checked); setMissing(false); }} error={missing ? t('bill.agreeFirst') : undefined}>
            {agreeText}
          </Checkbox>
          <button type="button" className="btn btn-gold btn-lg btn-block bill-pay" disabled={busy} onClick={buy}>
            {busy ? <><Spinner small /> {t('bill.redirecting')}</> : <><Icon name="lock" /> {t('bill.pay', { total: formatMoney(plan === 'annual' ? o.price_annual : o.price_monthly) })}</>}
          </button>
          <p className="bill-secure"><Icon name="shield" /> {t('bill.secure')}</p>
        </motion.section>
      ) : <Alert tone="info">{t('bill.soon')}</Alert>)}

      {subscription && (
        <section className="surface">
          <div className="surface-head">
            <h2><Icon name="calendar" />{t('bill.plan')}</h2>
            <Badge tone="gold">{t(`bill.${subscription.plan}`)}</Badge>
          </div>
          <p className="muted">{t('bill.period', { from: formatDate(subscription.starts_at, lang), to: formatDate(subscription.ends_at, lang) })}</p>
          {installments.length > 0 && (
            <>
              <div className="bar bill-bar"><span className="is-active" style={{ width: `${(paidCount / installments.length) * 100}%` }} /></div>
              <p className="muted">{t('bill.progress', { n: paidCount, total: installments.length })}</p>
              <ol className="bill-list">
                {installments.map((i) => (
                  <li key={i.no} className={`is-${i.status}`}>
                    <span className="bill-no">{i.status === 'paid' ? <Icon name="check" /> : i.no}</span>
                    <span>{formatDate(i.due_date, lang)}</span>
                    <b>{formatMoney(i.amount)} {t('common.sar')}</b>
                    <small>{t(i.status === 'paid' ? 'bill.isPaid' : 'bill.isPending')}</small>
                  </li>
                ))}
              </ol>
            </>
          )}
        </section>
      )}

      <section className="surface">
        <h2 className="surface-title"><Icon name="history" />{t('bill.history')}</h2>
        {billing.isFetching && !orders.length ? <Skeleton rows={1} /> : !orders.length ? <p className="muted">{t('bill.noHistory')}</p> : (
          <ul className="bill-orders">
            {orders.map((x) => (
              <li key={x.id}>
                <span>
                  <strong>{x.kind === 'installment' ? t('bill.oInstallment', { n: x.installments }) : t(`bill.${x.plan}`)}</strong>
                  <small className="mono" dir="ltr">{x.order_no}</small>
                </span>
                <span>{formatDate(x.paid_at, lang)}</span>
                <b>{formatMoney(x.total)} {t('common.sar')}</b>
                {x.status === 'refunded' && <Badge tone="suspended">{t('bill.refunded')}</Badge>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
