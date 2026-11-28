# Bibliothek – Anleitung

Bücher und Hörbücher verwalten: per Barcode erfassen, suchen, Standort (Wohnzimmer / Abstellraum) pflegen, Audible-Bibliothek importieren.

## Dateien

| Datei | Wofür |
|---|---|
| `index.html`, `style.css`, `app.js` | die App |
| `config.js` | Verbindung zu Supabase (2 Werte eintragen) |
| `supabase/schema.sql` | legt die Datenbank-Tabelle an |
| `icon-*.png`, `manifest.webmanifest` | App-Symbol fürs iPhone |

Solange `config.js` leer ist, läuft die App im **Demo-Modus** (Daten nur im Browser).

---

## Schritt 1 – Supabase-Konto und Projekt (ca. 5 Minuten, machst du selbst)

1. Auf **supabase.com** → „Start your project“ → mit GitHub (Konto *gebrandner-prog*) oder E-Mail anmelden.
2. **New project**
   - Name: `bibliothek`
   - Database Password: „Generate a password“ klicken (brauchst du später nicht, trotzdem im Passwort-Manager sichern)
   - Region: **Central EU (Frankfurt)**
   - Plan: Free → „Create new project“. Ca. 2 Minuten warten.

## Schritt 2 – Datenbank anlegen

1. Links im Menü **SQL Editor** → „New query“.
2. Den ganzen Inhalt von `supabase/schema.sql` hineinkopieren → **Run**.
3. Es sollte „Success. No rows returned“ erscheinen.

## Schritt 3 – Deinen Benutzer anlegen und fremde Anmeldungen sperren

1. Links **Authentication** → **Users** → „Add user“ → „Create new user“.
   E-Mail + ein Passwort deiner Wahl eingeben, Häkchen **„Auto Confirm User“** setzen → anlegen.
2. Links **Authentication** → **Sign In / Providers** (bzw. „Settings“):
   **„Allow new users to sign up“ ausschalten** → Speichern.
   So kann sich niemand sonst registrieren. Familienmitglieder legst du später genauso unter „Add user“ an.

## Schritt 4 – Die zwei Werte für `config.js`

1. Oben auf **Connect** (oder links **Project Settings → API**).
2. Kopieren:
   - **Project URL** – sieht aus wie `https://abcdefgh.supabase.co`
   - **anon / public key** (bzw. „publishable key“)
3. Diese zwei Werte an Claude geben – oder selbst in `config.js` zwischen die Anführungszeichen setzen.

> ⚠️ Den Schlüssel **service_role / secret** niemals weitergeben oder eintragen.

## Schritt 5 – Online stellen und aufs iPhone

Die Kamera funktioniert am iPhone nur über eine sichere `https://`-Adresse. Die App kommt deshalb auf **GitHub Pages** (gratis), z. B. `https://gebrandner-prog.github.io/bibliothek/` – das übernimmt Claude.

Am iPhone dann:
1. Adresse in **Safari** öffnen und anmelden.
2. Teilen-Knopf (Quadrat mit Pfeil) → **„Zum Home-Bildschirm“**.
3. Ab jetzt die App über das Symbol starten. Beim ersten Scan die Kamera erlauben.

---

## Audible-Bibliothek importieren

Audible bietet keinen offiziellen Export – dafür gibt es das freie Programm **audible-cli**.

Einmalig im Terminal am Mac:

```bash
python3 -m pip install audible-cli
```

```bash
audible quickstart
```

Beim `quickstart` fragt das Programm u. a. nach dem Land (**de**) und öffnet die Audible-Anmeldung – dort meldest **du** dich mit deinem Amazon-/Audible-Konto an. Claude gibt keine Zugangsdaten ein.

Danach (auch später für neue Hörbücher):

```bash
audible library export --output ~/Desktop/audible-bibliothek.tsv
```

In der App: **Mehr → Audible-Bibliothek importieren → Datei wählen**. Schon vorhandene Hörbücher werden übersprungen.

---

## Bedienung im Alltag

- **Erfassen → Barcode scannen**: ISBN scannen, Daten prüfen, „Sichern“.
- **Schnellerfassung** einschalten + Standort wählen: Regal durchscannen, jedes Buch wird sofort gespeichert. „Hast du schon“ erscheint bei Doppelten.
- **Verschieben**: Buch antippen → Standort *Abstellraum* → Sichern.
- **Sicherung**: Mehr → „Excel (CSV)“ oder „Sicherung (JSON)“, ab und zu machen.

## Gut zu wissen

- Das Gratis-Supabase-Projekt **pausiert nach 7 Tagen ohne Nutzung**. Daten bleiben erhalten; im Supabase-Dashboard „Restore project“ klicken. (Ein automatischer Wachhalter kann später ergänzt werden.)
- Buchdaten kommen von der Deutschen Nationalbibliothek, ergänzend Open Library und Google Books. Cover von Amazon/Open Library/Google.
- Nicht gefundene ISBNs landen bei der Schnellerfassung unter „Gerade erfasst“ und können durch Antippen von Hand ergänzt werden.
