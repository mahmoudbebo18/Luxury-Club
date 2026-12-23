// MyFatoorah sends the payer back here (?paymentId=…&order=…) on success and on error, and /pay links
// that need no payment land here with ?state=…. The verify-payment function asks MyFatoorah for the
// real status; the page never trusts the URL. Works signed out (links opened from an email).
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../../lib/supabase';
import { useT } from '../../i18n';
import { Icon } from '../../components/Icon';
import { Spinner } from '../../components/PageLoader';

type Result = 'checking' | 'paid' | 'pending' | 'failed' | 'already' | 'invalid' | 'error';
const FROM_LINK: Record<string, Result> = { paid: 'already', invalid: 'invalid', closed: 'error', error: 'error' };

export default function PaymentResult() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const paymentId = params.get('paymentId') ?? params.get('Id');
  const orderId = params.get('order');
  const state = params.get('state');
  const [result, setResult] = useState<Result>(state ? FROM_LINK[state] ?? 'invalid' : 'checking');

  useEffect(() => {
    if (state) return;
    let stop = false;
    (async () => {
      // The bank may confirm a few seconds after the redirect: ask again before saying "pending".
      for (let i = 0; i < 4 && !stop; i++) {
        const { data, error } = await supabase.functions.invoke('verify-payment', { body: { payment_id: paymentId, order_id: orderId } });
        if (stop) return;
        const status = error ? 'pending' : (data?.status as Result);
        if (status !== 'pending' || i === 3) {
          setResult(status);
          if (status === 'paid') ['profile', 'my-billing', 'my-coupons'].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
          return;
        }
        await new Promise((r) => setTimeout(r, 3000));
      }
    })();
    return () => { stop = true; };
  }, [state, paymentId, orderId, queryClient]);

  if (result === 'checking') {
    return <div className="container page"><div className="surface pay-result"><Spinner /><p>{t('payres.checking')}</p></div></div>;
  }
  const ok = result === 'paid' || result === 'already';
  return (
    <div className="container page">
      <div className={`surface pay-result ${ok ? 'is-ok' : result === 'pending' ? 'is-wait' : 'is-fail'}`} role="status">
        <span className="pay-result-icon"><Icon name={ok ? 'check' : result === 'pending' ? 'clock' : 'alert'} /></span>
        <h1>{t(`payres.${result}`)}</h1>
        <p>{t(`payres.${result}Lead`)}</p>
        <Link className="btn btn-primary btn-lg" to={ok ? '/account' : '/account/billing'}>{t(ok ? 'payres.toCard' : result === 'pending' ? 'payres.toBilling' : 'payres.retry')}</Link>
      </div>
    </div>
  );
}
