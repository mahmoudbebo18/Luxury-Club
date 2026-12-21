-- The client's request (21 Dec 2026): MyFatoorah approves the membership only as a discount membership,
-- so the remaining services are hidden too (concierge, workshops, activities); only "offers" stays.
-- They stay in the table, so the admin can show them again from Services. The pages and texts are in
-- the git tag with-member-services, and the member pages come back with src/app/lib/features.ts.
update public.services set is_published = false where slug in ('concierge', 'workshops', 'activities');
