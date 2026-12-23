-- Phase 2: MyFatoorah payments. A year is paid once (annual) or in 12 monthly installments, each
-- through a payment link. profiles.expires_at stays the end of the year; profiles.paid_until is the
-- moment a monthly member stops for a late installment (due date + grace), so stopping and coming
-- back need no scheduled job. Nothing is offered to members until app_settings.payments_open.

alter table public.app_settings
  add column payments_open      boolean not null default false,
  add column payments_test_ids  uuid[]  not null default '{}',               -- may pay while closed (testing)
  add column price_annual       numeric(10,2) not null default 1188 check (price_annual > 0),
  add column price_monthly      numeric(10,2) not null default 99   check (price_monthly > 0),
  add column grace_days         int not null default 10 check (grace_days between 0 and 60),
  add column pay_remind_before  int[] not null default '{7,3,1,0}',          -- days before the due date
  add column pay_remind_after   int[] not null default '{3,7,9}';            -- days after it, inside the grace

alter table public.profiles add column paid_until timestamptz;

-- ---------- tables ----------
create table public.subscriptions (
  id            uuid primary key default gen_random_uuid(),
  member_id     uuid not null references public.profiles(id) on delete cascade,
  plan          text not null check (plan in ('annual', 'monthly')),
  starts_at     timestamptz not null,
  ends_at       timestamptz not null,
  status        text not null default 'active' check (status in ('active', 'cancelled')),
  cancelled_at  timestamptz,
  created_at    timestamptz not null default now()
);
create index subscriptions_member_idx on public.subscriptions (member_id, created_at desc);

create sequence public.order_no_seq start 1;
create table public.orders (
  id             uuid primary key default gen_random_uuid(),
  order_no       text unique not null
                 default 'DS-' || to_char(now() at time zone 'Asia/Riyadh', 'YYYY') || '-' || lpad(nextval('public.order_no_seq')::text, 5, '0'),
  member_id      uuid references public.profiles(id) on delete set null,
  kind           text not null check (kind in ('new', 'installment')),
  plan           text not null check (plan in ('annual', 'monthly')),
  subscription_id uuid references public.subscriptions(id) on delete set null,
  installments   int not null default 0,                 -- how many installments this pays
  total          numeric(12,2) not null check (total > 0), -- VAT inclusive
  status         text not null default 'pending' check (status in ('pending', 'paid', 'cancelled', 'refunded')),
  method         text check (method in ('myfatoorah', 'bank_transfer', 'cash')),
  mf_invoice_id  text,
  mf_payment_id  text,
  payment_url    text,
  link_at        timestamptz,                            -- when payment_url was made
  terms_accepted_at timestamptz,
  paid_at        timestamptz,
  refunded_at    timestamptz,
  notes          text,
  created_by     uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now()
);
alter sequence public.order_no_seq owned by public.orders.order_no;
create index orders_member_idx on public.orders (member_id, created_at desc);
create index orders_status_idx on public.orders (status, created_at desc);
create index orders_subscription_idx on public.orders (subscription_id);

create table public.installments (
  id              uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.subscriptions(id) on delete cascade,
  member_id       uuid not null references public.profiles(id) on delete cascade,
  period_no       int not null check (period_no between 1 and 12),
  due_date        date not null,                         -- Riyadh day
  amount          numeric(10,2) not null,
  status          text not null default 'pending' check (status in ('pending', 'paid', 'waived')),
  order_id        uuid references public.orders(id) on delete set null,
  paid_at         timestamptz,
  pay_token       text unique not null default public.gen_code(32), -- /pay/<token>, sent by email
  notices         text[] not null default '{}',          -- reminders already queued
  unique (subscription_id, period_no)
);
create index installments_member_idx on public.installments (member_id, due_date);
create index installments_due_idx on public.installments (due_date) where status = 'pending';

-- Every webhook / status check as received, for audit and de-duplication.
create table public.payment_events (
  id           bigserial primary key,
  source       text not null,
  reference    text unique,
  order_id     uuid references public.orders(id) on delete set null,
  payload      jsonb not null,
  received_at  timestamptz not null default now()
);

alter table public.subscriptions  enable row level security;
alter table public.orders         enable row level security;
alter table public.installments   enable row level security;
alter table public.payment_events enable row level security;
revoke all on public.subscriptions, public.orders, public.installments, public.payment_events from anon, authenticated;
grant select on public.subscriptions, public.orders, public.installments, public.payment_events to authenticated;
grant all on public.subscriptions, public.orders, public.installments, public.payment_events to service_role;
grant usage, select on sequence public.order_no_seq, public.payment_events_id_seq to service_role;
-- Read only, even for admins: every change goes through a function below.
create policy "own or admin: read" on public.subscriptions for select to authenticated using (member_id = (select auth.uid()) or (select public.is_admin()));
create policy "own or admin: read" on public.orders        for select to authenticated using (member_id = (select auth.uid()) or (select public.is_admin()));
create policy "own or admin: read" on public.installments  for select to authenticated using (member_id = (select auth.uid()) or (select public.is_admin()));
create policy "admin: read"        on public.payment_events for select to authenticated using ((select public.is_admin()));

-- ---------- membership status ----------
-- pending: signed up after payments opened and never paid. unpaid: a late installment passed its grace.
create or replace function public.membership_status(p public.profiles) returns text
language sql stable set search_path = public as $$
  select case
    when not p.is_active               then 'suspended'
    when p.expires_at <= p.joined_at   then 'pending'
    when p.expires_at <= now()         then 'expired'
    when p.paid_until <= now()         then 'unpaid'
    else 'active' end;
$$;

-- From the end of the last grace day (Riyadh) of the oldest unpaid installment.
create or replace function public.refresh_paid_until(p_member uuid) returns void
language sql security definer set search_path = public as $$
  update public.profiles p set paid_until = (
    select (min(i.due_date) + (select grace_days from public.app_settings where id = 1) + 1)::timestamp at time zone 'Asia/Riyadh'
      from public.installments i join public.subscriptions s on s.id = i.subscription_id
     where i.member_id = p.id and i.status = 'pending' and s.status = 'active')
   where p.id = p_member;
$$;

create or replace function public.grace_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.refresh_paid_until(m) from (select distinct member_id m from public.installments where status = 'pending') x;
  return new;
end $$;
create trigger grace_changed after update of grace_days on public.app_settings
for each row when (old.grace_days is distinct from new.grace_days) execute function public.grace_changed();

create or replace function public.protect_profile_columns() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') and not public.is_admin() then
    new.id               := old.id;
    new.member_no        := old.member_no;
    new.member_code      := old.member_code;
    new.email            := old.email;
    new.role             := old.role;
    new.is_active        := old.is_active;
    new.is_trial         := old.is_trial;
    new.joined_at        := old.joined_at;
    new.expires_at       := old.expires_at;
    new.paid_until       := old.paid_until;
    new.created_at       := old.created_at;
    new.photo_url        := old.photo_url;
    new.is_ambassador    := old.is_ambassador;
    new.ambassador_since := old.ambassador_since;
    new.referral_code    := old.referral_code;
    new.referred_by      := old.referred_by;
  end if;
  return new;
end $$;

-- Once payments are open there is no free trial: the membership starts with the first payment.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  joined timestamptz := coalesce(nullif(meta->>'joined_at', '')::timestamptz, now());
  s public.app_settings;
  ref uuid := (select id from public.profiles
                where referral_code = upper(nullif(trim(meta->>'ref'), '')) and is_ambassador);
begin
  select * into s from public.app_settings where id = 1;
  insert into public.profiles (id, email, full_name, university, study_year, district, phone, notes,
                               joined_at, expires_at, is_trial, referred_by)
  values (new.id, new.email,
    coalesce(meta->>'full_name', ''), coalesce(meta->>'university', ''),
    coalesce(meta->>'study_year', ''), coalesce(meta->>'district', ''),
    coalesce(meta->>'phone', ''), nullif(meta->>'notes', ''),
    joined,
    case when s.payments_open then joined
         else coalesce(nullif(meta->>'expires_at', '')::timestamptz, joined + make_interval(days => coalesce(s.new_member_days, 365))) end,
    case when s.payments_open then false else coalesce(nullif(meta->>'trial', '')::boolean, true) end, ref);
  return new;
end $$;

create or replace function public.handle_user_updated() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email is distinct from old.email then
    update public.profiles set email = new.email where id = new.id;
  end if;
  if old.email_confirmed_at is null and new.email_confirmed_at is not null
     and coalesce(new.raw_user_meta_data->>'imported', '') <> 'true' then
    insert into public.email_queue (kind, member_id, to_email, to_name)
    select case when public.membership_status(p) = 'pending' then 'welcome_pending' else 'welcome' end, p.id, p.email, p.full_name
      from public.profiles p where p.id = new.id;
  end if;
  return new;
end $$;

-- ---------- member functions ----------
create or replace function public.can_pay(p_member uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select payments_open or coalesce(p_member = any (payments_test_ids), false) from public.app_settings where id = 1;
$$;

create or replace function public.payment_options() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('open', payments_open, 'can_pay', public.can_pay(auth.uid()), 'price_annual', price_annual,
                           'price_monthly', price_monthly, 'grace_days', grace_days)
    from public.app_settings where id = 1;
$$;

-- First payment of a year: the whole year, or installment 1 of 12. Prices come only from the settings.
create or replace function public.create_checkout(p_plan text, p_agree boolean) returns json
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  s public.app_settings;
  m public.profiles;
  o public.orders;
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not public.can_pay(uid) then raise exception 'payments_closed'; end if;
  if p_plan not in ('annual', 'monthly') then raise exception 'bad_plan'; end if;
  if p_agree is not true then raise exception 'terms_required'; end if;
  select * into s from public.app_settings where id = 1;
  select * into m from public.profiles where id = uid and role = 'member' for update;
  if not found or not m.is_active then raise exception 'forbidden' using errcode = '42501'; end if;
  if exists (select 1 from public.installments i join public.subscriptions b on b.id = i.subscription_id
              where i.member_id = uid and i.status = 'pending' and b.status = 'active') then
    raise exception 'installments_open'; end if;
  -- A running paid year can be renewed in its last 30 days.
  if not m.is_trial and m.expires_at > now() + interval '30 days' then raise exception 'already_active'; end if;

  update public.orders set status = 'cancelled' where member_id = uid and kind = 'new' and status = 'pending';
  insert into public.orders (member_id, kind, plan, installments, total, terms_accepted_at, created_by)
  values (uid, 'new', p_plan, case p_plan when 'monthly' then 1 else 0 end,
          case p_plan when 'monthly' then s.price_monthly else s.price_annual end, now(), uid)
  returning * into o;
  return json_build_object('id', o.id, 'order_no', o.order_no, 'total', o.total);
end $$;

-- One order for everything due today (or the next installment when nothing is due yet).
create or replace function public.make_installment_order(p_subscription uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  b public.subscriptions;
  n int;
  amount numeric;
  oid uuid;
begin
  select * into b from public.subscriptions where id = p_subscription and status = 'active' for update;
  if not found then raise exception 'nothing_due'; end if;
  select greatest(1, count(*) filter (where due_date <= (now() at time zone 'Asia/Riyadh')::date)) into n
    from public.installments where subscription_id = b.id and status = 'pending';
  select sum(x.amount), count(*) into amount, n from (
    select i.amount from public.installments i where i.subscription_id = b.id and i.status = 'pending'
     order by i.period_no limit n) x;
  if n = 0 then raise exception 'nothing_due'; end if;

  select id into oid from public.orders
   where subscription_id = b.id and kind = 'installment' and status = 'pending' and installments = n and total = amount limit 1;
  if oid is not null then return oid; end if;
  update public.orders set status = 'cancelled' where subscription_id = b.id and kind = 'installment' and status = 'pending';
  insert into public.orders (member_id, kind, plan, subscription_id, installments, total)
  values (b.member_id, 'installment', 'monthly', b.id, n, amount) returning id into oid;
  return oid;
end $$;

create or replace function public.pay_installment() returns json
language plpgsql security definer set search_path = public as $$
declare sub uuid; oid uuid;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not public.can_pay(auth.uid()) then raise exception 'payments_closed'; end if;
  select i.subscription_id into sub from public.installments i join public.subscriptions b on b.id = i.subscription_id
   where i.member_id = auth.uid() and i.status = 'pending' and b.status = 'active' order by i.due_date limit 1;
  if sub is null then raise exception 'nothing_due'; end if;
  oid := public.make_installment_order(sub);
  return (select json_build_object('id', id, 'order_no', order_no, 'total', total) from public.orders where id = oid);
end $$;

-- /pay/<token> from an email (service role only): the order to pay, or why there is none.
create or replace function public.order_for_token(p_token text) returns json
language plpgsql security definer set search_path = public as $$
declare i public.installments;
begin
  select * into i from public.installments where pay_token = p_token;
  if not found then return json_build_object('error', 'invalid'); end if;
  if i.status = 'paid' then return json_build_object('error', 'paid'); end if;
  if i.status <> 'pending' then return json_build_object('error', 'invalid'); end if;
  if not public.can_pay(i.member_id) then return json_build_object('error', 'closed'); end if;
  return json_build_object('order_id', public.make_installment_order(i.subscription_id));
exception when raise_exception then
  return json_build_object('error', 'invalid');
end $$;

create or replace function public.my_billing() returns json
language sql stable security definer set search_path = public as $$
  with cur as (
    select * from public.subscriptions where member_id = auth.uid() and status = 'active' order by ends_at desc limit 1
  )
  select json_build_object(
    'subscription', (select json_build_object('id', id, 'plan', plan, 'starts_at', starts_at, 'ends_at', ends_at) from cur),
    'installments', coalesce((select json_agg(json_build_object('no', i.period_no, 'due_date', i.due_date, 'amount', i.amount,
                       'status', i.status, 'paid_at', i.paid_at) order by i.period_no)
                       from public.installments i join cur on cur.id = i.subscription_id), '[]'::json),
    'orders', coalesce((select json_agg(json_build_object('id', o.id, 'order_no', o.order_no, 'kind', o.kind, 'plan', o.plan,
                       'installments', o.installments, 'total', o.total, 'status', o.status, 'method', o.method, 'paid_at', o.paid_at)
                       order by o.paid_at desc)
                       from public.orders o where o.member_id = auth.uid() and o.status in ('paid', 'refunded')), '[]'::json));
$$;

-- ---------- the only place a payment turns into membership (safe to call twice) ----------
create or replace function public.activate_order(p_order uuid, p_method text, p_payment_id text default null)
returns json language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  m public.profiles;
  s public.app_settings;
  b public.subscriptions;
  start_at timestamptz;
  start_day date;
  n int := 0;
  next_due date;
begin
  if coalesce(auth.role(), '') <> 'service_role' then perform public.assert_admin(); end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'not_found'; end if;
  if o.status = 'paid' then
    -- A second payment for the same order: nothing more to give, the admin must refund it.
    if p_payment_id is not null and o.mf_payment_id is distinct from p_payment_id and coalesce(o.notes, '') not like '%' || p_payment_id || '%' then
      update public.orders set notes = concat_ws(E'\n', notes, 'دفعة مكررة تحتاج استرجاع، رقمها في ماي فاتورة: ' || p_payment_id) where id = o.id;
    end if;
    return json_build_object('ok', true, 'already', true, 'order_no', o.order_no);
  end if;
  if o.status = 'refunded' then raise exception 'order_refunded'; end if;
  select * into s from public.app_settings where id = 1;
  select * into m from public.profiles where id = o.member_id for update;
  if not found then raise exception 'not_found'; end if;

  if o.kind = 'new' then
    -- What is left of a trial is not added; a paid year still running is.
    start_at := case when m.is_trial then now() else greatest(now(), m.expires_at) end;
    insert into public.subscriptions (member_id, plan, starts_at, ends_at)
    values (m.id, o.plan, start_at, start_at + interval '1 year') returning * into b;
    if o.plan = 'monthly' then
      start_day := (start_at at time zone 'Asia/Riyadh')::date;
      insert into public.installments (subscription_id, member_id, period_no, due_date, amount, status, order_id, paid_at)
      select b.id, m.id, k, (start_day + make_interval(months => k - 1))::date, o.total,
             case when k = 1 then 'paid' else 'pending' end, case when k = 1 then o.id end, case when k = 1 then now() end
        from generate_series(1, 12) k;
    end if;
    update public.profiles set expires_at = b.ends_at, is_trial = false where id = m.id;
  else
    select * into b from public.subscriptions where id = o.subscription_id;
    update public.installments set status = 'paid', paid_at = now(), order_id = o.id
     where id in (select id from public.installments where subscription_id = o.subscription_id and status = 'pending'
                   order by period_no limit o.installments);
    get diagnostics n = row_count;
    if n < o.installments then
      o.notes := concat_ws(E'\n', o.notes, 'دُفع أكثر من الأقساط المتبقية، راجع الاسترجاع.');
    end if;
  end if;

  update public.orders set status = 'paid', method = p_method, paid_at = now(), subscription_id = b.id,
         mf_payment_id = coalesce(p_payment_id, mf_payment_id), notes = o.notes
   where id = o.id;
  perform public.refresh_paid_until(m.id);

  select min(due_date) into next_due from public.installments where subscription_id = b.id and status = 'pending';
  insert into public.email_queue (kind, member_id, to_email, to_name, vars)
  values ('payment_receipt', m.id, m.email, m.full_name, jsonb_strip_nulls(jsonb_build_object(
    'order_no', o.order_no, 'amount', trim_scale(o.total)::text, 'plan', o.plan, 'order_kind', o.kind, 'next_due', next_due,
    'next_amount', case when next_due is not null then (select trim_scale(amount)::text from public.installments
                      where subscription_id = b.id and status = 'pending' order by period_no limit 1) end,
    'expires_at', b.ends_at)));
  if trim(s.notify_email) <> '' then
    insert into public.email_queue (kind, to_email, to_name, vars)
    values ('admin_payment', s.notify_email, 'إدارة دسمان', jsonb_build_object('member_name', m.full_name,
      'order_no', o.order_no, 'amount', trim_scale(o.total)::text, 'plan', o.plan, 'order_kind', o.kind));
  end if;
  return json_build_object('ok', true, 'order_no', o.order_no);
end $$;

-- ---------- reminders ----------
-- One message per stage: 7, 3, 1, 0 days before; 3, 7, 9 days late; on suspension, then every 30 days.
-- Works from "which stage are we in", so a missed run is caught up by the next one.
create or replace function public.queue_installment_notices() returns int
language plpgsql security definer set search_path = public as $$
declare
  s public.app_settings;
  r record;
  today date := (now() at time zone 'Asia/Riyadh')::date;
  late int;
  stage text;
  mail text;
  n int := 0;
  k int;
begin
  select * into s from public.app_settings where id = 1;
  for r in
    select distinct on (i.subscription_id) i.*, p.email, p.full_name
      from public.installments i
      join public.subscriptions b on b.id = i.subscription_id and b.status = 'active'
      join public.profiles p on p.id = i.member_id and p.is_active and p.role = 'member'
     where i.status = 'pending' and public.can_pay(i.member_id)
     order by i.subscription_id, i.period_no
  loop
    late := today - r.due_date;
    stage := null;
    if late <= 0 then
      select 'before_' || min(d) into stage from unnest(s.pay_remind_before) d where d >= -late;
      mail := 'installment_due';
    elsif late <= s.grace_days then
      select 'after_' || max(d) into stage from unnest(s.pay_remind_after) d where d <= late;
      mail := 'installment_late';
    else
      stage := 'stopped_' || (late - s.grace_days - 1) / 30;
      mail := 'installment_stopped';
    end if;
    if stage is null or stage = any (r.notices) then continue; end if;
    update public.installments set notices = notices || stage where id = r.id;
    insert into public.email_queue (kind, member_id, to_email, to_name, vars)
    select mail, r.member_id, r.email, r.full_name, jsonb_build_object('pay_token', r.pay_token, 'installment_no', r.period_no::text,
             'due_date', r.due_date, 'stop_date', r.due_date + s.grace_days,
             'amount', trim_scale(coalesce(sum(x.amount) filter (where x.due_date <= today), r.amount))::text)
      from public.installments x where x.subscription_id = r.subscription_id and x.status = 'pending';
    n := n + 1;
  end loop;

  -- Signed up but not paid: after 1 and 3 days.
  if s.payments_open then
    insert into public.email_queue (kind, member_id, to_email, to_name, vars)
    select 'activate_reminder', p.id, p.email, p.full_name, jsonb_build_object('stage', d::text)
      from public.profiles p join auth.users u on u.id = p.id and u.email_confirmed_at is not null
      cross join lateral (select max(x) d from unnest(array[1, 3]) x where p.joined_at <= now() - make_interval(days => x)) z
     where p.role = 'member' and public.membership_status(p) = 'pending' and d is not null and p.joined_at > now() - interval '10 days'
       and not exists (select 1 from public.email_queue q where q.member_id = p.id and q.kind = 'activate_reminder' and (q.vars->>'stage')::int >= d);
    get diagnostics k = row_count; n := n + k;
  end if;
  return n;
end $$;

-- Year-end notices: not for someone who has not paid yet (their year never started).
create or replace function public.queue_expiry_notices() returns int
language plpgsql security definer set search_path = public as $$
declare
  n int := 0; k int;
  remind interval := make_interval(days => coalesce((select reminder_days from public.app_settings where id = 1), 30));
begin
  insert into public.email_queue (kind, member_id, to_email, to_name, vars)
  select 'expiry_30', p.id, p.email, p.full_name, jsonb_build_object('expires_at', p.expires_at)
    from public.profiles p
   where p.role = 'member' and p.is_active
     and p.expires_at > now() and p.expires_at <= now() + remind
     and p.joined_at <= p.expires_at - remind
     and not exists (select 1 from public.email_queue q where q.member_id = p.id and q.kind = 'expiry_30'
                       and q.vars->>'expires_at' = to_jsonb(p.expires_at) #>> '{}');
  get diagnostics k = row_count; n := n + k;

  insert into public.email_queue (kind, member_id, to_email, to_name, vars)
  select 'expired', p.id, p.email, p.full_name, jsonb_build_object('expires_at', p.expires_at)
    from public.profiles p
   where p.role = 'member' and p.is_active and p.expires_at > p.joined_at
     and p.expires_at <= now() and p.expires_at > now() - interval '7 days'
     and not exists (select 1 from public.orders o where o.member_id = p.id and o.status = 'refunded' and o.refunded_at >= p.expires_at - interval '1 minute')
     and not exists (select 1 from public.email_queue q where q.member_id = p.id and q.kind = 'expired'
                       and q.vars->>'expires_at' = to_jsonb(p.expires_at) #>> '{}');
  get diagnostics k = row_count; n := n + k;
  return n;
end $$;

-- ---------- admin ----------
-- Cash or bank transfer. p_plan null = what is due on the current monthly plan.
create or replace function public.admin_record_payment(p_member uuid, p_plan text, p_method text, p_note text default null) returns json
language plpgsql security definer set search_path = public as $$
declare s public.app_settings; oid uuid; sub uuid; open_sub uuid;
begin
  perform public.assert_admin();
  if p_method not in ('bank_transfer', 'cash') then raise exception 'bad_method'; end if;
  select * into s from public.app_settings where id = 1;
  perform 1 from public.profiles where id = p_member and role = 'member' for update;
  if not found then raise exception 'not_found'; end if;
  select i.subscription_id into open_sub from public.installments i join public.subscriptions b on b.id = i.subscription_id
   where i.member_id = p_member and i.status = 'pending' and b.status = 'active' order by i.due_date limit 1;
  if p_plan is null then
    sub := open_sub;
    if sub is null then raise exception 'nothing_due'; end if;
    oid := public.make_installment_order(sub);
  elsif p_plan in ('annual', 'monthly') then
    if open_sub is not null then raise exception 'installments_open'; end if;
    update public.orders set status = 'cancelled' where member_id = p_member and kind = 'new' and status = 'pending';
    insert into public.orders (member_id, kind, plan, installments, total)
    values (p_member, 'new', p_plan, case p_plan when 'monthly' then 1 else 0 end,
            case p_plan when 'monthly' then s.price_monthly else s.price_annual end) returning id into oid;
  else raise exception 'bad_plan';
  end if;
  update public.orders set notes = nullif(trim(p_note), ''), created_by = auth.uid() where id = oid;
  return public.activate_order(oid, p_method);
end $$;

-- Ends the commitment: the unpaid installments are dropped. p_end_now also ends the membership today.
create or replace function public.admin_cancel_subscription(p_subscription uuid, p_end_now boolean) returns void
language plpgsql security definer set search_path = public as $$
declare b public.subscriptions;
begin
  perform public.assert_admin();
  select * into b from public.subscriptions where id = p_subscription and status = 'active' for update;
  if not found then raise exception 'not_found'; end if;
  -- Not ended now: the member keeps the months already paid.
  update public.profiles p set expires_at = case when p_end_now then now() else least(p.expires_at, coalesce(
      (select min(i.due_date)::timestamp at time zone 'Asia/Riyadh' from public.installments i where i.subscription_id = b.id and i.status = 'pending'),
      p.expires_at)) end
   where p.id = b.member_id;
  update public.subscriptions set status = 'cancelled', cancelled_at = now() where id = b.id;
  update public.installments set status = 'waived' where subscription_id = b.id and status = 'pending';
  update public.orders set status = 'cancelled' where subscription_id = b.id and status = 'pending';
  perform public.refresh_paid_until(b.member_id);
end $$;

-- After the refund is made in the MyFatoorah portal: keep the books right here.
create or replace function public.admin_mark_refunded(p_order uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  perform public.assert_admin();
  select * into o from public.orders where id = p_order and status = 'paid' for update;
  if not found then raise exception 'not_found'; end if;
  if o.kind = 'new' and exists (select 1 from public.subscriptions where id = o.subscription_id and status = 'active') then
    perform public.admin_cancel_subscription(o.subscription_id, true);
  elsif o.kind = 'installment' then
    update public.installments i set status = 'pending', paid_at = null, order_id = null
      from public.subscriptions b where i.order_id = o.id and b.id = i.subscription_id and b.status = 'active';
    perform public.refresh_paid_until(o.member_id);
  end if;
  update public.orders set status = 'refunded', refunded_at = now(), notes = concat_ws(E'\n', notes, nullif(trim(p_note), '')) where id = o.id;
end $$;

-- "Send a reminder now" for one member.
create or replace function public.admin_remind_installment(p_installment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i public.installments; s public.app_settings; today date := (now() at time zone 'Asia/Riyadh')::date;
begin
  perform public.assert_admin();
  select * into i from public.installments where id = p_installment and status = 'pending';
  if not found then raise exception 'not_found'; end if;
  if not public.can_pay(i.member_id) then raise exception 'payments_closed'; end if;
  select * into s from public.app_settings where id = 1;
  insert into public.email_queue (kind, member_id, to_email, to_name, vars)
  select case when today <= i.due_date then 'installment_due' when today <= i.due_date + s.grace_days then 'installment_late' else 'installment_stopped' end,
         p.id, p.email, p.full_name, jsonb_build_object('pay_token', i.pay_token, 'installment_no', i.period_no::text, 'due_date', i.due_date,
           'stop_date', i.due_date + s.grace_days, 'amount', trim_scale(coalesce((select sum(x.amount) from public.installments x
              where x.subscription_id = i.subscription_id and x.status = 'pending' and x.due_date <= today), i.amount))::text)
    from public.profiles p where p.id = i.member_id;
end $$;

create or replace function public.admin_billing_stats() returns json
language plpgsql stable security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Riyadh')::date;
begin
  perform public.assert_admin();
  return (select json_build_object(
    'month_total', (select coalesce(sum(total), 0) from public.orders where status = 'paid'
                     and paid_at >= date_trunc('month', now() at time zone 'Asia/Riyadh') at time zone 'Asia/Riyadh'),
    'all_total',   (select coalesce(sum(total), 0) from public.orders where status = 'paid'),
    'late_count',  (select count(distinct i.member_id) from public.installments i join public.subscriptions b on b.id = i.subscription_id and b.status = 'active'
                     where i.status = 'pending' and i.due_date < today),
    'late_total',  (select coalesce(sum(i.amount), 0) from public.installments i join public.subscriptions b on b.id = i.subscription_id and b.status = 'active'
                     where i.status = 'pending' and i.due_date < today),
    'stopped',     (select count(*) from public.profiles p where p.role = 'member' and public.membership_status(p) = 'unpaid'),
    'monthly_members', (select count(distinct member_id) from public.subscriptions where status = 'active' and plan = 'monthly' and ends_at > now()),
    'annual_members',  (select count(distinct member_id) from public.subscriptions where status = 'active' and plan = 'annual' and ends_at > now())));
end $$;

create view public.admin_orders with (security_invoker = on) as
select o.*, p.full_name as member_name, p.email as member_email, 'DSM-' || lpad(p.member_no::text, 4, '0') as member_label
  from public.orders o left join public.profiles p on p.id = o.member_id;

-- The oldest unpaid installment of every running monthly plan (the ones to follow up).
create view public.admin_installments with (security_invoker = on) as
select distinct on (i.subscription_id) i.id, i.subscription_id, i.member_id, i.period_no, i.due_date, i.amount, i.pay_token,
       ((now() at time zone 'Asia/Riyadh')::date - i.due_date) as days_late,
       p.full_name as member_name, p.phone, 'DSM-' || lpad(p.member_no::text, 4, '0') as member_label,
       public.membership_status(p) as member_status
  from public.installments i
  join public.subscriptions b on b.id = i.subscription_id and b.status = 'active'
  join public.profiles p on p.id = i.member_id
 where i.status = 'pending'
 order by i.subscription_id, i.period_no;

drop view public.admin_members;
create view public.admin_members with (security_invoker = on) as
select p.*,
       public.membership_status(p) as status,
       'DSM-' || lpad(p.member_no::text, 4, '0') as member_label,
       (select count(*) from public.coupons c where c.member_id = p.id and c.status = 'assigned')::int as coupons_available,
       (select count(*) from public.coupons c where c.member_id = p.id and c.status = 'redeemed')::int as coupons_redeemed,
       ref.full_name as referred_by_name,
       (select count(*) from public.profiles x where x.referred_by = p.id)::int as referrals
from public.profiles p
left join public.profiles ref on ref.id = p.referred_by;
revoke all on public.admin_members, public.admin_orders, public.admin_installments from anon;
grant select on public.admin_members, public.admin_orders, public.admin_installments to authenticated;

-- ---------- who may call what ----------
revoke execute on function public.refresh_paid_until(uuid), public.grace_changed(), public.handle_new_user(), public.handle_user_updated(),
  public.can_pay(uuid), public.payment_options(), public.create_checkout(text, boolean), public.make_installment_order(uuid),
  public.pay_installment(), public.order_for_token(text), public.my_billing(), public.activate_order(uuid, text, text),
  public.queue_installment_notices(), public.queue_expiry_notices(), public.admin_record_payment(uuid, text, text, text),
  public.admin_cancel_subscription(uuid, boolean), public.admin_mark_refunded(uuid, text), public.admin_remind_installment(uuid),
  public.admin_billing_stats() from public, anon, authenticated;
grant execute on function public.payment_options() to anon, authenticated;
grant execute on function public.create_checkout(text, boolean), public.pay_installment(), public.my_billing(),
  public.admin_record_payment(uuid, text, text, text), public.admin_cancel_subscription(uuid, boolean),
  public.admin_mark_refunded(uuid, text), public.admin_remind_installment(uuid), public.admin_billing_stats() to authenticated;
grant execute on function public.can_pay(uuid), public.order_for_token(text), public.activate_order(uuid, text, text),
  public.queue_installment_notices(), public.queue_expiry_notices() to service_role;

-- ---------- emails ----------
insert into public.email_templates (kind, label, subject, body_html) values
('welcome_pending', 'الترحيب (قبل الدفع)', 'مرحبًا بك في دسمان، فعّل عضويتك',
 '<p>أهلًا {{name}}،</p>
<p>تم إنشاء حسابك في دسمان. بقيت خطوة واحدة: اختر طريقة الدفع لتبدأ عضويتك فورًا وتستفيد من الخصومات لدى شركائنا.</p>
<p><a class="btn" href="{{checkout_url}}">تفعيل عضويتي</a></p>'),
('activate_reminder', 'تذكير بتفعيل العضوية', 'عضويتك في دسمان بانتظار التفعيل',
 '<p>أهلًا {{name}}،</p>
<p>حسابك جاهز، وعضويتك تبدأ بمجرد الدفع: مرة واحدة للسنة، أو قسط شهري.</p>
<p><a class="btn" href="{{checkout_url}}">تفعيل عضويتي</a></p>'),
('payment_receipt', 'إيصال الدفع', 'استلمنا دفعتك، شكرًا لك',
 '<p>أهلًا {{name}}،</p>
<p>استلمنا دفعتك بقيمة <strong>{{amount}} ريال</strong> (رقم الطلب {{order_no}}).</p>
<p>عضويتك رقم <strong>{{member_no}}</strong> حتى <strong>{{expires_at}}</strong>.</p>
<p>{{next_line}}</p>
<p><a class="btn" href="{{account_url}}">عرض بطاقتي</a></p>'),
('installment_due', 'تذكير بقسط قادم', 'قسط عضويتك في دسمان موعده {{due_date}}',
 '<p>أهلًا {{name}}،</p>
<p>موعد القسط رقم <strong>{{installment_no}}</strong> من 12 هو <strong>{{due_date}}</strong>، وقيمته <strong>{{amount}} ريال</strong>.</p>
<p>ادفعه الآن من الرابط لتستمر عضويتك دون انقطاع.</p>
<p><a class="btn" href="{{pay_url}}">ادفع الآن</a></p>'),
('installment_late', 'قسط متأخر (خلال المهلة)', 'قسط عضويتك متأخر، تجنّب إيقافها',
 '<p>أهلًا {{name}}،</p>
<p>لم يصلنا قسط <strong>{{due_date}}</strong>. المبلغ المستحق <strong>{{amount}} ريال</strong>.</p>
<p>عضويتك ما زالت سارية حتى نهاية يوم <strong>{{stop_date}}</strong>، وبعدها تتوقف البطاقة والكوبونات حتى الدفع.</p>
<p><a class="btn" href="{{pay_url}}">ادفع الآن</a></p>'),
('installment_stopped', 'إيقاف لعدم الدفع', 'توقفت عضويتك في دسمان لعدم سداد القسط',
 '<p>أهلًا {{name}}،</p>
<p>توقفت عضويتك مؤقتًا لعدم سداد قسط <strong>{{due_date}}</strong>. المبلغ المستحق <strong>{{amount}} ريال</strong>.</p>
<p>تعود عضويتك وكوبوناتك تلقائيًا فور الدفع.</p>
<p><a class="btn" href="{{pay_url}}">ادفع وأعد التفعيل</a></p>'),
('admin_payment', 'للإدارة: دفعة جديدة', 'دفعة جديدة: {{amount}} ريال من {{member_name}}',
 '<p>وصلت دفعة جديدة.</p>
<p>العضو: <strong>{{member_name}}</strong><br>المبلغ: <strong>{{amount}} ريال</strong><br>النوع: {{plan_label}}<br>رقم الطلب: {{order_no}}</p>
<p><a class="btn" href="{{admin_url}}/payments">عرض المدفوعات</a></p>');

update public.email_templates set body_html = replace(body_html, '<p>للتجديد تواصل معنا بالرد على هذه الرسالة أو عبر واتساب.</p>',
  '<p>للتجديد ادخل إلى حسابك، أو تواصل معنا بالرد على هذه الرسالة أو عبر واتساب.</p>
<p><a class="btn" href="{{checkout_url}}">تجديد العضوية</a></p>') where kind in ('expiry_30', 'expired');
