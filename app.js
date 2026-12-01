/* ============================================================
   Bibliothek – Bücher & Hörbücher verwalten
   Aufbau:
     1. Grundlagen (Kategorien, Hilfsfunktionen)
     2. Speicher (Supabase oder Demo im Browser)
     3. Anmeldung & Start
     4. Bestand anzeigen, suchen, filtern
     5. Detailblatt (ansehen, bearbeiten, verschieben)
     6. Buchdaten zur ISBN holen (DNB, Open Library, Google)
     7. Automatische Kategorie
     8. Barcode-Scanner & Schnellerfassung
     9. Audible-Import
    10. Sicherung & Überblick
   ============================================================ */
"use strict";

/* ---------- 1. Grundlagen ---------- */
const CATEGORIES = [
  "Roman",
  "Krimi & Thriller",
  "Fantasy & Science-Fiction",
  "Biografie & Erinnerungen",
  "Geschichte & Politik",
  "Wirtschaft & Finanzen",
  "Psychologie & Ratgeber",
  "Gesundheit & Sport",
  "Reisen, Wandern & Natur",
  "Kochen & Genuss",
  "Kunst, Musik & Fotografie",
  "Wissenschaft & Technik",
  "Religion & Philosophie",
  "Kinder & Jugend",
  "Sonstiges",
];
const LOC_LABEL = { wohnzimmer: "Wohnzimmer", abstellraum: "Abstellraum", audible: "Audible", digital: "Kindle" };
const FORMAT_LABEL = { buch: "Buch", hoerbuch: "Hörbuch", ebook: "E-Book" };
const STATUS_LABEL = { ungelesen: "Ungelesen", lese_gerade: "Lese gerade", gelesen: "Gelesen" };
const COLUMNS = ["title", "subtitle", "authors", "narrators", "format", "location", "status", "category",
  "series", "series_no", "isbn", "asin", "publisher", "year", "language", "pages", "duration_min",
  "cover_url", "genres", "notes", "lent_to", "source"];
const INT_COLUMNS = ["year", "pages", "duration_min"];

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
/** Text für Vergleiche: klein, ohne Akzente/Satzzeichen, Umlaute vereinheitlicht */
function norm(s) {
  return String(s ?? "").toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim();
}
/** Titel ohne Artikel am Anfang – „Die Mondschwester“ = „Mondschwester“ */
function titleKey(s) {
  return norm(s).replace(/^(der|die|das|ein|eine|the|a|an|le|la|les|il)\s+/, "");
}
function lastNames(authors) {
  return String(authors ?? "").split(/[;,&]| und /).map(a => norm(a).split(" ").pop()).filter(Boolean);
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
function vibrate(p) { try { navigator.vibrate && navigator.vibrate(p); } catch (_) {} }

let toastTimer;
function toast(msg, action) {
  const el = $("#toast");
  el.innerHTML = `<span>${esc(msg)}</span>` + (action ? `<button>${esc(action.label)}</button>` : "");
  if (action) el.querySelector("button").onclick = () => { el.classList.add("hidden"); action.run(); };
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), action ? 6000 : 2800);
}

/** Datensatz auf die erlaubten Spalten bringen, leere Felder = null */
function cleanRow(b) {
  const r = {};
  for (const k of COLUMNS) {
    let v = b[k];
    if (typeof v === "string") v = v.trim();
    if (v === "" || v === undefined) v = null;
    if (v !== null && INT_COLUMNS.includes(k)) { v = parseInt(String(v).replace(/\D/g, ""), 10); if (isNaN(v)) v = null; }
    r[k] = v;
  }
  if (r.isbn) r.isbn = String(r.isbn).replace(/[^0-9X]/gi, "").toUpperCase() || null;
  r.format = r.format || "buch";
  r.location = r.location || (r.format === "hoerbuch" ? "audible" : r.format === "ebook" ? "digital" : "wohnzimmer");
  r.status = r.status || "ungelesen";
  return r;
}

/* ---------- 2. Speicher ---------- */
const CFG = window.BIBLIOTHEK_CONFIG || {};
// Demo-Modus: ohne Zugangsdaten – oder lokal zum Testen mit ?demo in der Adresse
const DEMO = !(CFG.supabaseUrl && CFG.supabaseAnonKey) || (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && /[?&]demo/.test(location.search));

const LocalStore = {
  key: "bibliothek-demo-v1",
  _read() { try { return JSON.parse(localStorage.getItem(this.key)) || []; } catch (_) { return []; } },
  _write(a) { localStorage.setItem(this.key, JSON.stringify(a)); },
  async list() { return this._read(); },
  async insert(b) {
    const a = this._read();
    const now = new Date().toISOString();
    const row = { ...cleanRow(b), id: crypto.randomUUID(), created_at: now, updated_at: now };
    a.push(row); this._write(a); return row;
  },
  async insertMany(list) { const out = []; for (const b of list) out.push(await this.insert(b)); return out; },
  async update(id, patch) {
    const a = this._read(); const i = a.findIndex(x => x.id === id);
    if (i < 0) throw new Error("Nicht gefunden");
    a[i] = { ...a[i], ...cleanRow({ ...a[i], ...patch }), updated_at: new Date().toISOString() };
    this._write(a); return a[i];
  },
  async remove(id) { this._write(this._read().filter(x => x.id !== id)); },
};

let sb = null;
const SupaStore = {
  async list() {
    const all = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from("books").select("*").order("created_at", { ascending: true }).range(from, from + 999);
      if (error) throw error;
      all.push(...data);
      if (data.length < 1000) break;
    }
    return all;
  },
  async insert(b) {
    const { data, error } = await sb.from("books").insert(cleanRow(b)).select().single();
    if (error) throw error; return data;
  },
  async insertMany(list) {
    const out = [];
    for (let i = 0; i < list.length; i += 200) {
      const { data, error } = await sb.from("books").insert(list.slice(i, i + 200).map(cleanRow)).select();
      if (error) throw error; out.push(...data);
    }
    return out;
  },
  async update(id, patch) {
    const { data, error } = await sb.from("books").update(cleanRow(patch)).eq("id", id).select().single();
    if (error) throw error; return data;
  },
  async remove(id) {
    const { error } = await sb.from("books").delete().eq("id", id);
    if (error) throw error;
  },
};
const store = DEMO ? LocalStore : SupaStore;

function dbError(e) {
  console.error(e);
  const m = String(e?.message || e);
  if (/duplicate key|unique/i.test(m)) return "Dieses Buch ist schon gespeichert (gleiche ISBN/ASIN).";
  if (/fetch|network/i.test(m)) return "Keine Verbindung zur Datenbank.";
  return "Fehler: " + m;
}

/* ---------- 3. Anmeldung & Start ---------- */
let books = [];
let userEmail = "";

async function start() {
  fillCategorySelects();
  wireUi();
  $("#default-loc").value = localStorage.getItem("bibliothek-default-loc") || "wohnzimmer";
  $("#quick-mode").checked = localStorage.getItem("bibliothek-quick") === "1";

  if (DEMO) {
    $("#demo-badge").classList.remove("hidden");
    userEmail = "Demo-Modus – Daten nur in diesem Browser";
    return enterApp();
  }
  if (!window.supabase) {
    document.body.innerHTML = '<p style="padding:30px">Die Datenbank-Bibliothek konnte nicht geladen werden. Bitte Internetverbindung prüfen und neu laden.</p>';
    return;
  }
  sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: "bibliothek-auth" },
  });
  const { data } = await sb.auth.getSession();
  if (data.session) { userEmail = data.session.user.email; enterApp(); }
  else showLogin();

  sb.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") showLogin();
    if (session) userEmail = session.user.email;
  });
}

function showLogin() {
  $("#app").classList.add("hidden");
  $("#login").classList.remove("hidden");
}

$("#login-form").addEventListener("submit", async e => {
  e.preventDefault();
  $("#login-error").textContent = "";
  const btn = e.target.querySelector("button"); btn.disabled = true;
  const { data, error } = await sb.auth.signInWithPassword({
    email: $("#login-email").value.trim(), password: $("#login-pass").value,
  });
  btn.disabled = false;
  if (error) { $("#login-error").textContent = /invalid/i.test(error.message) ? "E-Mail oder Passwort stimmt nicht." : error.message; return; }
  userEmail = data.user.email;
  $("#login-pass").value = "";
  enterApp();
});

async function enterApp() {
  $("#login").classList.add("hidden");
  $("#app").classList.remove("hidden");
  $("#account-info").textContent = DEMO ? userEmail : "Angemeldet als " + userEmail;
  $("#btn-logout").classList.toggle("hidden", DEMO);
  await reload();
}

async function reload() {
  try { books = await store.list(); }
  catch (e) { toast(dbError(e)); books = []; }
  renderList();
}

/* ---------- 4. Bestand ---------- */
const filt = { q: "", loc: "", format: "", category: "", status: "", sort: "new" };
let showLimit = 150;

function fillCategorySelects() {
  $("#f-category").innerHTML = '<option value="">Alle Kategorien</option>' + CATEGORIES.map(c => `<option>${esc(c)}</option>`).join("");
  $('#book-form [name="category"]').innerHTML = '<option value="">– wählen –</option>' + CATEGORIES.map(c => `<option>${esc(c)}</option>`).join("");
}

function matches(b) {
  if (filt.loc && b.location !== filt.loc) return false;
  if (filt.format && b.format !== filt.format) return false;
  if (filt.category && (b.category || "Sonstiges") !== filt.category) return false;
  if (filt.status === "verliehen") { if (!b.lent_to) return false; }
  else if (filt.status && b.status !== filt.status) return false;
  if (filt.q) {
    const hay = norm([b.title, b.subtitle, b.authors, b.narrators, b.series, b.isbn, b.publisher, b.category, b.notes, b.lent_to].join(" "));
    return norm(filt.q).split(" ").every(w => hay.includes(w));
  }
  return true;
}

function sortBooks(list) {
  const by = {
    new: (a, b) => String(b.created_at).localeCompare(String(a.created_at)),
    title: (a, b) => titleKey(a.title).localeCompare(titleKey(b.title), "de"),
    author: (a, b) => (lastNames(a.authors)[0] || "~").localeCompare(lastNames(b.authors)[0] || "~", "de") || titleKey(a.title).localeCompare(titleKey(b.title), "de"),
  }[filt.sort];
  return list.sort(by);
}

function coverHTML(b, big) {
  const audio = b.format === "hoerbuch";
  let h = 0; for (const c of String(b.title)) h = (h * 31 + c.charCodeAt(0)) % 360;
  const initials = titleKey(b.title).split(" ").slice(0, 2).map(w => w[0] || "").join("").toUpperCase();
  const img = b.cover_url ? `<img src="${esc(b.cover_url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : "";
  return `<div class="cover${big ? " big" : ""}${audio ? " audio" : ""}" style="background:linear-gradient(135deg,hsl(${h} 32% 62%),hsl(${(h + 30) % 360} 30% 42%))">
    <span class="ph" style="position:absolute">${esc(initials)}</span>${img ? img.replace("<img", '<img style="position:relative"') : ""}</div>`;
}

function bookItemHTML(b) {
  const tags = [
    `<span class="tag ${esc(b.location)}">${esc(LOC_LABEL[b.location] || b.location)}</span>`,
    b.format !== "buch" ? `<span class="tag">${esc(FORMAT_LABEL[b.format])}</span>` : "",
    b.category ? `<span class="tag cat">${esc(b.category)}</span>` : "",
    b.status === "gelesen" ? `<span class="tag read">gelesen</span>` : b.status === "lese_gerade" ? `<span class="tag read">lese gerade</span>` : "",
    b.lent_to ? `<span class="tag lent">verliehen: ${esc(b.lent_to)}</span>` : "",
  ].join("");
  const series = b.series ? ` · ${esc(b.series)}${b.series_no ? " " + esc(b.series_no) : ""}` : "";
  return `<li class="book" data-id="${esc(b.id)}">${coverHTML(b)}
    <div class="info"><div class="t">${esc(b.title)}</div>
    <div class="a">${esc(b.authors || "Autor unbekannt")}${series}</div>
    <div class="tags">${tags}</div></div></li>`;
}

function renderList() {
  const list = sortBooks(books.filter(matches));
  const shown = list.slice(0, showLimit);
  $("#book-list").innerHTML = shown.map(bookItemHTML).join("") +
    (list.length > shown.length ? `<li class="list-more"><button class="btn" id="btn-more">Weitere ${list.length - shown.length} anzeigen</button></li>` : "");
  const more = $("#btn-more"); if (more) more.onclick = () => { showLimit += 300; renderList(); };
  $("#empty").classList.toggle("hidden", books.length > 0);
  if (books.length && !list.length) $("#book-list").innerHTML = `<li class="empty">Nichts gefunden für diese Suche.</li>`;
  $("#count").textContent = books.length ? (list.length === books.length ? `${books.length} Titel` : `${list.length} von ${books.length}`) : "";

  // Zähler an den Standort-Chips
  const cnt = { "": books.length };
  for (const b of books) cnt[b.location] = (cnt[b.location] || 0) + 1;
  $$("#loc-chips .chip").forEach(c => {
    const base = c.dataset.label || (c.dataset.label = c.textContent);
    c.innerHTML = `${esc(base)}<span class="n">${cnt[c.dataset.loc] || 0}</span>`;
  });
  renderStats();
}

/* ---------- 5. Detailblatt ---------- */
// Zwei Zustände: "view" (ansehen, Standort/Status mit einem Tipp ändern) und "edit" (alle Felder)
let editing = null; // { id?, isNew, data, mode }

function openSheet(data, isNew) {
  editing = { id: data.id, isNew, data: { ...data }, mode: isNew ? "edit" : "view" };
  setSeg("#seg-loc", data.location || $("#default-loc").value);
  setSeg("#seg-status", data.status || "ungelesen");
  const dups = isNew ? findDuplicates(data) : [];
  const w = $("#dup-warning");
  if (dups.length) {
    w.innerHTML = "<b>Hast du schon:</b><br>" + dups.map(d => `${esc(d.title)} – ${esc(FORMAT_LABEL[d.format])}, ${esc(LOC_LABEL[d.location])}`).join("<br>");
    w.classList.remove("hidden");
  } else w.classList.add("hidden");
  renderSheet();
  if ($("#sheet").classList.contains("hidden")) {
    $("#sheet").classList.remove("hidden");
    document.body.classList.add("sheet-open");
    // Eintrag im Verlauf: so schließt auch die Wisch-Geste „zurück“ das Blatt
    history.pushState({ sheet: true }, "");
  }
  $(".sheet-body").scrollTop = 0;
}

function renderSheet() {
  const d = editing.data, edit = editing.mode === "edit";
  $("#sheet-title").textContent = editing.isNew ? "Neues Buch" : edit ? "Bearbeiten" : "";
  $("#btn-edit").classList.toggle("hidden", edit);
  $("#detail-view").classList.toggle("hidden", edit && editing.isNew);
  $("#d-facts").classList.toggle("hidden", edit);
  $("#book-form").classList.toggle("hidden", !edit);
  $("#sheet-actions").classList.toggle("hidden", !edit);
  $("#btn-delete").classList.toggle("hidden", editing.isNew);

  $("#sheet-cover").outerHTML = coverHTML({ ...d, title: d.title || "?" }, true).replace('<div class="cover', '<div id="sheet-cover" class="cover');
  $("#d-title").textContent = d.title || "";
  $("#d-sub").textContent = d.subtitle && d.subtitle !== "Roman" ? d.subtitle : "";
  $("#d-author").textContent = d.authors || "Autor unbekannt";
  $("#d-series").textContent = d.series ? `${d.series}${d.series_no ? " · Band " + d.series_no : ""}` : "";

  const facts = [
    ["Kategorie", d.category], ["Format", FORMAT_LABEL[d.format]],
    ["Sprecher", d.narrators], ["Verlag", d.publisher], ["Jahr", d.year],
    ["Seiten", d.format !== "hoerbuch" && d.pages],
    ["Länge", d.duration_min && `${Math.floor(d.duration_min / 60)} Std. ${d.duration_min % 60} Min.`],
    ["ISBN", d.isbn], ["Verliehen an", d.lent_to], ["Notizen", d.notes],
  ].filter(([, v]) => v);
  $("#d-facts").innerHTML = facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");

  if (edit) {
    const f = $("#book-form");
    f.reset();
    for (const k of COLUMNS) if (f.elements[k]) f.elements[k].value = d[k] ?? "";
    if (!d.category) f.elements.category.value = "";
    updateFormatFields();
  }
  const src = { dnb: "Deutsche Nationalbibliothek", openlibrary: "Open Library", google: "Google Books", audible: "Audible", kindle: "Kindle", hand: "von Hand" }[d.source] || "";
  $("#sheet-meta").textContent = [src && "Daten: " + src, d.created_at && "erfasst am " + new Date(d.created_at).toLocaleDateString("de-AT")].filter(Boolean).join(" · ");
}

/** Blatt schließen – über den Verlauf, damit „zurück“ und der Knopf dasselbe tun */
function closeSheet() {
  if ($("#sheet").classList.contains("hidden")) return;
  if (history.state && history.state.sheet) history.back();
  else hideSheet();
}
function hideSheet() {
  $("#sheet").classList.add("hidden");
  document.body.classList.remove("sheet-open");
  editing = null;
}
window.addEventListener("popstate", () => { if (!$("#sheet").classList.contains("hidden")) hideSheet(); });

function backOrCancel() {
  if (editing && editing.mode === "edit" && !editing.isNew) { editing.mode = "view"; renderSheet(); return; }
  closeSheet();
}

function setSeg(sel, v) { $$(sel + " button").forEach(b => b.classList.toggle("on", b.dataset.v === v)); }
function getSeg(sel) { return $(sel + " button.on")?.dataset.v; }

/** Standort/Status in der Ansicht: sofort speichern, ohne „Sichern“ */
async function quickChange(field, value) {
  if (!editing) return;
  editing.data[field] = value;
  if (editing.isNew || editing.mode === "edit") return;
  try {
    const row = await store.update(editing.id, { ...editing.data });
    books[books.findIndex(b => b.id === row.id)] = row;
    editing.data = { ...row };
    renderList();
    toast(field === "location" ? `→ ${LOC_LABEL[value]}` : `Status: ${STATUS_LABEL[value]}`);
  } catch (e) { toast(dbError(e)); }
}

/** Im Formular eingetragene/gescannte ISBN: Buchdaten holen und leere Felder + Cover ergänzen */
async function fillFromIsbn(raw) {
  if (!editing) return;
  const isbn = isbnFromCode(raw);
  const f = $("#book-form");
  if (!isbn) { if (String(raw).replace(/\D/g, "").length >= 10) toast("Die ISBN stimmt nicht – bitte prüfen."); return; }
  f.elements.isbn.value = isbn;
  if (editing.lastIsbnLookup === isbn) return;
  editing.lastIsbnLookup = isbn;
  const other = books.find(b => b.isbn === isbn && b.id !== editing.id);
  if (other) toast(`Achtung: Diese ISBN hast du schon („${other.title}“).`);
  toast("Suche Buchdaten zur ISBN …");
  let data = null;
  try { data = await lookupIsbn(isbn); } catch (_) {}
  if (!editing) return;
  if (!data) { toast("Zu dieser ISBN wurde nichts gefunden."); return; }
  let filled = 0;
  for (const k of ["title", "subtitle", "authors", "publisher", "year", "pages", "series", "series_no", "language"]) {
    const el = f.elements[k];
    if (el && !String(el.value).trim() && data[k]) { el.value = data[k]; filled++; }
  }
  // Cover ersetzen, wenn keines da ist oder nur das eigene Foto
  const cur = f.elements.cover_url.value;
  if (data.cover_url && (!cur || cur.startsWith("data:"))) { f.elements.cover_url.value = data.cover_url; filled++; }
  if (!editing.data.genres && data.genres) editing.data.genres = data.genres;
  if (editing.data.source === "hand" || !editing.data.source) editing.data.source = data.source;
  editing.data.cover_url = f.elements.cover_url.value;
  $("#sheet-cover").outerHTML = coverHTML({ ...editing.data, title: f.elements.title.value || "?" }, true).replace('<div class="cover', '<div id="sheet-cover" class="cover');
  toast(filled ? "Buchdaten und Cover ergänzt ✓" : "Daten gefunden – alles war schon ausgefüllt.");
}

function updateFormatFields() {
  const audio = $('#book-form [name="format"]').value === "hoerbuch";
  $$("#book-form .only-audio").forEach(e => e.classList.toggle("hidden", !audio));
  $$("#book-form .only-book").forEach(e => e.classList.toggle("hidden", audio));
}

async function saveSheet() {
  if (!editing) return;
  const f = $("#book-form");
  const data = { ...editing.data };
  for (const k of COLUMNS) if (f.elements[k]) data[k] = f.elements[k].value;
  data.location = getSeg("#seg-loc");
  data.status = getSeg("#seg-status");
  if (!data.title.trim()) { toast("Bitte einen Titel eingeben."); f.elements.title.focus(); return; }
  if (!data.category) data.category = categorize(data);
  try {
    if (editing.isNew) {
      const row = await store.insert({ ...data, source: data.source || "hand" });
      books.push(row); addRecent(row);
      toast("Gespeichert: " + row.title);
      closeSheet();
    } else {
      const row = await store.update(editing.id, data);
      books[books.findIndex(b => b.id === row.id)] = row;
      editing.data = { ...row }; editing.mode = "view"; renderSheet();
      toast("Änderungen gespeichert");
    }
    renderList();
  } catch (e) { toast(dbError(e)); }
}

async function deleteCurrent() {
  if (!editing || editing.isNew) return;
  if (!confirm(`„${editing.data.title}“ wirklich aus der Bibliothek löschen?`)) return;
  try {
    await store.remove(editing.id);
    books = books.filter(b => b.id !== editing.id);
    closeSheet(); renderList(); toast("Gelöscht");
  } catch (e) { toast(dbError(e)); }
}

function findDuplicates(d) {
  const isbn = String(d.isbn || "").replace(/[^0-9X]/gi, "");
  const tk = titleKey(d.title);
  const ln = lastNames(d.authors);
  return books.filter(b => {
    if (d.id && b.id === d.id) return false;
    if (isbn && b.isbn && b.isbn === isbn) return true;
    if (d.asin && b.asin === d.asin) return true;
    if (!tk || titleKey(b.title) !== tk) return false;
    const bl = lastNames(b.authors);
    return !ln.length || !bl.length || ln.some(n => bl.includes(n));
  });
}

/* ---------- 6. Buchdaten zur ISBN ---------- */
function isbnFromCode(code) {
  let s = String(code).replace(/[^0-9X]/gi, "").toUpperCase();
  if (s.length === 10) s = isbn10to13(s);
  if (s.length !== 13 || !/^97[89]/.test(s)) return null;
  let sum = 0; for (let i = 0; i < 12; i++) sum += +s[i] * (i % 2 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === +s[12] ? s : null;
}
function isbn10to13(s) {
  const core = "978" + s.slice(0, 9);
  let sum = 0; for (let i = 0; i < 12; i++) sum += +core[i] * (i % 2 ? 3 : 1);
  return core + ((10 - (sum % 10)) % 10);
}

function isbn13to10(s) {
  if (!/^978\d{10}$/.test(s)) return null;
  const core = s.slice(3, 12);
  let sum = 0; for (let i = 0; i < 9; i++) sum += +core[i] * (10 - i);
  const c = (11 - (sum % 11)) % 11;
  return core + (c === 10 ? "X" : c);
}

async function fetchWithTimeout(url, ms = 8000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { return await fetch(url, { signal: c.signal }); } finally { clearTimeout(t); }
}

function cleanText(s) { return String(s || "").replace(/[\u0080-\u009f]/g, "").replace(/\s+/g, " ").replace(/\s*[\/:;,.]\s*$/, "").trim(); }
function flipName(n) { n = cleanText(n); const m = n.match(/^([^,]+),\s*(.+)$/); return m ? `${m[2]} ${m[1]}` : n; }

/** Hörbuch erkennen: Umfang, Inhaltstyp, Medium, Untertitel und Verlag zusammen ansehen */
function isAudioRecord(text) {
  return /\bCDs?\b|Audio|MP3|Hörbuch|Hörverl|Hörspiel|gesprochenes Wort|\bmin\b/i.test(text || "");
}

async function lookupDNB(isbn) {
  const url = `https://services.dnb.de/sru/dnb?version=1.1&operation=searchRetrieve&query=num%3D${isbn}&recordSchema=MARC21-xml&maximumRecords=10`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) return null;
  const xml = new DOMParser().parseFromString(await res.text(), "application/xml");
  // Die Suche liefert manchmal zuerst einen anderen Band – den Datensatz mit genau dieser ISBN nehmen
  const recs = [...xml.getElementsByTagNameNS("*", "record")].filter(r => r.getAttribute("type") === "Bibliographic");
  const hasIsbn = r => [...r.getElementsByTagNameNS("*", "datafield")].filter(d => d.getAttribute("tag") === "020")
    .some(d => [...d.getElementsByTagNameNS("*", "subfield")].some(sf => sf.getAttribute("code") === "a" && isbnFromCode(sf.textContent) === isbn));
  const rec = recs.find(hasIsbn) || null;
  if (!rec) return null;
  const fields = tag => [...rec.getElementsByTagNameNS("*", "datafield")].filter(d => d.getAttribute("tag") === tag);
  const sub = (df, code) => [...df.getElementsByTagNameNS("*", "subfield")].filter(s => s.getAttribute("code") === code).map(s => s.textContent);
  const first = (tag, code) => { for (const f of fields(tag)) { const v = sub(f, code)[0]; if (v) return cleanText(v); } return ""; };

  const title = first("245", "a");
  if (!title) return null;
  const authors = [];
  for (const f of [...fields("100"), ...fields("700")]) {
    const roles = sub(f, "4").join(" ");
    if (f.getAttribute("tag") === "700" && roles && !/aut/.test(roles)) continue;
    const n = sub(f, "a")[0]; if (n) authors.push(flipName(n));
  }
  const narrators = fields("700").filter(f => /nrt|spk/.test(sub(f, "4").join(" "))).map(f => flipName(sub(f, "a")[0] || ""));
  const extent = [...fields("300")].map(f => sub(f, "a").join(" ")).join(" ");
  const isAudio = isAudioRecord([extent, first("336", "a"), first("337", "a"), first("245", "b"), first("264", "b")].join(" ")) || /Hörbuch/i.test(first("245", "b"));
  const genres = [
    ...fields("655").map(f => sub(f, "a")[0]),
    ...fields("650").map(f => sub(f, "a")[0]),
    ...fields("689").map(f => sub(f, "a")[0]),
    first("245", "b"),
    ...fields("082").flatMap(f => sub(f, "a")).map(d => "DDC:" + d),
  ].filter(Boolean).map(cleanText);
  const lang = first("041", "a");
  let series = first("490", "a"), seriesNo = first("490", "v");
  if (!series) { series = first("830", "a") || first("800", "t"); seriesNo = first("830", "v") || first("800", "v"); }

  return {
    title, subtitle: first("245", "b"),
    authors: [...new Set(authors)].join("; "),
    narrators: narrators.filter(Boolean).join("; "),
    publisher: first("264", "b") || first("260", "b"),
    year: (first("264", "c") || first("260", "c")).match(/\d{4}/)?.[0] || "",
    pages: isAudio ? "" : (extent.match(/(\d+)\s*(Seiten|S\.)/)?.[1] || ""),
    language: { ger: "Deutsch", eng: "Englisch", fre: "Französisch", ita: "Italienisch", spa: "Spanisch" }[lang] || lang,
    series, series_no: seriesNo,
    format: isAudio ? "hoerbuch" : "buch",
    genres: [...new Set(genres)].join(" | "),
    isbn, source: "dnb",
  };
}

async function lookupOpenLibrary(isbn) {
  const res = await fetchWithTimeout(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`);
  if (!res.ok) return null;
  const d = (await res.json())[`ISBN:${isbn}`];
  if (!d) return null;
  return {
    title: d.title, subtitle: d.subtitle || "",
    authors: (d.authors || []).map(a => a.name).join("; "),
    publisher: (d.publishers || []).map(p => p.name)[0] || "",
    year: String(d.publish_date || "").match(/\d{4}/)?.[0] || "",
    pages: d.number_of_pages || "",
    genres: (d.subjects || []).slice(0, 12).map(s => s.name).join(" | "),
    isbn, source: "openlibrary",
    _covers: [d.cover?.large, d.cover?.medium, `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`].filter(Boolean),
  };
}

async function lookupGoogle(isbn) {
  const res = await fetchWithTimeout(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}`);
  if (!res.ok) return null;
  const v = (await res.json()).items?.[0]?.volumeInfo;
  if (!v) return null;
  const img = v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail;
  return {
    title: v.title, subtitle: v.subtitle || "",
    authors: (v.authors || []).join("; "),
    publisher: v.publisher || "", year: String(v.publishedDate || "").slice(0, 4),
    pages: v.pageCount || "",
    language: { de: "Deutsch", en: "Englisch", fr: "Französisch", it: "Italienisch" }[v.language] || v.language || "",
    genres: (v.categories || []).join(" | "),
    isbn, source: "google",
    _covers: img ? [img.replace(/^http:/, "https:").replace("&edge=curl", "")] : [],
  };
}

/** Prüft, ob ein Bild wirklich existiert (DNB liefert sonst eine Fehlerseite) */
function imageExists(url) {
  return new Promise(resolve => {
    const img = new Image(); let done = false;
    const end = ok => { if (!done) { done = true; resolve(ok && img.naturalWidth > 20); } };
    img.onload = () => end(true); img.onerror = () => end(false);
    setTimeout(() => end(false), 6000);
    img.referrerPolicy = "no-referrer"; img.src = url;
  });
}

async function lookupIsbn(isbn) {
  const results = [];
  for (const fn of [lookupDNB, lookupOpenLibrary, lookupGoogle]) {
    try { const r = await fn(isbn); if (r) results.push(r); } catch (e) { console.warn(fn.name, e); }
    // DNB reicht meist – die anderen nur fragen, wenn noch Wichtiges fehlt
    if (results.length && results[0].authors && results.length >= 1 && fn === lookupDNB) break;
  }
  if (!results.length) return null;
  const merged = { ...results[0] };
  for (const r of results.slice(1)) for (const [k, v] of Object.entries(r)) if (!merged[k] && v) merged[k] = v;
  // Cover suchen: Amazon (beste Qualität), Open Library, Google
  const i10 = isbn13to10(isbn);
  const covers = [
    i10 && `https://images-na.ssl-images-amazon.com/images/P/${i10}.01.L.jpg`,
    ...results.flatMap(r => r._covers || []),
    `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`,
    `https://books.google.com/books/content?vid=ISBN${isbn}&printsec=frontcover&img=1&zoom=1`,
  ].filter(Boolean);
  for (const c of [...new Set(covers)]) { if (await imageExists(c)) { merged.cover_url = c; break; } }
  delete merged._covers;
  // Verlagsreihen („dtv 21412“, „Goldmann Taschenbuch“) sind keine echten Serien
  if (merged.series) {
    const m = merged.series.match(/(\d+)\.\s*Band (?:der|des|von)\s+(.+)$/i);
    if (m) { merged.series = m[2].replace(/-?Serie$/i, "").trim(); merged.series_no = m[1]; }
    if (/^(dtv|btb|rororo|heyne|goldmann|fischer|knaur|piper|ullstein|diogenes|detebe|suhrkamp|insel|reclam|blanvalet|lübbe|bastei|kiwi|list|aufbau|droemer|penguin|ravensburger)\b|taschenbuch/i.test(merged.series)
        || Number(merged.series_no) >= 300) { merged.series = ""; merged.series_no = ""; }
  }
  merged.category = categorize(merged);
  return merged;
}

/* ---------- 6b. Cover-Foto erkennen (Gemini) ---------- */
const GEMINI_KEY_STORE = "bibliothek-gemini-key";
const GEMINI_MODEL_STORE = "bibliothek-gemini-model";
const GEMINI_API = "https://generativelanguage.googleapis.com/v1beta";

/** Passende, schnelle Gemini-Modelle suchen – als Rangliste, damit bei Überlastung
    automatisch auf ein anderes ausgewichen werden kann (Namen ändern sich mit der Zeit) */
async function pickGeminiModels(key) {
  const res = await fetchWithTimeout(`${GEMINI_API}/models?pageSize=200&key=${encodeURIComponent(key)}`, 10000);
  if (res.status === 400 || res.status === 403) throw new Error("Der Schlüssel wird von Google nicht akzeptiert.");
  if (!res.ok) throw new Error("Google antwortet nicht (" + res.status + ").");
  const models = ((await res.json()).models || [])
    .filter(m => (m.supportedGenerationMethods || []).includes("generateContent"))
    .map(m => m.name.replace(/^models\//, ""))
    .filter(n => /flash/.test(n) && !/image|tts|audio|live|embed|thinking|exp|native/.test(n));
  const rank = n => n === "gemini-flash-latest" ? 0 : n === "gemini-flash-lite-latest" ? 1 : /preview/.test(n) ? 3 : 2;
  const sorted = models.sort((x, y) => rank(x) - rank(y) || y.localeCompare(x, "en", { numeric: true }));
  return sorted.length ? sorted.slice(0, 6) : ["gemini-flash-latest"];
}
function storedModels() {
  try { const l = JSON.parse(localStorage.getItem(GEMINI_MODEL_STORE)); if (Array.isArray(l) && l.length) return l; } catch (_) {}
  return null;
}

/** Foto verkleinern (spart Zeit und Datenvolumen) → JPEG als Base64 */
function shrinkImage(file, max = 1200, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL("image/jpeg", quality).split(",")[1]);
    };
    img.onerror = () => reject(new Error("Foto konnte nicht gelesen werden."));
    img.src = URL.createObjectURL(file);
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function geminiRequest(base64, customPrompt) {
  const key = localStorage.getItem(GEMINI_KEY_STORE);
  if (!key) throw new Error("NOKEY");
  let models = storedModels();
  if (!models) { models = await pickGeminiModels(key); localStorage.setItem(GEMINI_MODEL_STORE, JSON.stringify(models)); }
  const prompt = `Das Foto zeigt ein Buch, eine Hörbuch-CD oder dessen Cover bzw. Buchrücken.
Lies die Angaben ab und antworte NUR mit JSON in genau dieser Form:
{"title":"","subtitle":"","authors":[""],"publisher":"","isbn":"","format":"buch","language":"","series":"","series_no":"","category":""}
Regeln: Titel so schreiben wie auf dem Cover, aber in normaler Groß-/Kleinschreibung.
"format" ist "buch" oder "hoerbuch". "isbn" nur, wenn eine ISBN-Nummer lesbar ist.
"category" ist genau eine aus: ${CATEGORIES.join(", ")}.
Unbekanntes leer lassen. Ist kein Buch erkennbar, "title" leer lassen.`;
  const body = JSON.stringify({
    contents: [{ parts: [{ text: customPrompt || prompt }, { inline_data: { mime_type: "image/jpeg", data: base64 } }] }],
    generationConfig: { responseMimeType: "application/json", temperature: 0.1 },
  });

  let lastStatus = 0;
  // Jedes Modell bis zu 2x versuchen; bei Überlastung (503 u. ä.) kurz warten, dann das nächste Modell
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const c = new AbortController(); const t = setTimeout(() => c.abort(), 45000);
      let res;
      try {
        res = await fetch(`${GEMINI_API}/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
          { method: "POST", signal: c.signal, headers: { "Content-Type": "application/json" }, body });
      } catch (e) { lastStatus = -1; await sleep(1200); continue; }
      finally { clearTimeout(t); }
      lastStatus = res.status;
      if (res.ok) {
        // funktionierendes Modell nach vorne
        localStorage.setItem(GEMINI_MODEL_STORE, JSON.stringify([model, ...models.filter(m => m !== model)]));
        const j = await res.json();
        const text = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("");
        try { return JSON.parse(text.replace(/^```(json)?|```$/g, "").trim()); }
        catch (_) { throw new Error("Die Antwort der KI war unverständlich – bitte noch einmal fotografieren."); }
      }
      if (res.status === 400 || res.status === 403) throw new Error("Google lehnt den Schlüssel ab – unter „Mehr“ prüfen.");
      if (res.status === 404 || res.status === 429) break;          // gleich nächstes Modell
      await sleep(attempt ? 2500 : 1200);                            // 500/503/504: kurz warten
    }
  }
  if (lastStatus === 404) localStorage.removeItem(GEMINI_MODEL_STORE);
  if (lastStatus === 429) throw new Error("Tageslimit bei Google erreicht – später noch einmal versuchen.");
  if (lastStatus === -1) throw new Error("Keine Antwort von Google (Internet?).");
  throw new Error("Google ist gerade überlastet – bitte in einer Minute noch einmal versuchen.");
}

/** ISBN-Ziffern aus einem Foto lesen (Rückseite, Impressum) – für Bücher ohne Barcode */
async function readIsbnFromPhoto(file) {
  if (!localStorage.getItem(GEMINI_KEY_STORE)) { toast("Zuerst unter „Mehr“ den Gemini-Schlüssel eintragen."); return null; }
  toast("Lese die ISBN vom Foto …");
  const prompt = `Auf dem Foto steht irgendwo eine ISBN-Nummer (z. B. "ISBN 978-3-442-31446-1" auf der Rückseite oder im Impressum).
Antworte NUR mit JSON: {"isbn":"","alle":[""]}
"isbn": die ISBN des Buches nur als Ziffern (bei ISBN-10 darf am Ende X stehen), ohne Bindestriche und Leerzeichen.
"alle": alle ISBN-Nummern, die auf dem Foto zu sehen sind. Keine erfinden – wenn keine lesbar ist, leer lassen.`;
  try {
    const r = await geminiRequest(await shrinkImage(file, 1600, 0.9), prompt);
    const cands = [r.isbn, ...(Array.isArray(r.alle) ? r.alle : [])].filter(Boolean);
    const isbn = cands.map(isbnFromCode).find(Boolean);
    if (!isbn) { toast(cands.length ? `Gelesen: ${cands[0]} – das ist keine gültige ISBN. Bitte näher fotografieren.` : "Keine ISBN auf dem Foto gefunden."); return null; }
    return isbn;
  } catch (e) { toast(e.message === "NOKEY" ? "Kein Gemini-Schlüssel eingetragen." : e.message); return null; }
}

/** ISBN zu Titel/Autor suchen: zuerst DNB, dann Open Library */
async function findIsbnByTitle(title, author, wantAudio = false) {
  const tk = titleKey(title);
  const last = lastNames(author)[0] || "";
  try {
    const q = `tit="${title.replace(/"/g, "")}"` + (last ? ` and per=${last}` : "");
    const res = await fetchWithTimeout(`https://services.dnb.de/sru/dnb?version=1.1&operation=searchRetrieve&query=${encodeURIComponent(q)}&recordSchema=MARC21-xml&maximumRecords=15`);
    if (res.ok) {
      const xml = new DOMParser().parseFromString(await res.text(), "application/xml");
      const recs = [...xml.getElementsByTagNameNS("*", "record")].filter(r => r.getAttribute("type") === "Bibliographic");
      let fallback = null;
      for (const r of recs) {
        const df = tag => [...r.getElementsByTagNameNS("*", "datafield")].filter(d => d.getAttribute("tag") === tag);
        const sub = (d, code) => [...d.getElementsByTagNameNS("*", "subfield")].filter(s => s.getAttribute("code") === code).map(s => s.textContent);
        const isbn = df("020").flatMap(d => sub(d, "a")).map(isbnFromCode).find(Boolean);
        if (!isbn) continue;
        // Buch und Hörbuch nicht verwechseln
        const extent = df("300").flatMap(d => sub(d, "a")).join(" ");
        if (/Online-Ressource/i.test(extent)) continue; // Downloads/E-Books überspringen
        if (isAudioRecord([extent, ...["336", "337", "264"].flatMap(t => df(t).flatMap(d => sub(d, t === "264" ? "b" : "a"))), ...df("245").flatMap(d => sub(d, "b"))].join(" ")) !== wantAudio) continue;
        const t = titleKey(cleanText(df("245").flatMap(d => sub(d, "a"))[0] || ""));
        if (t === tk) return isbn;
        if (!fallback && tk && (t.includes(tk) || tk.includes(t))) fallback = isbn;
      }
      if (fallback) return fallback;
    }
  } catch (e) { console.warn("DNB-Suche", e); }
  try {
    const res = await fetchWithTimeout(`https://openlibrary.org/search.json?title=${encodeURIComponent(title)}${last ? "&author=" + encodeURIComponent(last) : ""}&limit=5&fields=title,isbn`);
    if (res.ok) {
      for (const d of (await res.json()).docs || []) {
        if (titleKey(d.title) !== tk) continue;
        const isbn = (d.isbn || []).map(isbnFromCode).find(Boolean);
        if (isbn) return isbn;
      }
    }
  } catch (e) { console.warn("OL-Suche", e); }
  return null;
}

async function handleCoverPhoto(file) {
  if (!localStorage.getItem(GEMINI_KEY_STORE)) {
    toast("Zuerst unter „Mehr“ den Gemini-Schlüssel eintragen.");
    showView("more"); $("#gemini-key").focus();
    return;
  }
  const status = $("#photo-status");
  status.textContent = "Lese das Cover …"; status.classList.remove("hidden");
  try {
    const ai = await geminiRequest(await shrinkImage(file));
    const ownCover = "data:image/jpeg;base64," + await shrinkImage(file, 360, 0.72);
    if (!ai.title) { status.textContent = "Auf dem Foto wurde kein Buch erkannt – bitte näher und gerade fotografieren."; return; }
    const authors = (Array.isArray(ai.authors) ? ai.authors : [ai.authors]).filter(Boolean).join("; ");
    status.textContent = `Erkannt: „${ai.title}“ – suche Buchdaten …`;
    let isbn = isbnFromCode(ai.isbn || "") || await findIsbnByTitle(ai.title, authors, ai.format === "hoerbuch");
    let data = isbn ? await lookupIsbn(isbn) : null;
    // Gefundene Daten nur nehmen, wenn der Titel wirklich passt
    if (data && titleKey(data.title) !== titleKey(ai.title) && !titleKey(data.title).includes(titleKey(ai.title))) data = null;
    if (!data) {
      data = {
        title: ai.title, subtitle: ai.subtitle, authors, publisher: ai.publisher,
        series: ai.series, series_no: ai.series_no, language: ai.language,
        format: ai.format === "hoerbuch" ? "hoerbuch" : "buch",
        category: CATEGORIES.includes(ai.category) ? ai.category : "", source: "hand",
      };
    } else if (CATEGORIES.includes(ai.category) && ai.category !== "Sonstiges") {
      data.category = ai.category; // die KI kennt das Buch meist besser als die Katalog-Schlagworte
    }
    if (!data.cover_url) data.cover_url = ownCover; // kein Verlags-Cover gefunden → eigenes Foto
    data.location = $("#default-loc").value;
    status.classList.add("hidden");
    openSheet(data, true);
    if (data.source === "hand") toast("Nur vom Foto gelesen – ISBN nachtragen ergänzt Daten und Cover.");
  } catch (e) {
    status.textContent = e.message === "NOKEY" ? "Kein Gemini-Schlüssel eingetragen." : e.message;
  }
}

/* ---------- 7. Automatische Kategorie ---------- */
const CAT_RULES = [
  ["Kinder & Jugend", /kinderbuch|jugendbuch|kinder- und jugend|kinder und jugend|bilderbuch|kinderliteratur|jugendliteratur|children|juvenile|young adult|\bya\b|ddc:k\b/],
  ["Krimi & Thriller", /krimi|thriller|kriminal|detektiv|mystery|suspense|crime|spionage|psychothriller/],
  ["Fantasy & Science-Fiction", /fantasy|science.?fiction|sci.?fi|dystop|utopi|zukunftsroman|space opera/],
  ["Biografie & Erinnerungen", /biograf|biograph|memoir|erinnerungen|lebenserinnerung|tagebuch|ddc:92\d/],
  ["Kochen & Genuss", /kochbuch|kochen|rezept|backen|cookbook|cooking|wein|getränk|food|ddc:641/],
  ["Reisen, Wandern & Natur", /reise|wander|bergsteig|alpin|klettern|travel|hiking|natur|tiere|garten|outdoor|landschaft|berg|ddc:91\d|ddc:58\d|ddc:59\d|ddc:635/],
  ["Wirtschaft & Finanzen", /wirtschaft|finanz|management|unternehm|geld|börse|aktien|invest|business|economics|bank|marketing|führung|steuer|vertrieb|verkauf|ddc:33\d|ddc:65\d/],
  ["Psychologie & Ratgeber", /psycholog|ratgeber|selbsthilfe|self.help|persönlichkeit|lebenshilfe|achtsam|beziehung|erziehung|motivation|personal development|ddc:15\d/],
  ["Gesundheit & Sport", /gesundheit|medizin|fitness|sport|yoga|health|ernährung|laufen|radfahren|mountainbike|ddc:61\d|ddc:79\d/],
  ["Geschichte & Politik", /geschichte|histor|politik|krieg|politic|history|zeitgeschichte|gesellschaft|ddc:9\d\d|ddc:32\d/],
  ["Kunst, Musik & Fotografie", /kunst|musik|fotograf|photograph|malerei|architektur|music|\bart\b|design|ddc:7[0-8]\d/],
  ["Wissenschaft & Technik", /wissenschaft|physik|chemie|biologie|mathematik|technik|informatik|computer|science|technology|astronom|ddc:5\d\d|ddc:6\d\d|ddc:00\d/],
  ["Religion & Philosophie", /religion|philosoph|theolog|spiritual|bibel|glaube|ddc:1\d\d|ddc:2\d\d/],
  ["Roman", /roman|erzählung|erzählende|belletristik|novel|fiction|literatur|literature|gegenwartsliteratur|ddc:b\b|ddc:8\d\d/],
];
function categorize(b) {
  const hay = [b.genres, b.subtitle, b.title, b.series].join(" | ").toLowerCase();
  for (const [cat, re] of CAT_RULES) if (re.test(hay)) return cat;
  return "Sonstiges";
}

/* ---------- 8. Scanner & Schnellerfassung ---------- */
let qr = null, scanning = false, lastCode = "", lastCodeAt = 0, busy = false;
let scanCallback = null; // gesetzt, wenn nur eine ISBN fürs Formular gescannt wird
let scanHelpTimer = null;
const recent = [];

function addRecent(item) {
  recent.unshift(item); if (recent.length > 30) recent.pop();
  renderRecent();
}
function renderRecent() {
  $("#recent-wrap").classList.toggle("hidden", !recent.length);
  $("#recent-list").innerHTML = recent.map(r => r.notFound
    ? `<li class="book" data-isbn="${esc(r.isbn)}"><div class="cover"><span class="ph">?</span></div><div class="info"><div class="t">ISBN ${esc(r.isbn)}</div><div class="a">Nicht gefunden – antippen zum Erfassen</div></div></li>`
    : bookItemHTML(books.find(b => b.id === r.id) || r)).join("");
}

function scanMsg(html, kind) {
  const el = $("#scan-toast");
  el.className = "scan-toast " + (kind || "");
  el.innerHTML = html;
}

async function openScanner(callback) {
  if (!window.Html5Qrcode) { toast("Scanner konnte nicht geladen werden – Internet prüfen."); return; }
  scanCallback = typeof callback === "function" ? callback : null;
  $("#scanner").classList.remove("hidden");
  $("#scan-toast").classList.add("hidden");
  $("#scan-hint").textContent = scanCallback ? "ISBN-Barcode auf der Rückseite scannen" : $("#quick-mode").checked
    ? `Schnellerfassung → ${LOC_LABEL[$("#default-loc").value]}`
    : "Barcode in den Rahmen halten";
  await startCamera();
}

async function startCamera() {
  if (scanning) return;
  try {
    const F = window.Html5QrcodeSupportedFormats;
    // Bewährte ZXing-Erkennung (die eingebaute Browser-Erkennung ist am iPhone unzuverlässig)
    qr = qr || new Html5Qrcode("reader", { formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A], verbose: false,
      experimentalFeatures: { useBarCodeDetectorIfSupported: false } });
    await qr.start({ facingMode: "environment" }, {
      fps: 10,
      qrbox: (w, h) => ({ width: Math.floor(Math.min(w * 0.9, 420)), height: Math.floor(Math.min(h * 0.35, 200)) }),
      disableFlip: true,
      // höhere Auflösung + Dauerfokus: dünne ISBN-Striche werden sonst am iPhone oft nicht erkannt
      videoConstraints: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 }, advanced: [{ focusMode: "continuous" }] },
    }, onScan, () => {});
    scanning = true;
    // Nach 12 Sekunden ohne Erfolg einen Tipp zeigen
    clearTimeout(scanHelpTimer);
    scanHelpTimer = setTimeout(() => {
      if (scanning) {
        $("#scan-hint").innerHTML = '<span class="scan-hint-warn">Noch kein Barcode erkannt.</span>';
        scanMsg("Der Barcode ist nicht lesbar. Tipps: Buch 15–20 cm entfernt halten, Licht ohne Spiegelung – oder „📷 Foto machen“ tippen.", "err");
      }
    }, 12000);
  } catch (e) {
    console.error(e);
    closeScanner();
    toast(/Permission|NotAllowed/i.test(String(e)) ? "Kamera-Zugriff wurde nicht erlaubt (Einstellungen → Safari → Kamera)." : "Kamera konnte nicht gestartet werden.");
  }
}

async function closeScanner() {
  $("#scanner").classList.add("hidden");
  scanCallback = null;
  clearTimeout(scanHelpTimer);
  if (qr && scanning) { try { await withTimeout(qr.stop(), 1500); } catch (_) {} }
  scanning = false;
}

async function onScan(code) {
  const now = Date.now();
  if (busy || (code === lastCode && now - lastCodeAt < 5000)) return;
  lastCode = code; lastCodeAt = now;
  const isbn = isbnFromCode(code);
  if (!isbn) { scanError(`Barcode gelesen (${esc(code)}), aber das ist keine ISBN – z. B. ein Preis- oder Händlercode. „Foto machen“ und die ISBN-Nummer im Buch fotografieren.`); return; }
  vibrate(40);
  clearTimeout(scanHelpTimer);
  $("#scan-hint").textContent = "Erkannt: " + isbn;
  if (scanCallback) { const cb = scanCallback; scanCallback = null; await closeScanner(); cb(isbn); return; }
  const quick = $("#quick-mode").checked;
  if (!quick) await closeScanner();
  await handleIsbn(isbn, quick);
}

/** Promise mit Zeitlimit – damit nichts endlos hängt (iPhone-Kamera bleibt manchmal stecken) */
function withTimeout(promise, ms, fallback = null) {
  return Promise.race([promise, new Promise(r => setTimeout(() => r(fallback), ms))]);
}

/** Foto in handliche Größe bringen (iPhone-Fotos sind 12+ Megapixel) */
async function photoToBlob(file, max = 1800) {
  const b64 = await shrinkImage(file, max, 0.92);
  const bin = atob(b64); const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new File([arr], "foto.jpg", { type: "image/jpeg" });
}

function scanError(text) {
  scanMsg(text, "err");
  $("#scan-hint").textContent = "Nochmal versuchen – oder „Fertig“";
  vibrate([80, 60, 80]);
}

/** Ausweg im Scanner: Foto machen → erst Barcode im Foto suchen, sonst ISBN-Ziffern per KI lesen */
async function scanFromPhoto(file) {
  $("#scan-hint").textContent = "Werte Foto aus …";
  scanMsg("Foto wird ausgewertet …");
  try {
    // Live-Kamera anhalten – mit Zeitlimit, falls sie nach dem Fotografieren hängt
    if (qr && scanning) { await withTimeout(qr.stop().catch(() => {}), 1500); scanning = false; }
    const img = await photoToBlob(file).catch(() => file);
    let code = null;
    try {
      const F = window.Html5QrcodeSupportedFormats;
      const tmp = new Html5Qrcode("scanfile-tmp", { formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A], verbose: false });
      code = await withTimeout(tmp.scanFile(img, false), 8000);
    } catch (_) { code = null; }
    let isbn = code ? isbnFromCode(code) : null;
    if (!isbn && localStorage.getItem(GEMINI_KEY_STORE)) {
      scanMsg("Kein Barcode im Foto – lese die ISBN-Ziffern …");
      isbn = await withTimeout(readIsbnFromPhoto(file), 60000);
    }
    if (!isbn) {
      scanError(code
        ? `Barcode gelesen (${esc(code)}), aber das ist keine ISBN. Bitte die ISBN-Nummer im Buch fotografieren (meist Rückseite oder Impressum).`
        : "Im Foto war keine ISBN lesbar. Tipp: Barcode bzw. ISBN-Nummer formatfüllend und scharf fotografieren.");
      if (!$("#scanner").classList.contains("hidden")) startCamera();
      return;
    }
    const cb = scanCallback;
    const quick = $("#quick-mode").checked && !cb;
    lastCode = isbn; lastCodeAt = Date.now();
    if (quick) {
      $("#scan-hint").textContent = "Erkannt: " + isbn;
      await handleIsbn(isbn, true);
      if (!$("#scanner").classList.contains("hidden")) startCamera(); // weiter scannen
      return;
    }
    await closeScanner();
    if (cb) cb(isbn); else await handleIsbn(isbn, false);
  } catch (e) {
    console.error(e);
    scanError("Das Foto konnte nicht ausgewertet werden: " + esc(e.message || e));
  }
}

async function handleIsbn(isbn, quick) {
  busy = true;
  const dup = books.find(b => b.isbn === isbn);
  if (dup) {
    busy = false;
    if (quick) { scanMsg(`<b>Hast du schon:</b> ${esc(dup.title)} (${esc(LOC_LABEL[dup.location])})`, "dup"); vibrate([60, 60, 60]); return; }
    openSheet(dup, false);
    $("#dup-warning").innerHTML = `<b>Hast du schon!</b> Steht im ${esc(LOC_LABEL[dup.location])}.`;
    $("#dup-warning").classList.remove("hidden");
    return;
  }
  if (quick) scanMsg(`Suche ${esc(isbn)} …`);
  else toast("Suche Buchdaten …");
  let data = null;
  try { data = await lookupIsbn(isbn); } catch (e) { console.warn(e); }
  busy = false;

  if (!data) {
    if (quick) { scanMsg(`ISBN ${esc(isbn)} nicht gefunden – liegt unter „Gerade erfasst“ zum Nachtragen.`, "err"); addRecent({ notFound: true, isbn }); return; }
    toast("Keine Buchdaten gefunden – bitte von Hand ergänzen.");
    openSheet({ isbn, format: "buch", location: $("#default-loc").value, source: "hand" }, true);
    return;
  }
  data.location = data.format === "hoerbuch" ? $("#default-loc").value : $("#default-loc").value;
  if (quick) {
    const similar = findDuplicates(data);
    try {
      const row = await store.insert(data);
      books.push(row); addRecent(row); renderList();
      scanMsg(`<b>✓ ${esc(row.title)}</b><br>${esc(row.authors || "")} · ${esc(row.category)}` +
        (similar.length ? `<br><i>Ähnlicher Titel schon vorhanden: ${esc(similar[0].title)} (${esc(FORMAT_LABEL[similar[0].format])})</i>` : ""), similar.length ? "dup" : "ok");
    } catch (e) { scanMsg(esc(dbError(e)), "err"); }
  } else {
    openSheet(data, true);
  }
}

/* ---------- 9. Audible-Import ---------- */
function parseDelimited(text) {
  text = text.replace(/^﻿/, "");
  const firstLine = text.split(/\r?\n/, 1)[0];
  const delim = (firstLine.match(/\t/g) || []).length > (firstLine.match(/,/g) || []).length ? "\t" : (firstLine.includes(";") && !firstLine.includes(",") ? ";" : ",");
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"' && cell === "") q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = (rows.shift() || []).map(h => h.trim().toLowerCase());
  return rows.filter(r => r.some(x => x.trim())).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

function listText(v) {
  if (Array.isArray(v)) return v.map(x => (typeof x === "object" ? x.name || x.title || "" : x)).filter(Boolean).join("; ");
  return String(v ?? "").split(/\s*,\s*/).filter(Boolean).join("; ");
}

function audibleToBook(r) {
  const get = (...keys) => { for (const k of keys) if (r[k] !== undefined && r[k] !== null && r[k] !== "") return r[k]; return ""; };
  let series = get("series_title", "series");
  if (Array.isArray(series)) series = series[0]?.title || "";
  const finished = /^(true|1|yes)$/i.test(String(get("is_finished")));
  const pct = parseFloat(get("percent_complete")) || 0;
  let genres = get("genres", "categories");
  if (Array.isArray(genres)) genres = genres.map(g => g.name || g).join(" | ");
  const b = {
    title: cleanText(get("title")), subtitle: cleanText(get("subtitle")),
    authors: listText(get("authors", "author")),
    narrators: listText(get("narrators", "narrator")),
    series: cleanText(series), series_no: String(get("series_sequence")),
    asin: String(get("asin")).trim(),
    duration_min: get("runtime_length_min"),
    year: String(get("release_date")).slice(0, 4),
    cover_url: get("cover_url"),
    genres: String(genres),
    format: "hoerbuch", location: "audible",
    status: finished ? "gelesen" : pct > 0 ? "lese_gerade" : "ungelesen",
    source: "audible",
  };
  b.category = audibleCategory(b.genres) || categorize(b);
  return b;
}

/** Kindle-Export (tools/kindle_export.py) → Buch-Datensatz */
function kindleToBook(r) {
  let title = cleanText(r.title), subtitle = "";
  const m = title.match(/^(.+?):\s+(.+)$/);  // „Titel: Untertitel“
  if (m) { title = m[1]; subtitle = m[2].replace(/^Roman$/i, ""); }
  const b = {
    title, subtitle,
    authors: listText(r.authors),
    asin: String(r.asin || "").trim(),
    publisher: cleanText(r.publisher),
    year: String(r.publication_date || "").slice(0, 4),
    cover_url: r.cover_url || "",
    genres: (r.bisac || []).join(" | "),
    format: "ebook", location: "digital",
    status: r.is_read ? "gelesen" : "ungelesen",
    source: "kindle",
  };
  // Reihe am Ende: „Verblendung (Millennium Trilogie, Band 1)“ → Reihe + Band, Klammer aus dem Titel
  const SERIES_RE = /\s*\(([^()]+?),?\s+(?:Band\s+)?(\d+)\)\s*$/i;
  for (const f of ["subtitle", "title"]) {
    const s2 = b[f].match(SERIES_RE);
    if (s2) { b.series = s2[1]; b.series_no = s2[2]; b[f] = b[f].replace(SERIES_RE, ""); break; }
  }
  b.category = bisacCategory(r.bisac) || categorize(b);
  return b;
}

/** BISAC-Codes (Amazon-Warengruppen) → eigene Kategorie. Erster passender Code gewinnt. */
const BISAC_MAP = [
  [/^(JUV|JNF|YAF|YAN)/, "Kinder & Jugend"],
  [/^FIC(022|031|030|006)/, "Krimi & Thriller"],
  [/^FIC(028|009|010|024)/, "Fantasy & Science-Fiction"],
  [/^BIO/, "Biografie & Erinnerungen"],
  [/^(HIS|POL|SOC|LAW)/, "Geschichte & Politik"],
  [/^(BUS|ECO)/, "Wirtschaft & Finanzen"],
  [/^(PSY|SEL|FAM|EDU)/, "Psychologie & Ratgeber"],
  [/^(HEA|SPO|MED)/, "Gesundheit & Sport"],
  [/^(TRV|NAT|GAR)/, "Reisen, Wandern & Natur"],
  [/^CKB/, "Kochen & Genuss"],
  [/^(ART|MUS|PHO|ARC|PER)/, "Kunst, Musik & Fotografie"],
  [/^(SCI|TEC|COM|MAT)/, "Wissenschaft & Technik"],
  [/^(REL|PHI|OCC|BIB)/, "Religion & Philosophie"],
  [/^(FIC|POE|DRA|LCO|HUM|LIT)/, "Roman"],
];
function bisacCategory(codes) {
  codes = (codes || []).filter(c => !/^NON/.test(c));
  for (const [re, cat] of BISAC_MAP) if (codes.some(c => re.test(c))) return cat;
  return "";
}

/** Audible liefert mehrere Kategorie-Pfade („Geschichte > Militär | Liebesromane“).
    Entscheidend sind die Hauptkategorien – in dieser Rangfolge. */
const AUDIBLE_ROOTS = [
  ["Kinder & Jugend", /kinder|jugendlich|children|teen/],
  ["Krimi & Thriller", /krimi|thriller|mystery/],
  ["Fantasy & Science-Fiction", /science fiction|fantasy/],
  ["Biografie & Erinnerungen", /biograf|erinnerung|memoir/],
  ["Roman", /literatur|belletristik|liebesroman|comedy|humor|romance|fiction/],
  ["Geschichte & Politik", /geschichte|politik|sozialwiss|history|politic/],
  ["Wirtschaft & Finanzen", /geld|finanz|business|karriere|money/],
  ["Psychologie & Ratgeber", /beziehung|persönlichkeit|elternschaft|psycholog|self/],
  ["Gesundheit & Sport", /gesundheit|wellness|sport|health/],
  ["Wissenschaft & Technik", /wissenschaft|technik|computer|technolog|science/],
  ["Reisen, Wandern & Natur", /reise|tourismus|travel|natur/],
  ["Religion & Philosophie", /religion|spiritual|philosoph/],
  ["Kunst, Musik & Fotografie", /kunst|musik|unterhaltung|arts/],
  ["Kochen & Genuss", /essen|trinken|koch|food/],
];
function audibleCategory(genres) {
  const roots = String(genres || "").split("|").map(g => g.split(">")[0].trim().toLowerCase()).filter(Boolean);
  if (!roots.length) return "";
  for (const [cat, re] of AUDIBLE_ROOTS) if (roots.some(r => re.test(r))) return cat;
  return "Sonstiges";
}

async function importAudible(file) {
  const out = $("#audible-result");
  out.textContent = "Lese Datei …";
  try {
    const text = await file.text();
    let rows;
    if (/^\s*[\[{]/.test(text)) { const j = JSON.parse(text); rows = Array.isArray(j) ? j : (j.items || j.library || []); }
    else rows = parseDelimited(text);
    const isKindle = rows.some(r => r && r.kindle);
    const what = isKindle ? "Kindle-Bücher" : "Hörbücher";
    const items = rows.map(isKindle ? kindleToBook : audibleToBook).filter(b => b.title);
    if (!items.length) { out.textContent = "In der Datei wurden keine Hörbücher oder Kindle-Bücher erkannt."; return; }
    const known = new Set(books.map(b => b.asin).filter(Boolean));
    const fresh = items.filter(b => !b.asin || !known.has(b.asin));
    // auch innerhalb der Datei doppelte ASINs entfernen
    const seen = new Set(); const unique = fresh.filter(b => !b.asin || (!seen.has(b.asin) && seen.add(b.asin)));
    if (!unique.length) { out.textContent = `Alle ${items.length} ${what} sind schon in der Bibliothek.`; return; }
    if (!confirm(`${unique.length} neue ${what} importieren?` + (items.length - unique.length ? ` (${items.length - unique.length} schon vorhanden)` : ""))) { out.textContent = ""; return; }
    out.textContent = "Importiere …";
    const rowsIn = await store.insertMany(unique);
    books.push(...rowsIn); renderList();
    out.textContent = `✓ ${rowsIn.length} ${what} importiert.` + (items.length - unique.length ? ` ${items.length - unique.length} waren schon da.` : "");
  } catch (e) { out.textContent = dbError(e); }
}

/* ---------- 10. Sicherung & Überblick ---------- */
function download(name, content, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const today = () => new Date().toISOString().slice(0, 10);

function exportCsv() {
  const cols = ["title", "subtitle", "authors", "format", "location", "status", "category", "series", "series_no", "narrators",
    "publisher", "year", "isbn", "asin", "pages", "duration_min", "lent_to", "notes"];
  const head = ["Titel", "Untertitel", "Autor", "Format", "Standort", "Status", "Kategorie", "Serie", "Band", "Sprecher",
    "Verlag", "Jahr", "ISBN", "ASIN", "Seiten", "Minuten", "Verliehen an", "Notizen"];
  const val = (b, c) => c === "format" ? FORMAT_LABEL[b[c]] : c === "location" ? LOC_LABEL[b[c]] : c === "status" ? STATUS_LABEL[b[c]] : b[c];
  const cell = v => { v = String(v ?? ""); return /[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  const lines = [head.join(";"), ...sortBooks([...books]).map(b => cols.map(c => cell(val(b, c))).join(";"))];
  download(`Bibliothek_${today()}.csv`, "﻿" + lines.join("\r\n"), "text/csv;charset=utf-8");
}
function exportJson() {
  download(`Bibliothek_Sicherung_${today()}.json`, JSON.stringify({ app: "bibliothek", version: 1, exported: new Date().toISOString(), books }, null, 1), "application/json");
}
async function restoreJson(file) {
  const out = $("#restore-result");
  try {
    const j = JSON.parse(await file.text());
    const list = (Array.isArray(j) ? j : j.books || []).filter(b => b && b.title);
    const fresh = list.filter(b => !findDuplicates({ ...b, id: undefined }).length);
    if (!fresh.length) { out.textContent = `Alle ${list.length} Titel sind schon vorhanden.`; return; }
    if (!confirm(`${fresh.length} Titel aus der Sicherung übernehmen? (${list.length - fresh.length} schon vorhanden)`)) return;
    const rows = await store.insertMany(fresh);
    books.push(...rows); renderList();
    out.textContent = `✓ ${rows.length} Titel eingespielt.`;
  } catch (e) { out.textContent = "Datei konnte nicht gelesen werden: " + (e.message || e); }
}

function renderStats() {
  const n = f => books.filter(f).length;
  const cats = {};
  for (const b of books) { const c = b.category || "Sonstiges"; cats[c] = (cats[c] || 0) + 1; }
  const top = Object.entries(cats).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const max = top[0]?.[1] || 1;
  $("#stats").innerHTML = [
    ["Titel gesamt", books.length], ["Bücher", n(b => b.format === "buch")], ["Hörbücher", n(b => b.format === "hoerbuch")],
    ["Wohnzimmer", n(b => b.location === "wohnzimmer")], ["Abstellraum", n(b => b.location === "abstellraum")], ["Gelesen", n(b => b.status === "gelesen")],
  ].map(([l, v]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join("") +
    (top.length ? `<div class="cat-bars">${top.map(([c, v]) => `<div class="cat-bar"><span>${esc(c)}</span><span>${v}</span><i style="width:${(v / max) * 100}%"></i></div>`).join("")}</div>` : "");
}

/* ---------- Bedienung verdrahten ---------- */
function showView(name) {
  $$(".view").forEach(v => v.classList.toggle("hidden", v.id !== "view-" + name));
  $$(".tab").forEach(t => t.classList.toggle("active", t.dataset.view === name));
  window.scrollTo(0, 0);
}

function wireUi() {
  $$(".tab").forEach(t => t.onclick = () => showView(t.dataset.view));
  $$("[data-goto]").forEach(b => b.onclick = () => showView(b.dataset.goto));

  $("#q").addEventListener("input", debounce(e => { filt.q = e.target.value; showLimit = 150; renderList(); }, 120));
  $$("#loc-chips .chip").forEach(c => c.onclick = () => {
    $$("#loc-chips .chip").forEach(x => x.classList.toggle("active", x === c));
    filt.loc = c.dataset.loc; renderList();
  });
  const updateFilterCount = () => {
    const n = ["format", "category", "status"].filter(k => filt[k]).length;
    $("#filter-count").textContent = n; $("#filter-count").classList.toggle("hidden", !n);
  };
  for (const [id, key] of [["#f-format", "format"], ["#f-category", "category"], ["#f-status", "status"], ["#f-sort", "sort"]])
    $(id).onchange = e => { filt[key] = e.target.value; updateFilterCount(); renderList(); };
  $("#btn-filter").onclick = () => {
    const open = $("#filters").classList.toggle("hidden") === false;
    $("#btn-filter").setAttribute("aria-expanded", open);
  };

  const openFromList = e => {
    const li = e.target.closest(".book"); if (!li) return;
    if (li.dataset.isbn) { openSheet({ isbn: li.dataset.isbn, format: "buch", location: $("#default-loc").value, source: "hand" }, true); return; }
    const b = books.find(x => x.id === li.dataset.id); if (b) openSheet(b, false);
  };
  $("#book-list").onclick = openFromList;
  $("#recent-list").onclick = openFromList;

  $("#btn-back").onclick = backOrCancel;
  $("#btn-cancel").onclick = backOrCancel;
  $("#btn-edit").onclick = () => { editing.mode = "edit"; renderSheet(); };
  $("#btn-save").onclick = saveSheet;
  $("#btn-delete").onclick = deleteCurrent;
  $$("#seg-loc button, #seg-status button").forEach(b => b.onclick = () => {
    setSeg("#" + b.parentElement.id, b.dataset.v);
    quickChange(b.parentElement.id === "seg-loc" ? "location" : "status", b.dataset.v);
  });
  $('#book-form [name="format"]').onchange = updateFormatFields;
  $('#book-form [name="isbn"]').addEventListener("change", e => fillFromIsbn(e.target.value));
  $("#btn-isbn-scan").onclick = () => openScanner(isbn => { $('#book-form [name="isbn"]').value = isbn; fillFromIsbn(isbn); });
  $("#isbn-photo").onchange = async e => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    const isbn = await readIsbnFromPhoto(f);
    if (isbn && editing) { $('#book-form [name="isbn"]').value = isbn; fillFromIsbn(isbn); }
  };
  $("#isbn-photo-add").onchange = async e => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    const isbn = await readIsbnFromPhoto(f);
    if (isbn) await handleIsbn(isbn, false);
  };
  $("#book-form").onsubmit = e => { e.preventDefault(); saveSheet(); };

  $("#btn-scan").onclick = openScanner;
  $("#btn-scan-close").onclick = closeScanner;
  $("#scan-photo").onchange = e => { const f = e.target.files[0]; e.target.value = ""; if (f) scanFromPhoto(f); };
  $("#quick-mode").onchange = e => localStorage.setItem("bibliothek-quick", e.target.checked ? "1" : "0");
  $("#default-loc").onchange = e => localStorage.setItem("bibliothek-default-loc", e.target.value);
  $("#isbn-form").onsubmit = async e => {
    e.preventDefault();
    const isbn = isbnFromCode($("#isbn-input").value);
    if (!isbn) { toast("Das ist keine gültige ISBN."); return; }
    $("#isbn-input").value = "";
    await handleIsbn(isbn, false);
  };
  $("#photo-input").onchange = e => { const f = e.target.files[0]; e.target.value = ""; if (f) handleCoverPhoto(f); };
  const showGeminiState = () => {
    const k = localStorage.getItem(GEMINI_KEY_STORE);
    $("#gemini-status").textContent = k ? `✓ Schlüssel gespeichert (…${k.slice(-4)})` + (storedModels() ? ` · Modell ${storedModels()[0]}` : "") : "Noch kein Schlüssel eingetragen.";
  };
  showGeminiState();
  $("#btn-gemini-save").onclick = async () => {
    const key = $("#gemini-key").value.trim();
    if (!key) { localStorage.removeItem(GEMINI_KEY_STORE); localStorage.removeItem(GEMINI_MODEL_STORE); showGeminiState(); return; }
    $("#gemini-status").textContent = "Prüfe Schlüssel …";
    try {
      const models = await pickGeminiModels(key);
      localStorage.setItem(GEMINI_KEY_STORE, key);
      localStorage.setItem(GEMINI_MODEL_STORE, JSON.stringify(models));
      $("#gemini-key").value = "";
      showGeminiState();
    } catch (e) { $("#gemini-status").textContent = "✗ " + e.message; }
  };
  $("#btn-manual").onclick =() => openSheet({ format: "buch", location: $("#default-loc").value, source: "hand" }, true);

  $("#audible-file").onchange = e => { const f = e.target.files[0]; e.target.value = ""; if (f) importAudible(f); };
  $("#restore-file").onchange = e => { const f = e.target.files[0]; e.target.value = ""; if (f) restoreJson(f); };
  $("#btn-export-csv").onclick = exportCsv;
  $("#btn-export-json").onclick = exportJson;
  $("#btn-logout").onclick = async () => { if (sb) await sb.auth.signOut(); books = []; showLogin(); };

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") { if (!$("#scanner").classList.contains("hidden")) closeScanner(); else closeSheet(); }
  });
}

/* ---------- Neue Version erkennen ---------- */
// GitHub Pages und das iPhone halten alte Dateien eine Weile fest. Die App fragt deshalb
// version.json ab und bietet bei einer neuen Version das Aktualisieren an.
const APP_VERSION = 12;
async function checkForUpdate() {
  try {
    const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) return;
    const { v } = await r.json();
    if (v > APP_VERSION && !$(".update-bar")) {
      const bar = document.createElement("div");
      bar.className = "update-bar";
      bar.innerHTML = "<span>Neue Version verfügbar</span><button>Aktualisieren</button>";
      bar.querySelector("button").onclick = () => location.replace(location.pathname + "?v=" + v);
      document.body.appendChild(bar);
    }
  } catch (_) {}
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkForUpdate(); });
document.getElementById("app-version").textContent = "App-Version " + APP_VERSION;
checkForUpdate();

start();
