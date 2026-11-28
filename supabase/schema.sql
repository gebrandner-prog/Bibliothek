-- ============================================================
--  Bibliothek – Datenbank-Schema für Supabase
--  Einmal im Supabase-Dashboard unter „SQL Editor“ einfügen
--  und auf „Run“ klicken. Mehrfaches Ausführen schadet nicht.
-- ============================================================

create table if not exists public.books (
  id            uuid primary key default gen_random_uuid(),
  owner         uuid not null default auth.uid() references auth.users(id) on delete cascade,

  title         text not null,
  subtitle      text,
  authors       text,                 -- "Vorname Nachname; Vorname Nachname"
  narrators     text,                 -- nur Hörbücher
  format        text not null default 'buch'
                check (format in ('buch', 'hoerbuch', 'ebook')),
  location      text not null default 'wohnzimmer'
                check (location in ('wohnzimmer', 'abstellraum', 'audible', 'digital')),
  status        text not null default 'ungelesen'
                check (status in ('ungelesen', 'lese_gerade', 'gelesen')),
  category      text,
  series        text,
  series_no     text,

  isbn          text,
  asin          text,                 -- Audible-Kennung
  publisher     text,
  year          int,
  language      text,
  pages         int,
  duration_min  int,                  -- Hörbuch-Länge in Minuten
  cover_url     text,
  genres        text,                 -- Rohdaten aus Katalog/Audible, Grundlage der Kategorie
  notes         text,
  lent_to       text,                 -- verliehen an …
  source        text,                 -- woher die Daten kommen (dnb, openlibrary, audible, hand)

  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Doppelte Einträge verhindern (gleiche ISBN bzw. gleiche Audible-ASIN pro Person)
create unique index if not exists books_owner_isbn on public.books (owner, isbn) where isbn is not null;
create unique index if not exists books_owner_asin on public.books (owner, asin) where asin is not null;
create index if not exists books_owner_title on public.books (owner, lower(title));

-- updated_at automatisch setzen
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists books_touch on public.books;
create trigger books_touch before update on public.books
  for each row execute function public.touch_updated_at();

-- ------------------------------------------------------------
--  Zugriffsschutz: jede Person sieht und ändert nur ihre Bücher.
--  (Für die Familie kommt später eine zusätzliche Regel dazu.)
-- ------------------------------------------------------------
alter table public.books enable row level security;

-- Angemeldete Personen dürfen die Tabelle grundsätzlich benutzen
-- (welche Zeilen, regeln die Policies darunter). Nicht angemeldete: nichts.
grant select, insert, update, delete on public.books to authenticated;
revoke all on public.books from anon;

drop policy if exists "eigene Bücher lesen"     on public.books;
drop policy if exists "eigene Bücher anlegen"   on public.books;
drop policy if exists "eigene Bücher ändern"    on public.books;
drop policy if exists "eigene Bücher löschen"   on public.books;

create policy "eigene Bücher lesen"   on public.books for select using (owner = auth.uid());
create policy "eigene Bücher anlegen" on public.books for insert with check (owner = auth.uid());
create policy "eigene Bücher ändern"  on public.books for update using (owner = auth.uid()) with check (owner = auth.uid());
create policy "eigene Bücher löschen" on public.books for delete using (owner = auth.uid());
