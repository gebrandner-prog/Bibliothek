#!/usr/bin/env python3
"""Kindle-Bibliothek exportieren.

Liest die Bücherliste aus der Kindle-App auf dem Mac (keine Anmeldung nötig)
und legt sie als kindle-bibliothek.json auf den Schreibtisch.
In der Bibliothek-App: Mehr → Audible / Kindle importieren → Datei wählen.

Aufruf im Terminal:
    python3 "/Users/gerhardbrandner/Claude/Claude Projekte/Bibliothek/tools/kindle_export.py"

Tipp: Vorher die Kindle-App kurz öffnen, damit sie neue Käufe abgleicht.
"""
import json
import plistlib
import shutil
import sqlite3
import tempfile
from pathlib import Path

DB = Path.home() / "Library/Containers/com.amazon.Lassen/Data/Library/Protected/BookData.sqlite"
OUT = Path.home() / "Desktop/kindle-bibliothek.json"
BOOK_TYPES = (10, 11)  # 10/11 = gekaufte Kindle-Bücher; Wörterbücher, Zeitschriften, eigene Dokumente bleiben weg


def keyed_archive(blob):
    """Die Kindle-App speichert die Buchdaten als Apple-„NSKeyedArchive“. Hier wird es in normale Python-Daten übersetzt."""
    p = plistlib.loads(blob)
    objs = p["$objects"]

    def resolve(v, depth=0):
        if depth > 20:
            return None
        if isinstance(v, plistlib.UID):
            v = objs[v.data]
        if isinstance(v, dict):
            if "NS.keys" in v and "NS.objects" in v:
                return {resolve(k, depth + 1): resolve(o, depth + 1) for k, o in zip(v["NS.keys"], v["NS.objects"])}
            if "NS.objects" in v:
                return [resolve(o, depth + 1) for o in v["NS.objects"]]
            if "NS.string" in v:
                return v["NS.string"]
            return {k: resolve(o, depth + 1) for k, o in v.items() if k != "$class"}
        if v == "$null":
            return None
        return v

    return resolve(p["$top"]["root"])


def names(value, key):
    """[{'author': 'Stross, Charles'}] → ['Charles Stross']"""
    out = []
    if isinstance(value, dict):  # {'author': 'X'} oder {'author': ['X', 'Y']}
        value = value.get(key)
    if isinstance(value, str):
        value = [value]
    for item in value or []:
        n = item.get(key) if isinstance(item, dict) else item
        if not n or not isinstance(n, str):
            continue
        if n.count(",") == 1:  # „Nachname, Vorname“ umdrehen
            last, first = [x.strip() for x in n.split(",")]
            n = f"{first} {last}"
        out.append(n)
    return out


def main():
    if not DB.exists():
        raise SystemExit("Kindle-App-Daten nicht gefunden. Ist die Kindle-App auf diesem Mac installiert und angemeldet?")

    # Kopie lesen, damit die laufende Kindle-App nicht gestört wird
    tmp = Path(tempfile.mkdtemp())
    for f in DB.parent.glob(DB.name + "*"):
        shutil.copy(f, tmp / f.name)
    con = sqlite3.connect(tmp / DB.name)

    books, seen = [], set()
    rows = con.execute(
        f"select ZSYNCMETADATAATTRIBUTES, ZDISPLAYTITLE, ZRAWPUBLISHER, ZRAWREADSTATE, ZBOOKID "
        f"from ZBOOK where ZRAWBOOKTYPE in {BOOK_TYPES}"
    )
    for meta_blob, title, publisher, read_state, book_id in rows:
        meta = {}
        try:
            meta = keyed_archive(meta_blob) or {}
            meta = meta.get("attributes", meta)
        except Exception:
            pass
        asin = meta.get("ASIN") or (book_id or "").split(":")[-1].rsplit("-", 1)[0]
        if not asin or asin in seen:
            continue
        seen.add(asin)
        codes = names(meta.get("bisac_subject_description_code"), "code")
        pubs = names(meta.get("publishers"), "publisher")
        books.append({
            "kindle": True,
            "asin": asin,
            "title": meta.get("title") or title,
            "authors": names(meta.get("authors"), "author"),
            "publisher": (pubs[0] if pubs else publisher) or "",
            "publication_date": (meta.get("publication_date") or "")[:10],
            "purchase_date": (meta.get("purchase_date") or "")[:10],
            "bisac": [c for c in codes if c],
            "is_read": read_state == 1,
            "cover_url": f"https://m.media-amazon.com/images/P/{asin}.01._SCLZZZZZZZ_.jpg",
        })
    con.close()
    shutil.rmtree(tmp, ignore_errors=True)

    books.sort(key=lambda b: b["title"].lower())
    OUT.write_text(json.dumps(books, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"✓ {len(books)} Kindle-Bücher gespeichert: {OUT}")


if __name__ == "__main__":
    main()
