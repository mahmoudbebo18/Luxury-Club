-- The client's request (11 Dec 2026): stop offering the services that depend on outside providers
-- (legal, logistics, roadside). They stay in the table, hidden, so the admin can show them again from
-- Services; the page text is in the git tag with-provider-services (see dasman-plan.md).
update public.services set is_published = false where slug in ('legal', 'logistics', 'roadside');
