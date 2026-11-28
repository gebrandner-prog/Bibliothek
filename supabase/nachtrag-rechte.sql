-- Nachtrag 28.11.2026: Angemeldete Personen dürfen die Tabelle benutzen.
-- Im Supabase-Dashboard → SQL Editor → New query → einfügen → Run.
grant select, insert, update, delete on public.books to authenticated;
revoke all on public.books from anon;
