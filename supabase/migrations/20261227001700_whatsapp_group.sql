-- Invite link of the members' WhatsApp group, added to an email with one tap in the admin panel.
-- Set it from Settings > Sender (the link itself is not kept in this repository).
alter table public.app_settings add column whatsapp_group_url text not null default '';
