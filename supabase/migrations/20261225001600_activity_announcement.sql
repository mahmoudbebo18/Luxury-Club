-- Activities are back for members (src/app/lib/features.ts), and publishing one can now be announced
-- to the members by email, with its image and details. The admin chooses who gets it in the form.
alter table public.activities add column announced_at timestamptz;

-- Once per activity. Returns how many emails were queued.
create or replace function public.admin_announce_activity(p_activity_id uuid, p_audience text default 'all')
returns int language plpgsql security definer set search_path = public as $$
declare a public.activities; n int;
begin
  perform public.assert_admin();
  if p_audience not in ('all', 'active') then raise exception 'bad_audience'; end if;
  select * into a from public.activities where id = p_activity_id for update;
  if not found then raise exception 'not_found'; end if;
  if a.announced_at is not null then raise exception 'already_announced'; end if;
  if public.activity_state(a, public.activity_taken(a.id)) <> 'open' then raise exception 'not_open'; end if;

  insert into public.email_queue (kind, member_id, to_email, to_name, vars)
  select 'activity_new', p.id, p.email, p.full_name,
         jsonb_build_object('activity_id', a.id, 'member_status', public.membership_status(p))
    from public.profiles p
    join auth.users u on u.id = p.id and u.email_confirmed_at is not null
   where p.role = 'member' and p.is_active
     and (p_audience = 'all' or public.membership_status(p) = 'active');
  get diagnostics n = row_count;
  update public.activities set announced_at = now() where id = a.id;
  return n;
end $$;
revoke execute on function public.admin_announce_activity(uuid, text) from public, anon;
grant execute on function public.admin_announce_activity(uuid, text) to authenticated;

insert into public.email_templates (kind, label, subject, body_html) values
('activity_new', 'إعلان نشاط جديد', 'نشاط جديد في دسمان: {{activity_title}}',
 '<p>أهلًا {{name}}،</p>
<p>يسعدنا دعوتك إلى نشاطنا الجديد:</p>
<h2>{{activity_title}}</h2>
{{activity_details}}
<p>{{activity_description}}</p>
<p>{{membership_line}}</p>
<p><a class="btn" href="{{activity_url}}">التفاصيل والتسجيل</a></p>');
