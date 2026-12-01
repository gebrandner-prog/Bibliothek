# Bibliothek – Anleitung

Bücher und Hörbücher verwalten: per Barcode erfassen, suchen, Standort (Wohnzimmer / Abstellraum) pflegen, Audible-Bibliothek importieren.

## Dateien

| Datei | Wofür |
|---|---|
| `Bibliothek.html`, `style.css`, `app.js` | die App (`index.html` leitet nur dorthin weiter) |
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

Einmal eingerichtet (28.11.2026): Die Audible-Anmeldung liegt in `~/.audible/bibliothek-auth.json`.

Neue Hörbücher nachholen – im Terminal:

```bash
python3 "/Users/gerhardbrandner/Claude/Claude Projekte/Bibliothek/tools/audible_export.py"
```

Das legt `audible-bibliothek.json` auf den Schreibtisch. In der App: **Mehr → Audible-Bibliothek importieren → Datei wählen**. Schon vorhandene Hörbücher werden übersprungen.

Falls Audible die Anmeldung irgendwann nicht mehr akzeptiert: `~/.audible/bibliothek-auth.json` löschen und das Skript erneut starten – es zeigt dann eine Anmelde-Adresse; nach dem Login die Adresse der Seite „Seite wurde nicht gefunden“ mit `tools/adresse_uebergeben.sh` übergeben.

---

## Kindle-Bibliothek importieren

Die Kindle-App auf dem Mac kennt alle gekauften Kindle-Bücher – ohne extra Anmeldung. Kindle-App kurz öffnen (damit neue Käufe abgeglichen werden), dann im Terminal:

```bash
python3 "/Users/gerhardbrandner/Claude/Claude Projekte/Bibliothek/tools/kindle_export.py"
```

Das legt `kindle-bibliothek.json` auf den Schreibtisch. In der App: **Mehr → Audible / Kindle importieren → Datei wählen**. Die Bücher landen als E-Book am Standort **Kindle**; schon vorhandene werden übersprungen. Wörterbücher, Zeitschriften und eigene Dokumente bleiben weg.

---

## Cover-Foto-Erkennung (für Bücher ohne Barcode)

1. Einen Gemini-API-Schlüssel besorgen: **aistudio.google.com → Get API key** (kostenlos; derselbe Schlüssel wie fürs Bild-Plugin geht auch).
2. Empfohlen: In der Google Cloud Console den Schlüssel auf die Website `https://gebrandner-prog.github.io/*` und die „Generative Language API“ beschränken.
3. In der App: **Mehr → Cover-Erkennung → Schlüssel einfügen → Prüfen**. Das einmal **pro Gerät** (iPhone und Mac getrennt) – der Schlüssel bleibt nur auf dem Gerät, nicht in der Datenbank und nicht auf GitHub.
4. **Erfassen → 📷 Cover fotografieren**: Gemini liest Titel und Autor, die App sucht dazu die Buchdaten (DNB/Open Library). Immer kurz prüfen und „Sichern“.

## Bedienung im Alltag

- **Erfassen → Barcode scannen**: ISBN scannen, Daten prüfen, „Sichern“.
- **Schnellerfassung** einschalten + Standort wählen: Regal durchscannen, jedes Buch wird sofort gespeichert. „Hast du schon“ erscheint bei Doppelten.
- **Verschieben**: Buch antippen → Standort *Abstellraum* → Sichern.
- **Sicherung**: Mehr → „Excel (CSV)“ oder „Sicherung (JSON)“, ab und zu machen.

## Gut zu wissen

- **Wachhalter:** Das Gratis-Supabase-Projekt würde nach 7 Tagen ohne Nutzung pausieren. Ein GitHub-Ablauf (`.github/workflows/wachhalter.yml`) fragt deshalb alle 3 Tage die Datenbank an und hält einmal im Monat auch das Repo aktiv. Läufe ansehen: github.com/gebrandner-prog/Bibliothek → **Actions → Wachhalter**. Falls GitHub eine Mail „workflow failed“ schickt: Supabase-Dashboard öffnen und ggf. „Restore project“ klicken.
- Buchdaten kommen von der Deutschen Nationalbibliothek, ergänzend Open Library und Google Books. Cover von Amazon/Open Library/Google.
- Nicht gefundene ISBNs landen bei der Schnellerfassung unter „Gerade erfasst“ und können durch Antippen von Hand ergänzt werden.
