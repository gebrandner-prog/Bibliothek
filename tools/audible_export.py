"""
Audible-Bibliothek als Datei exportieren – für den Import in die Bibliothek-App.

Aufruf:   python3 audible_export.py [Ausgabedatei]
          (Standard: ~/Desktop/audible-bibliothek.json)

Beim ersten Mal wird eine Anmeldung bei Audible gebraucht:
  - Das Skript schreibt die Anmelde-Adresse in  ~/.audible/bibliothek-login-url.txt
    und zeigt sie an.
  - Diese Adresse im Browser öffnen und bei Amazon/Audible anmelden.
  - Danach landet man auf „Seite nicht gefunden“. Die komplette Adresse dieser
    Seite in die Datei  ~/.audible/bibliothek-redirect.txt  schreiben
    (oder hier im Terminal einfügen, wenn danach gefragt wird).
Die Anmeldung wird in ~/.audible/bibliothek-auth.json gespeichert (nur für
dich lesbar); spätere Exporte laufen ohne neue Anmeldung.
"""
import json
import os
import pathlib
import sys
import time

import audible

HOME = pathlib.Path.home()
AUTH_DIR = HOME / ".audible"
AUTH_FILE = AUTH_DIR / "bibliothek-auth.json"
URL_FILE = AUTH_DIR / "bibliothek-login-url.txt"
REDIRECT_FILE = AUTH_DIR / "bibliothek-redirect.txt"


def login_callback(url: str) -> str:
    URL_FILE.write_text(url)
    REDIRECT_FILE.unlink(missing_ok=True)
    print("\nBitte diese Adresse im Browser öffnen und anmelden:\n")
    print(url, "\n", flush=True)
    print(f"Warte auf die Adresse der Fehlerseite in {REDIRECT_FILE} …", flush=True)
    for _ in range(60 * 15):  # max. 15 Minuten
        if REDIRECT_FILE.exists() and REDIRECT_FILE.read_text().strip():
            redirect = REDIRECT_FILE.read_text().strip()
            REDIRECT_FILE.unlink()
            URL_FILE.unlink(missing_ok=True)
            return redirect
        time.sleep(1)
    sys.exit("Zeitüberschreitung – keine Anmeldung erhalten.")


def get_auth() -> audible.Authenticator:
    if AUTH_FILE.exists():
        return audible.Authenticator.from_file(AUTH_FILE)
    AUTH_DIR.mkdir(exist_ok=True)
    auth = audible.Authenticator.from_login_external(locale="de", login_url_callback=login_callback)
    auth.to_file(AUTH_FILE, encryption=False)
    os.chmod(AUTH_FILE, 0o600)
    print("Anmeldung gespeichert.")
    return auth


def names(lst):
    return ", ".join(x.get("name", "") for x in (lst or []) if x.get("name"))


def main():
    out = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else HOME / "Desktop" / "audible-bibliothek.json"
    auth = get_auth()
    items = []
    with audible.Client(auth=auth) as client:
        page = 1
        while True:
            r = client.get(
                "1.0/library",
                num_results=1000,
                page=page,
                response_groups=(
                    "contributors,media,product_attrs,product_desc,series,"
                    "is_finished,percent_complete,category_ladders,product_extended_attrs"
                ),
            )
            batch = r.get("items", [])
            items.extend(batch)
            if len(batch) < 1000:
                break
            page += 1

    rows = []
    for it in items:
        # Podcasts und Gratis-Episoden überspringen
        if it.get("content_delivery_type") in ("Periodical", "PodcastParent") or it.get("content_type") == "Podcast":
            continue
        series = (it.get("series") or [{}])[0] or {}
        genres = sorted({
            " > ".join(c.get("name", "") for c in lad.get("ladder", []))
            for lad in (it.get("category_ladders") or [])
        })
        imgs = it.get("product_images") or {}
        rows.append({
            "asin": it.get("asin"),
            "title": it.get("title"),
            "subtitle": it.get("subtitle") or "",
            "authors": names(it.get("authors")),
            "narrators": names(it.get("narrators")),
            "series_title": series.get("title", ""),
            "series_sequence": series.get("sequence", ""),
            "genres": " | ".join(genres),
            "runtime_length_min": it.get("runtime_length_min") or "",
            "is_finished": bool(it.get("is_finished")),
            "percent_complete": it.get("percent_complete") or 0,
            "cover_url": imgs.get("500") or next(iter(imgs.values()), ""),
            "release_date": it.get("release_date") or "",
            "language": it.get("language") or "",
        })

    out.write_text(json.dumps(rows, ensure_ascii=False, indent=1))
    print(f"✓ {len(rows)} Hörbücher exportiert nach {out}")


if __name__ == "__main__":
    main()
