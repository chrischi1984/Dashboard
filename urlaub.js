/* =====================================================================
   Urlaubs-Kachel (ab V1.9)
   Daten liegen im gemeinsamen Zustand (STATE.urlaube, STATE.urlaub_einst)
   und werden wie die To-dos auf dem Pi gespeichert.
   ===================================================================== */
"use strict";
(() => {

/* ---------------- Grundeinstellungen (Vorlagen) ---------------- */
const BAUSTEINE = {grund:"Grundausstattung", kleidung:"Kleidung", moto:"Motorrad & Regen", werkzeug:"Werkzeug & Pannenset", camping:"Camping", warm:"Warmes Wetter", kalt:"Kaltes Wetter"};
const ART = {hotel:"🏨 Hotel", zelt:"⛺ Zelt/Campingplatz", fewo:"🏠 Ferienwohnung", freunde:"🫂 Bei Freunden", faehre:"⛴️ Fähre", sonst:"📌 Sonstiges"};
const UNTERKUNFT = {hotel:"🏨 Hotel", zelt:"⛺ Zelt", fewo:"🏠 Ferienwohnung", freunde:"🫂 Bei Freunden"};
const P = (text, baustein, regel, liter, basis, stauraum, extra) => ({id: uid(), text, baustein, regel, liter, basis, gemessen: false, stauraum: stauraum || "", ...(extra||{})});
const fix = n => ({typ:"fix", n});
const proTag = (faktor, aufschlag, max) => ({typ:"tag", faktor, aufschlag: aufschlag || 0, max: max || 0});

function standardEinst(){
  return {
    grund: ["Urlaub beim Arbeitgeber eingereicht", "Anreise / Route planen", "Unterkunft(en) buchen", "Packliste durchgehen @-2", "Wohnung: Pflanzen, Post, Mülltonnen klären @-3",
            "Alamos: Benachrichtigungen im Schlafmodus aus + „nicht verfügbar“ einschalten @Abreise 07:00", "Alamos wieder auf verfügbar stellen @Rückkehr 18:00"],
    moto: ["Inspektion / Durchsicht", "Reifen prüfen (Profil, Luftdruck)", "Kette spannen und schmieren", "Regenkombi und Ersatzhandschuhe", "Bordwerkzeug und Pannenset prüfen"],
    ausland: ["Personalausweis / Reisepass noch gültig", "Auslandskrankenversicherung prüfen", "Maut / Vignette klären", "Grüne Versicherungskarte (falls nötig)"],
    pack: [
      P("Personalausweis, Führerschein, Fahrzeugschein", "grund", fix(1), 0.1, "Papiere in Hülle", "Tankrucksack"),
      P("Geldbeutel, Kreditkarte", "grund", fix(1), 0.2, "Portemonnaie", "Tankrucksack"),
      P("Handy-Ladekabel, Powerbank", "grund", fix(1), 0.5, "Kabel + Powerbank", "Tankrucksack"),
      P("Medikamente, Pflaster", "grund", fix(1), 0.5, "kleine Tasche", "Tankrucksack"),
      P("Waschtasche (fertig gepackt)", "grund", fix(1), 2.5, "Kulturbeutel, mittelgroß", "Seitenkoffer links",
        {set: ["Zahnbürste", "Zahnpasta", "Duschgel", "Shampoo", "Deo", "Rasierer", "Sonnencreme"]}),
      P("Unterhosen", "kleidung", proTag(1, 10, 0), 0.15, "Unterhose, gerollt", "Seitenkoffer links"),
      P("Socken (Paar)", "kleidung", proTag(1, 10, 0), 0.12, "Paar Socken, gerollt", "Seitenkoffer links"),
      P("T-Shirts", "kleidung", proTag(1, 0, 7), 0.5, "T-Shirt, gefaltet", "Seitenkoffer links"),
      P("Lange Hose", "kleidung", fix(1), 1.2, "Jeans, gefaltet", "Seitenkoffer rechts"),
      P("Schlafsachen", "kleidung", fix(1), 0.8, "Shirt + Shorts", "Seitenkoffer rechts"),
      P("Leichte Schuhe", "kleidung", fix(1), 3, "Paar Sneaker", "Seitenkoffer rechts"),
      P("Regenkombi", "moto", fix(1), 2.5, "Regenkombi, gerollt", "Topcase"),
      P("Ersatzhandschuhe", "moto", fix(1), 0.8, "Paar Motorradhandschuhe", "Topcase"),
      P("Warnweste", "moto", fix(1), 0.3, "Warnweste, gefaltet", "Tankrucksack"),
      P("Bordwerkzeug, Kettenspray, Reifenpannenset", "werkzeug", fix(1), 1.5, "kleine Werkzeugrolle", "Topcase"),
      P("Zelt", "camping", fix(1), 0, "Zelt (auf Gepäckrolle)", "Gepäckrolle"),
      P("Schlafsack", "camping", fix(1), 0, "Schlafsack (auf Gepäckrolle)", "Gepäckrolle"),
      P("Isomatte", "camping", fix(1), 0, "Isomatte (auf Gepäckrolle)", "Gepäckrolle"),
      P("Kocher, Topf, Besteck", "camping", fix(1), 3, "Campingkocher-Set", "Seitenkoffer rechts"),
      P("Shorts", "warm", proTag(0.5, 0, 4), 0.4, "Shorts, gefaltet", "Seitenkoffer links"),
      P("Badesachen", "warm", fix(1), 0.4, "Badehose", "Seitenkoffer links"),
      P("Fleecejacke", "kalt", fix(1), 2, "Fleecejacke, gerollt", "Seitenkoffer rechts"),
      P("Thermounterwäsche", "kalt", fix(1), 1, "Funktionswäsche", "Seitenkoffer rechts"),
    ],
    stauraeume: {},          // je Motorrad: [{name, liter|null}]
    verbrauch: {},           // je Motorrad: l/100 km
    aufschlag: 0.15,         // € je Liter für Premium
    km_schnitt: 400, km_max: 600,
    kontakte: [],            // [{id, name, email}]
    preise: {FR: 1.95, ES: 1.65, PT: 1.85, IT: 1.95, AT: 1.65, CH: 1.95, NL: 2.05, BE: 1.85, DK: 1.95, PL: 1.55, CZ: 1.60, LU: 1.60, HR: 1.55, SI: 1.55},
    preise_stand: "Dez. 2026 (Schätzwerte – bitte anpassen)",
  };
}
const STAU_STANDARD = [{name:"Seitenkoffer links", liter:33}, {name:"Seitenkoffer rechts", liter:33}, {name:"Topcase", liter:40}, {name:"Tankrucksack", liter:10}, {name:"Gepäckrolle", liter:null}];

let INFO = {routen:{}, laender:{}, sprit_de:null}, WETTER = {}, KLIMA = {};
let sel = null, tab = "uebersicht", zeigArchiv = false, uOffen = new Set();

const E = () => (STATE.urlaub_einst ||= standardEinst());
const U = () => (STATE.urlaube ||= []);
const ich = {id: "ich", name: "Ich"};
const leute = u => [ich, ...(u.mitreisende || [])];
const nameVon = (u, id) => (leute(u).find(p => p.id === id) || {name: "?"}).name;
const tageZw = (a, b) => Math.round((parseLocal(b) - parseLocal(a)) / 864e5);
const heute = () => dkey(new Date());
const dauer = u => tageZw(u.von, u.bis) + 1;
const datum = s => { if (!s) return ""; const d = parseLocal(s); return `${TAGE[d.getDay()]} ${pad(d.getDate())}.${pad(d.getMonth()+1)}.`; };
const datumJ = s => { if (!s) return ""; const d = parseLocal(s); return `${pad(d.getDate())}.${pad(d.getMonth()+1)}.${d.getFullYear()}`; };
const eur = n => (Math.round(n * 100) / 100).toLocaleString("de-DE", {minimumFractionDigits: 2, maximumFractionDigits: 2}) + " €";
const flagge = cc => cc && cc.length === 2 ? String.fromCodePoint(...[...cc.toUpperCase()].map(c => 127397 + c.charCodeAt(0))) : "📍";
const istAusland = u => (u.cc || "DE") !== "DE";

function phase(u){
  const h = heute();
  if (h < u.von) return "vor";
  if (h <= u.bis) return "im";
  if (u.ausgeglichen || !(u.mitreisende || []).length || !kostenPosten(u).length) return "fertig";
  return "abrechnung";
}
const imArchiv = u => phase(u) === "fertig";

/* ---------------- Mengen und Volumen ---------------- */
function menge(item, tage){
  const r = item.regel || fix(1);
  if (r.typ !== "tag") return r.n || 1;
  let m = Math.round(tage * (r.faktor || 1) * (1 + (r.aufschlag || 0) / 100));
  m = Math.max(1, m);
  return r.max ? Math.min(m, r.max) : m;
}
const regelText = r => !r || r.typ !== "tag" ? `fest ${r?.n || 1}` : `${r.faktor === 1 ? "1" : String(r.faktor).replace(".", ",")} pro Tag${r.aufschlag ? ` + ${r.aufschlag} %` : ""}${r.max ? `, max. ${r.max}` : ""}`;
const litVon = it => (it.set ? 1 : (it.menge || 1)) * (it.liter || 0);

function packlisteBauen(u, vorlage){
  const e = E(), tage = dauer(u), bs = new Set(["grund", "kleidung"]);
  if (u.motorrad) { bs.add("moto"); bs.add("werkzeug"); }
  if ((u.unterkunft || []).includes("zelt")) bs.add("camping");
  if (u.klima === "warm") bs.add("warm");
  if (u.klima === "kalt") bs.add("kalt");
  const quelle = vorlage ? vorlage.pack.map(p => ({...p})) : e.pack.filter(p => bs.has(p.baustein));
  return quelle.map(p => {
    const m = e.pack.find(x => x.text === p.text);          // aktuelle Werte aus der Hauptliste übernehmen (z. B. gemessene Liter)
    const base = m ? {...p, liter: m.liter, basis: m.basis, gemessen: m.gemessen, regel: m.regel} : p;
    return {...base, id: uid(), done: false, leer: [], menge: menge(base, tage)};
  });
}
function checklisteBauen(u){
  const e = E(), c = [];
  const add = (zeile, quelle) => { const z = zeitAus(zeile, u); c.push({id: uid(), text: z.text, done: false, quelle, wer: "ich", erinnerungen: z.er, faellig: z.faellig || ""}); };
  e.grund.forEach(t => { if (t.startsWith("Unterkunft") && (u.unterkunft || []).every(x => x === "freunde")) return; add(t, "grund"); });
  if (u.motorrad) e.moto.forEach(t => add(t, "moto"));
  if (istAusland(u)) e.ausland.forEach(t => add(t, "ausland"));
  return c;
}
// Vorlagen-Zeile „Text @Abreise 07:00“, „Text @-3“ (3 Tage vor Abreise), „Text @Rückkehr“ → Fälligkeit + Erinnerung
function zeitAus(zeile, u){
  const m = /\s@(Abreise|Rückkehr|Rueckkehr|[-+]?\d+)(?:\s+(\d{1,2}:\d{2}))?\s*$/i.exec(zeile);
  if (!m) return {text: zeile, er: []};
  const basis = /^r/i.test(m[1]) ? u.bis : u.von, off = /^[-+]?\d+$/.test(m[1]) ? +m[1] : 0;
  const d = parseLocal(basis); d.setDate(d.getDate() + off);
  const faellig = dkey(d), zeit = m[2] ? m[2].padStart(5, "0") : "";
  const er = zeit && new Date(`${faellig}T${zeit}`) > new Date() ? [{id: uid(), zeit: `${faellig}T${zeit}`}] : [];
  return {text: zeile.slice(0, m.index).trim(), faellig, er};
}
const faelligText = (u, f) => { if (!f) return ""; if (f === u.von) return "am Abreisetag"; if (f === u.bis) return "am Rückkehrtag"; const t = tageZw(f, u.von); return t > 0 ? `${t} ${t === 1 ? "Tag" : "Tage"} vorher` : datum(f); };
let zeigErledigt = false;
window.uErledigtToggle = () => { zeigErledigt = !zeigErledigt; renderUrlaub(); };

function aehnlicheVorlage(u){
  let best = null, bs = 0;
  U().filter(x => x.id !== u.id && (x.pack || []).length).forEach(x => {
    let s = 0;
    if (x.klima === u.klima) s += 2;
    if (!!x.motorrad === !!u.motorrad) s += 2;
    if ((x.unterkunft || []).includes("zelt") === (u.unterkunft || []).includes("zelt")) s += 1;
    if (s > bs) { bs = s; best = x; }
  });
  return bs >= 3 ? best : null;
}

/* ---------------- Kosten ---------------- */
function spritPosten(u){
  const r = INFO.routen[u.id];
  if (!u.motorrad || !r || !r.km) return null;
  if ((u.kosten || []).some(k => k.art === "tanken")) return null;   // echte Tankbelege ersetzen die Hochrechnung
  const gemessen = verbrauchVon(u.motorrad).schnitt;
  const e = E(), verbrauch = gemessen || +e.verbrauch[u.motorrad] || 5, auf = +e.aufschlag || 0;
  const de = INFO.sprit_de || 1.80;
  const laender = r.laender && r.laender.length ? r.laender : [{cc: "DE", km: r.km}];
  const summeKm = laender.reduce((a, l) => a + l.km, 0) || r.km;
  const faktor = r.km / summeKm;                            // auf die echte Länge skalieren
  const teile = laender.map(l => { const preis = (l.cc === "DE" ? de : (+e.preise[l.cc] || de)) + auf; const km = l.km * faktor;
    return {cc: l.cc, km: Math.round(km), preis, betrag: km * verbrauch / 100 * preis}; });
  const hin = teile.reduce((a, t) => a + t.betrag, 0);
  const mal = u.route_rueck === false ? 1 : 2;              // Hin- und Rückweg, wenn nicht anders eingestellt
  return {id: "sprit", text: `⛽ Sprit (Hochrechnung${mal === 2 ? ", hin und zurück" : ""})`, betrag: hin * mal, status: "geschaetzt",
          zahler: "ich", fuer: ["ich"], auto: true, teile, verbrauch, auf, mal, fertig: !!r.laender_fertig, gemessen: !!gemessen};
}
function kostenPosten(u){
  const p = (u.kosten || []).map(k => ({...k}));
  (u.buchungen || []).filter(b => +b.preis > 0).forEach(b => p.push({id: "b-" + b.id, text: b.name ? `${(ART[b.art] || "").split(" ")[0]} ${b.name}` : (ART[b.art] || ""), betrag: +b.preis,
    status: b.gebucht ? "gebucht" : "geschaetzt", zahler: b.zahler || "ich", fuer: b.fuer || leute(u).map(x => x.id), auto: "buchung", ausgeglichen: !!b.ausgeglichen, beleg: b.beleg}));
  const s = spritPosten(u); if (s) { s.ausgeglichen = !!u.sprit_ausgeglichen; p.push(s); }
  return p;
}
function abrechnung(u){
  const pers = leute(u), bal = Object.fromEntries(pers.map(p => [p.id, {bezahlt: 0, anteil: 0}]));
  kostenPosten(u).filter(k => !k.ausgeglichen).forEach(k => {
    const fuer = (k.fuer && k.fuer.length ? k.fuer : pers.map(p => p.id)).filter(id => bal[id]);
    if (bal[k.zahler]) bal[k.zahler].bezahlt += +k.betrag || 0;
    fuer.forEach(id => bal[id].anteil += (+k.betrag || 0) / fuer.length);
  });
  const saldo = pers.map(p => ({id: p.id, s: bal[p.id].bezahlt - bal[p.id].anteil}));
  const plus = saldo.filter(x => x.s > 0.005).sort((a, b) => b.s - a.s), minus = saldo.filter(x => x.s < -0.005).sort((a, b) => a.s - b.s);
  const zahl = []; let i = 0, j = 0;
  while (i < minus.length && j < plus.length) {
    const b = Math.min(-minus[i].s, plus[j].s);
    zahl.push({von: minus[i].id, an: plus[j].id, betrag: b});
    minus[i].s += b; plus[j].s -= b;
    if (minus[i].s > -0.005) i++; if (plus[j].s < 0.005) j++;
  }
  return {bal, zahl, summe: kostenPosten(u).reduce((a, k) => a + (+k.betrag || 0), 0)};
}

/* ---------------- Fahrtage / Fähren ---------------- */
function fahrtage(u){
  const r = INFO.routen[u.id]; if (!r || !r.km) return null;
  const e = E(), tage = Math.ceil(r.km / (+e.km_schnitt || 400));
  return {km: r.km, tage, naechte: Math.max(0, tage - 1)};
}
function faehrCheck(u, b){
  if (b.art !== "faehre" || !b.zeit || !(+b.km_bis > 0)) return null;
  const e = E(), ab = parseLocal(b.zeit), start = parseLocal(u.von + "T08:00");
  const verfuegbar = Math.max(0.5, Math.floor((ab - start) / 864e5) + (ab.getHours() >= 12 ? 0.5 : 0));
  const km = +b.km_bis;
  if (verfuegbar * (+e.km_schnitt || 400) >= km) return {c: "gut", t: `✅ gut machbar (${Math.round(km / verfuegbar)} km/Tag)`};
  if (verfuegbar * (+e.km_max || 600) >= km) return {c: "ok", t: `⚠️ knapp – ${Math.round(km / verfuegbar)} km/Tag nötig`};
  return {c: "bad", t: `⛔ nicht zu schaffen – ${Math.round(km / verfuegbar)} km/Tag nötig`};
}

/* ---------------- Länder ---------------- */
function laenderVon(u){
  const r = INFO.routen[u.id], s = new Set();
  (r?.laender || []).forEach(l => s.add(l.cc));
  if (u.cc) s.add(u.cc);
  s.delete("DE");
  return [...s];
}
function laenderCheckErgaenzen(u){
  let neu = false;
  laenderVon(u).forEach(cc => {
    const name = INFO.laender[cc]?.name || cc, t = `Verkehrsregeln ${name} geprüft`;
    if (!(u.check || []).some(c => c.text === t)) { (u.check ||= []).push({id: uid(), text: t, done: false, quelle: "land", wer: "ich", erinnerungen: []}); neu = true; }
  });
  return neu;
}

/* ---------------- Laden ---------------- */
async function infoLaden(){
  try { INFO = await api("/api/urlaub/info"); } catch(_){}
  let geaendert = false;
  const st = JSON.parse(JSON.stringify(STATE));
  (st.urlaube || []).forEach(u => { if (laenderCheckErgaenzen(u)) geaendert = true; });
  if (geaendert) save(s => (s.urlaube || []).forEach(laenderCheckErgaenzen));
  renderUrlaub();
}
async function wetterLaden(u){
  if (!u.lat) return;
  const k = u.id;
  const tageBis = tageZw(heute(), u.von);
  try {
    if (tageBis <= 15 && u.bis >= heute()) {
      const v = await api(`/api/urlaub/vorhersage?lat=${u.lat}&lon=${u.lon}`);
      WETTER[k] = (v.tage || []).filter(t => t.datum >= u.von && t.datum <= u.bis);
    }
    if (!KLIMA[k]) KLIMA[k] = await api(`/api/urlaub/klima?lat=${u.lat}&lon=${u.lon}&monat=${+u.von.slice(5, 7)}`);
  } catch(_){}
  renderUrlaub();
}

/* ---------------- Darstellung ---------------- */
const WCODE = c => c == null ? "" : c === 0 ? "☀️" : c <= 2 ? "🌤️" : c === 3 ? "☁️" : c <= 48 ? "🌫️" : c <= 67 ? "🌧️" : c <= 77 ? "❄️" : c <= 82 ? "🌦️" : "⛈️";

function fortschritt(u){
  const c = u.check || [], b = (u.buchungen || []).filter(x => x.art !== "freunde");
  const ges = c.length + b.length, ok = c.filter(x => x.done).length + b.filter(x => x.gebucht).length;
  return {ges, ok, pct: ges ? Math.round(ok / ges * 100) : 0};
}

function renderUrlaub(){
  const box = $("#urlaub"); if (!box || !STATE) return;
  const liste = U().slice().sort((a, b) => a.von.localeCompare(b.von));
  const aktiv = liste.filter(u => !imArchiv(u)), archiv = liste.filter(imArchiv).reverse();
  if (!sel || !liste.some(u => u.id === sel)) sel = (aktiv.find(u => phase(u) === "im") || aktiv[0] || {}).id || null;
  const u = liste.find(x => x.id === sel);
  let h = "";
  if (!liste.length) h = `<div class="empty">Noch kein Urlaub geplant. Mit „+ Urlaub“ legst du den ersten an.</div>`;
  if (u) h += karte(u);
  const andere = aktiv.filter(x => x.id !== sel);
  if (andere.length) h += `<div class="u-weitere"><div class="small muted">Weitere geplante Urlaube</div>${andere.map(x => `<button class="u-row" onclick="uWahl('${x.id}')"><span>${flagge(x.cc)}</span><b>${esc(x.ziel)}</b><span class="small muted">${datum(x.von)}–${datum(x.bis)}</span>${phase(x) === "abrechnung" ? '<span class="pill p-est">Abrechnung offen</span>' : ""}</button>`).join("")}</div>`;
  if (archiv.length) h += `<details class="u-weitere" ${zeigArchiv ? "open" : ""} ontoggle="uArchivToggle(this.open)"><summary class="small muted">Archiv (${archiv.length})</summary>${archiv.map(x => `<button class="u-row" onclick="uWahl('${x.id}')"><span>${flagge(x.cc)}</span><b>${esc(x.ziel)}</b><span class="small muted">${datumJ(x.von)}</span></button>`).join("")}</details>`;
  box.innerHTML = h;
  if (u && tab === "route") karteZeichnen(u);
}

function karte(u){
  const ph = phase(u), f = fortschritt(u), d = dauer(u);
  let cd = "";
  if (ph === "vor") { const t = tageZw(heute(), u.von); cd = `<div class="u-cd"><b>${t}</b><small>${t === 1 ? "Tag" : "Tage"}</small></div>`; }
  else if (ph === "im") cd = `<div class="u-cd im"><small>Tag</small><b>${tageZw(u.von, heute()) + 1}</b><small>von ${d}</small></div>`;
  else if (ph === "abrechnung") cd = `<div class="u-cd ab"><small>Abrechnung</small><b>offen</b></div>`;
  else cd = `<div class="u-cd fertig"><small>abge-</small><b>✓</b><small>schlossen</small></div>`;
  const tags = [u.motorrad ? `🏍️ ${esc(u.motorrad)}` : "", ...(u.unterkunft || []).map(x => UNTERKUNFT[x]), u.klima ? ({warm: "☀️ warm", mild: "🌤️ mild", kalt: "🥶 kalt"})[u.klima] : "",
    (u.mitreisende || []).length ? `👥 ${u.mitreisende.map(p => esc(p.name)).join(", ")}` : ""].filter(Boolean);
  const tabs = [["uebersicht", "Übersicht"], ["check", "Checkliste"], ["pack", "Packliste (nur bei Bedarf, z. B. für dich selbst)"], ["kosten", "Kosten"], ["route", "Route & Unterkünfte"]];
  return `<div class="u-card">
    <div class="u-top"><div style="min-width:0"><div class="u-ziel">${flagge(u.cc)} ${esc(u.ziel)} <button class="ibtn" onclick="uBearbeiten('${u.id}')" title="Urlaub bearbeiten">✏️</button></div>
      <div class="muted small">${datum(u.von)} – ${datum(u.bis)}${u.bis.slice(0, 4)} · ${d} ${d === 1 ? "Tag" : "Tage"}</div>
      <div class="u-tags">${tags.map(t => `<span class="u-tag">${t}</span>`).join("")}</div></div>${cd}</div>
    ${ph === "vor" ? `<div class="u-bar"><i style="width:${f.pct}%"></i></div><div class="small muted">Planung: ${f.ok} von ${f.ges} erledigt</div>` : ""}
    ${ph === "im" ? `<div class="u-actions"><button class="btn" onclick="uAusgabe('${u.id}')">📷 + Ausgabe</button> <button class="btn ghost" onclick="belegNeu({urlaub:'${u.id}',art:'tanken'})">⛽ Tanken</button></div>` : ""}
    <div class="u-tabs">${tabs.map(([k, n]) => `<button class="${tab === k ? "on" : ""}" onclick="uTab('${k}')">${n}</button>`).join("")}</div>
    <div class="u-body">${({uebersicht, check: checkTab, pack: packTab, kosten: kostenTab, route: routeTab})[tab](u)}</div>
    <div class="u-foot"><button class="link small" onclick="uExport('${u.id}')">📤 Export / per E-Mail</button>${ph === "fertig" ? `<button class="link small" onclick="uAuswerten('${u.id}')">🎒 Packliste auswerten</button>` : ""}<button class="link small" style="margin-left:auto;color:var(--bad)" onclick="uLoeschen('${u.id}')">Urlaub löschen</button></div>
  </div>`;
}

/* --- Übersicht --- */
function uebersicht(u){
  let h = "";
  const w = WETTER[u.id], k = KLIMA[u.id];
  h += `<div class="sec">🌤️ Wetter ${esc(u.ort_kurz || u.ziel)}</div>`;
  if (w && w.length) h += `<div class="u-wx">${w.slice(0, 8).map(t => `<div><span class="small">${datum(t.datum)}</span><b>${WCODE(t.code)} ${Math.round(t.max)}°</b><span class="small muted">${Math.round(t.min)}° · ${t.regen ?? 0}%</span></div>`).join("")}</div><div class="hint">Echte Vorhersage (Open-Meteo).</div>`;
  else if (k && k.ok) h += `<div class="u-wx"><div><span class="small">${MON[+u.von.slice(5, 7) - 1]} üblich</span><b>${k.tmax}°</b><span class="small muted">tagsüber</span></div><div><span class="small">nachts</span><b>${k.tmin}°</b><span class="small muted">&nbsp;</span></div><div><span class="small">Regentage</span><b>${k.regentage}</b><span class="small muted">im Monat</span></div></div><div class="hint">Mittel der letzten 3 Jahre. Ab ca. 16 Tage vorher kommt die echte Vorhersage.</div>`;
  else h += `<div class="hint">${u.lat ? "Wird geladen …" : "Kein Ort gewählt – beim Bearbeiten das Ziel aus der Suche wählen."}</div>`;
  const lae = laenderVon(u);
  if (lae.length) {
    h += `<div class="sec">🚦 Länder-Hinweise ${u.motorrad ? "für Motorradfahrer" : ""}</div>`;
    h += lae.map(cc => { const L = INFO.laender[cc] || {name: cc, hinweise: ["Keine Hinweise hinterlegt – bitte selbst prüfen."], teile: []};
      return `<div class="u-land"><b>${L.flagge || flagge(cc)} ${esc(L.name)}</b><ul>${(L.hinweise.length ? L.hinweise : ["Keine besonderen Hinweise hinterlegt."]).map(x => `<li>${esc(x)}</li>`).join("")}</ul>
        ${(L.teile || []).length ? `<div class="small">${L.teile.map(t => `<button class="link small" onclick="uTeilUebernehmen('${u.id}','${esc(t)}')">+ ${esc(t)} in die Packliste</button>`).join(" · ")}</div>` : ""}
        <div class="hint">Stand ${esc(INFO.laender_stand || "")} · unverbindlich – aktuelle Regeln: <a href="${esc(L.url || INFO.laender_quelle || "#")}" target="_blank" rel="noopener">ADAC</a></div></div>`; }).join("");
  }
  const mitEdit = mitOffen === u.id;
  h += `<div class="sec">👥 Mitreisende <button class="ibtn" onclick="uMitEdit('${u.id}')" title="${mitEdit ? "Fertig" : "Mitreisende ändern"}">${mitEdit ? "✓" : "✏️"}</button></div>`
    + ((u.mitreisende || []).length ? u.mitreisende.map(p => `<div class="it"><span>${esc(p.name)}</span><span class="small muted">${esc(p.email || "")}</span>${mitEdit ? `<button class="ibtn" onclick="uMitWeg('${u.id}','${p.id}')" title="Entfernen">✕</button>` : ""}</div>`).join("")
       : `<div class="hint">Allein unterwegs${mitEdit ? "" : " – Mitreisende fügst du über ✏️ hinzu"}.</div>`);
  if (mitEdit) {
    const frei = (E().kontakte || []).filter(k => !(u.mitreisende || []).some(p => p.id === k.id));
    h += `<div class="u-box">${frei.length ? `<div class="small muted">Aus deinen Kontakten:</div><div>${frei.map(k => `<button class="pill" onclick="uMitDazu('${u.id}','${k.id}')">+ ${esc(k.name)}</button>`).join(" ")}</div>` : ""}
      <form class="add u-kform" onsubmit="uMitNeu(event,'${u.id}')" style="margin-top:6px"><input name="n" placeholder="Neue Person: Name" autocomplete="off" required><input name="m" type="email" placeholder="E-Mail (optional)" autocomplete="off"><button class="btn">+</button></form>
      <div class="hint">Neue Personen landen auch in deinen Kontakten, damit du sie beim nächsten Urlaub nur antippen musst.</div></div>`;
  }
  h += `<div class="sec">🔗 Links & Notizen</div><div class="u-links">${(u.links || []).map(l => `<span class="u-link"><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.text || l.url)}</a><button class="ibtn" onclick="uLinkWeg('${u.id}','${l.id}')">✕</button></span>`).join("")}</div>
    <form class="add" onsubmit="uLinkAdd(event,'${u.id}')"><input placeholder="Name, z. B. Infos Algarve" style="flex:0 0 38%"><input placeholder="https://…" inputmode="url"><button class="btn">+</button></form>
    <textarea class="u-notiz" placeholder="Notizen …" onchange="uNotiz('${u.id}',this.value)">${esc(u.notizen || "")}</textarea>`;
  return h;
}

/* --- Checkliste --- */
function checkTab(u){
  const c = u.check || [], pers = leute(u);
  const quelleTag = {moto: '<span class="pill p-est">Motorrad</span>', ausland: '<span class="pill p-who">Ausland</span>', land: '<span class="pill p-who">Land</span>'};
  // offen: erst ohne Datum, dann chronologisch; Erledigtes ausgegraut und nur auf Wunsch
  const offenL = c.filter(x => !x.done).sort((a, b) => (a.faellig || "").localeCompare(b.faellig || "")), fertigL = c.filter(x => x.done);
  const zeile = x => {
    const n = (x.erinnerungen || []).filter(e => !e.gesendet).length, offen = uOffen.has(x.id);
    const ueber = x.faellig && !x.done && x.faellig < heute();
    return `<div class="it ${x.done ? "done" : ""}"><input type="checkbox" ${x.done ? "checked" : ""} onchange="uCheck('${u.id}','${x.id}')"><span style="flex:1">${esc(x.text)}</span>${x.faellig ? `<span class="pill ${ueber ? "p-bad" : x.faellig === heute() ? "p-est" : "p-who"}" title="${datum(x.faellig)}">${ueber ? "überfällig · " : x.faellig === heute() ? "heute · " : ""}${faelligText(u, x.faellig)}</span>` : ""}${quelleTag[x.quelle] || ""}
      ${pers.length > 1 ? `<select class="u-wer" onchange="uWer('${u.id}','${x.id}',this.value)">${pers.map(p => `<option value="${p.id}" ${x.wer === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>` : ""}
      <button class="ibtn" onclick="uErToggle('${x.id}')" title="Erinnerungen">🕒${n ? `<sup>${n}</sup>` : ""}</button><button class="ibtn" onclick="uCheckWeg('${u.id}','${x.id}')">✕</button></div>
      ${offen ? `<div class="erin">${(x.erinnerungen || []).map(e => `<div class="er ${e.gesendet ? "weg" : ""}">🕒 <span style="flex:1">${datum(e.zeit.slice(0, 10))} ${e.zeit.slice(11)}${e.gesendet ? " · gesendet" : ""}</span><button class="ibtn" onclick="uErWeg('${u.id}','${x.id}','${e.id}')">✕</button></div>`).join("") || '<div class="small muted">Noch keine Erinnerung.</div>'}
        <form onsubmit="uErAdd(event,'${u.id}','${x.id}')"><input type="datetime-local" required value="${erVorschlag()}"><button class="btn">+</button></form></div>` : ""}`;
  };
  return (offenL.map(zeile).join("") || '<div class="small muted">Alles erledigt 👍</div>')
    + (fertigL.length ? `<button class="link small" onclick="uErledigtToggle()">${zeigErledigt ? "Erledigte ausblenden" : `Erledigte anzeigen (${fertigL.length})`}</button>${zeigErledigt ? `<div class="u-erledigt">${fertigL.map(zeile).join("")}</div>` : ""}` : "")
    + `<form class="add" onsubmit="uCheckAdd(event,'${u.id}')"><input placeholder="Neuer Punkt …"><input type="date" title="fällig am (optional)" style="flex:0 0 9.5em"><button class="btn">+</button></form>
    <div class="hint">Offene Punkte stehen chronologisch: ohne Datum oben, dann nach Fälligkeit. Erledigte verschwinden nach unten.</div>`;
}

/* --- Packliste --- */
function packTab(u){
  const e = E(), stau = u.motorrad ? (e.stauraeume[u.motorrad] || STAU_STANDARD) : [{name: "Koffer/Tasche", liter: null}];
  const mit = u.stauraum_mit || stau.map(s => s.name);
  const p = u.pack || [];
  const gepackt = p.filter(x => x.done).length;
  let h = `<div class="sec">🎒 Packliste <span class="r small muted">${gepackt} von ${p.length} gepackt</span></div>`;
  if (u.motorrad) h += `<div class="small muted">Diesmal dabei: ${stau.map(s => `<label class="u-chk"><input type="checkbox" ${mit.includes(s.name) ? "checked" : ""} onchange="uStauMit('${u.id}','${esc(s.name)}',this.checked)"> ${esc(s.name)}</label>`).join(" ")}</div>`;
  const gruppen = [...stau.filter(s => mit.includes(s.name)).map(s => s.name), ""];
  const fehlt = p.filter(x => x.stauraum && !mit.includes(x.stauraum) && stau.some(s => s.name === x.stauraum));
  gruppen.forEach(g => {
    const items = p.filter(x => g ? x.stauraum === g : (!x.stauraum || !stau.some(s => s.name === x.stauraum)));
    if (!items.length && !g) return;
    const s = stau.find(x => x.name === g), lit = items.reduce((a, x) => a + litVon(x), 0), gesch = items.filter(x => !x.gemessen && x.liter).reduce((a, x) => a + litVon(x), 0);
    const pct = s && s.liter ? Math.round(lit / s.liter * 100) : 0;
    h += `<div class="u-box"><div class="h">${esc(g || (u.motorrad ? "Ohne Stauraum" : "Gepäck"))}<span class="r small muted">${s && s.liter ? `${fmtL(lit)} / ${s.liter} l${lit ? ` · ${Math.round(gesch / lit * 100)} % geschätzt` : ""}` : s ? "ohne Limit" : ""}</span></div>
      ${s && s.liter ? `<div class="u-fill"><i style="width:${Math.min(100, pct)}%;background:${pct > 100 ? "#dc2626" : pct > 85 ? "#f59e0b" : "#22c55e"}"></i></div>${pct > 100 ? '<div class="small" style="color:var(--bad)">⚠️ zu voll – umverteilen</div>' : ""}` : ""}
      ${items.map(x => packZeile(u, x, stau, mit)).join("")}</div>`;
  });
  if (fehlt.length) h += `<div class="u-box warn"><div class="h">⚠️ Stauraum nicht dabei – bitte umpacken</div>${fehlt.map(x => packZeile(u, x, stau, mit)).join("")}</div>`;
  h += `<form class="add" onsubmit="uPackAdd(event,'${u.id}')"><input placeholder="Teil hinzufügen …"><input type="number" min="1" value="1" style="flex:0 0 4em" title="Menge"><button class="btn">+</button></form>`;
  return h;
}
const fmtL = l => String(Math.round(l * 10) / 10).replace(".", ",");
function packZeile(u, x, stau, mit){
  const offen = uOffen.has(x.id), leer = x.leer || [];
  return `<div class="it ${x.done ? "done" : ""}"><input type="checkbox" ${x.done ? "checked" : ""} onchange="uPack('${u.id}','${x.id}')">
    <span style="flex:1;min-width:0">${x.set ? "🧴 " : ""}${(x.menge || 1) > 1 ? `<b>${x.menge}×</b> ` : ""}${esc(x.text)}</span>
    ${leer.length ? `<span class="pill p-bad">${esc(leer.join(", "))} leer</span>` : ""}
    <button class="link small" onclick="uPackOffen('${x.id}')" title="Volumen, Stauraum, Menge">${x.liter ? `${x.gemessen ? "" : "≈ "}${fmtL(litVon(x))} l` : "Details"}</button>
    <button class="ibtn" onclick="uPackWeg('${u.id}','${x.id}')">✕</button></div>
    ${offen ? `<div class="erin">
      <div class="small">${x.gemessen ? `📏 gemessen: ${fmtL(x.liter)} l${x.mass ? ` (${esc(x.mass)} cm)` : ""}` : `≈ ${fmtL(x.liter || 0)} l je Stück · Annahme: ${esc(x.basis || "–")}`} · Regel: ${regelText(x.regel)}</div>
      <form class="u-mini" onsubmit="uMessen(event,'${u.id}','${x.id}')"><span class="small">Messen (cm):</span><input placeholder="L" inputmode="decimal"><input placeholder="B" inputmode="decimal"><input placeholder="H" inputmode="decimal"><span class="small">oder Liter:</span><input placeholder="l" inputmode="decimal"><button class="btn">✓</button></form>
      ${stau.length > 1 ? `<div class="small">Stauraum: <select onchange="uPackStau('${u.id}','${x.id}',this.value)"><option value="">–</option>${stau.map(s => `<option ${x.stauraum === s.name ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select>
        Menge: <input type="number" min="1" value="${x.menge || 1}" style="width:4em" onchange="uPackMenge('${u.id}','${x.id}',this.value)"></div>` : ""}
      ${x.set ? `<div class="small">Inhalt – leer gewordenes antippen, es landet zum Nachkaufen bei den To-dos:</div><div class="u-links">${x.set.map(s => `<button class="u-link ${leer.includes(s) ? "leer" : ""}" onclick="uSetLeer('${u.id}','${x.id}','${esc(s)}')">${esc(s)}${leer.includes(s) ? " · leer" : ""}</button>`).join("")}</div>` : ""}
    </div>` : ""}`;
}

/* --- Kosten --- */
function kostenTab(u){
  const pers = leute(u), posten = kostenPosten(u), a = abrechnung(u);
  const st = {gebucht: '<span class="pill p-ok">gebucht</span>', geschaetzt: '<span class="pill p-est">geschätzt</span>', offen: '<span class="pill p-est">offen</span>', bezahlt: '<span class="pill p-ok">bezahlt</span>'};
  let h = `<div class="sec">💶 Kosten <span class="r small muted">${pers.length} ${pers.length === 1 ? "Person" : "Personen"}</span></div>
    <button class="btn" style="margin-bottom:6px" onclick="belegNeu({urlaub:'${u.id}'})">📷 Beleg / Ausgabe erfassen</button>`;
  h += posten.map(k => `<div class="it"><span style="flex:1;min-width:0">${esc(k.text)}${k.beleg ? ` <button class="ibtn" onclick="belegZeigen('${esc(k.beleg)}')" title="Beleg ansehen">📎</button>` : ""}${pers.length > 1 ? `<span class="small muted"> · bezahlt von ${k.zahler === "ich" ? "mir" : esc(nameVon(u, k.zahler))}${k.fuer && k.fuer.length < pers.length ? ` · für ${k.fuer.map(id => id === "ich" ? "mich" : esc(nameVon(u, id))).join(", ")}` : ""}</span>` : ""}</span>
    <span>${k.auto === true ? "≈ " : ""}${eur(+k.betrag || 0)}</span>${k.ausgeglichen ? '<span class="pill p-ok">✓ ausgeglichen</span>' : st[k.status] || ""}${k.auto ? "" : `<button class="ibtn" onclick="uKostenWeg('${u.id}','${k.id}')">✕</button>`}</div>`).join("") || '<div class="empty">Noch keine Kosten.</div>';
  const s = posten.find(k => k.id === "sprit");
  if (s) h += `<div class="hint">${fmtL(s.verbrauch)} l/100 km${s.gemessen ? " (gemessen aus deinen Tankungen)" : ""} · ${s.teile.map(t => `${t.cc} ${t.km} km × ${t.preis.toFixed(2).replace(".", ",")} €`).join(" · ")}${s.mal === 2 ? " · ×2 (hin und zurück)" : ""} · inkl. ${String(s.auf).replace(".", ",")} € Premium-Aufschlag${s.fertig ? "" : " · Länder werden noch ermittelt"}. DE-Preis von Tankerkönig (heute), Ausland: Werte aus dem Urlaubs-Zahnrad.
    <button class="link small" onclick="uRueck('${u.id}')">${s.mal === 2 ? "nur Hinweg rechnen" : "hin und zurück rechnen"}</button></div>`;
  else if ((u.kosten || []).some(k => k.art === "tanken")) h += `<div class="hint">Sprit: echte Tankbelege statt Hochrechnung.</div>`;
  else if (u.motorrad) h += `<div class="hint">Sprit wird hochgerechnet, sobald unter „Route & Unterkünfte“ eine GPX-Route hochgeladen ist.</div>`;
  const maut = {}; (u.kosten || []).filter(k => k.art === "maut" && k.land).forEach(k => maut[k.land] = (maut[k.land] || 0) + (+k.betrag || 0));
  if (Object.keys(maut).length) h += `<div class="hint">🛣️ Maut je Land: ${Object.entries(maut).map(([cc, b]) => `${flagge(cc)} ${eur(b)}`).join(" · ")}</div>`;
  h += `<form class="add u-kform" onsubmit="uKostenAdd(event,'${u.id}')"><input placeholder="Posten, z. B. Maut" required><input type="number" step="0.01" min="0" placeholder="€" style="flex:0 0 6em" required>
    <select title="Status"><option value="geschaetzt">geschätzt</option><option value="gebucht">gebucht</option><option value="bezahlt">bezahlt</option></select>
    ${pers.length > 1 ? `<select title="Wer hat bezahlt?">${pers.map(p => `<option value="${p.id}">bezahlt: ${esc(p.name)}</option>`).join("")}</select>` : ""}<button class="btn">+</button></form>`;
  h += `<div class="u-sum"><span>Gesamt</span><span>${eur(a.summe)}${pers.length > 1 ? ` · pro Person ≈ ${eur(a.summe / pers.length)}` : ""}</span></div>`;
  if (pers.length > 1) {
    h += `<div class="sec">🤝 Abrechnung</div>` + pers.map(p => { const b = a.bal[p.id]; return `<div class="it"><span style="flex:1">${esc(p.name)}</span><span class="small muted">bezahlt ${eur(b.bezahlt)} · Anteil ${eur(b.anteil)}</span></div>`; }).join("");
    h += u.ausgeglichen ? `<div class="u-quitt">✅ Ausgleich erfolgt am ${datumJ(u.ausgeglichen)} <button class="link small" onclick="uAusgleich('${u.id}',false)">rückgängig</button></div>`
      : (a.zahl.length ? a.zahl.map(z => `<div class="it"><b>${esc(nameVon(u, z.von))} zahlt ${esc(nameVon(u, z.an))} ${eur(z.betrag)}</b></div>`).join("") : '<div class="small muted">Alles ausgeglichen.</div>')
        + `<button class="btn" style="margin-top:6px" onclick="uAusgleichDlg('${u.id}')">✅ Ausgleich erfolgt …</button><div class="hint">Du wählst danach, ob alle Kosten oder nur einzelne Posten ausgeglichen sind – auch wenn ihr euch einig seid, dass keiner mehr etwas zahlt.</div>`;
  }
  return h;
}

/* --- Route & Unterkünfte --- */
function routeTab(u){
  const r = INFO.routen[u.id], f = fahrtage(u);
  let h = `<div class="sec">🗺️ Route</div>`;
  if (r) h += `<div class="u-map" id="uMap"></div><div class="it">🗺️ <span style="flex:1">${esc(r.name)} · ${r.km.toLocaleString("de-DE")} km${(r.laender || []).length ? ` · ${r.laender.map(l => `${flagge(l.cc)} ${l.km} km`).join(" · ")}` : r.laender_fertig ? "" : " · Länder werden ermittelt …"}</span>
      <a class="link small" href="/api/urlaub/gpx?id=${u.id}" download="${esc(r.name)}">GPX</a><button class="link small" onclick="uGpxWeg('${u.id}')">entfernen</button></div>`
      + (f ? `<div class="hint">Bei ${E().km_schnitt} km am Tag im Schnitt: ca. ${f.tage} Fahrtage, ${f.naechte} Übernachtungen pro Richtung (frei fahren – Etappen nur bei Bedarf).</div>` : "");
  h += `<label class="u-upload">${r ? "Andere GPX-Datei hochladen" : "📂 GPX-Datei hochladen"}<input type="file" accept=".gpx,application/gpx+xml" onchange="uGpx(event,'${u.id}')" hidden></label>
    <div class="hint"><b>Route hinzufügen (GPX-Datei):</b> 1. Route in Kurviger planen (kurviger.de oder App) · 2. exportieren und als Format <b>GPX</b> wählen – die Datei endet auf „.gpx“ · 3. hier hochladen. Zum Navigieren die GPX-Datei in Kurviger oder Calimoto öffnen – Apple Maps kommt mit vielen Zwischenzielen kaum klar.</div>`;
  // Buchungen
  const b = (u.buchungen || []).slice().sort((x, y) => (x.zeit || x.von || "").localeCompare(y.zeit || y.von || ""));
  h += `<div class="sec">📋 Buchungen & Unterkünfte <span class="r small muted">${b.filter(x => x.gebucht).length} von ${b.length} gebucht</span></div>`;
  h += b.map(x => { const fc = faehrCheck(u, x);
    return `<div class="u-book ${x.gebucht ? "ok" : ""}"><div class="it"><input type="checkbox" ${x.gebucht ? "checked" : ""} onchange="uGebucht('${u.id}','${x.id}')" title="gebucht"><span style="flex:1;min-width:0"><b>${x.name ? `${(ART[x.art] || "").split(" ")[0]} ${esc(x.name)}` : ART[x.art] || ""}</b></span>${+x.preis ? `<span>${eur(+x.preis)}</span>` : ""}<button class="ibtn" onclick="uBuchungEdit('${u.id}','${x.id}')">✏️</button><button class="ibtn" onclick="uBuchungWeg('${u.id}','${x.id}')">✕</button></div>
      <div class="small muted">${x.art === "faehre" ? `${esc(x.hafen_von || "")} → ${esc(x.hafen_nach || "")} · Abfahrt ${x.zeit ? datum(x.zeit.slice(0, 10)) + " " + x.zeit.slice(11) : "?"}${x.checkin ? ` · Check-in ${esc(x.checkin)}` : ""}` : `${x.von ? datum(x.von) : ""}${x.bis ? " – " + datum(x.bis) : ""}`}${x.nr ? ` · Nr. ${esc(x.nr)}` : ""}
        ${x.adresse ? ` · <a href="https://maps.apple.com/?daddr=${encodeURIComponent(x.adresse)}" target="_blank" rel="noopener">🧭 ${esc(x.adresse)}</a>` : ""}${x.link ? ` · <a href="${esc(x.link)}" target="_blank" rel="noopener">Buchung</a>` : ""}</div>
      ${fc ? `<div class="small u-fc ${fc.c}">${fc.t}</div>` : x.art === "faehre" ? '<div class="hint">Für die Prüfung „km ab Start bis zum Hafen“ eintragen (✏️).</div>' : ""}</div>`; }).join("") || '<div class="empty">Noch nichts eingetragen.</div>';
  h += `<button class="btn" style="margin-top:6px" onclick="uBuchungEdit('${u.id}')">+ Buchung / Unterkunft / Fähre</button>`;
  // Etappen (optional)
  const et = (u.etappen || []).slice().sort((a, c) => (a.datum || "").localeCompare(c.datum || ""));
  h += `<details class="u-etappen" ${et.length ? "open" : ""}><summary class="sec" style="cursor:pointer">🛣️ Etappen (optional)</summary>
    ${et.map(x => `<div class="it"><span class="small" style="flex:0 0 5.5em">${datum(x.datum)}</span><span style="flex:1">${esc(x.von || "")} → ${esc(x.nach || "")}</span><span class="small muted">${x.km ? x.km + " km" : ""} ${UNTERKUNFT[x.nacht] || (x.nacht === "offen" ? "Nacht offen" : "")}</span><button class="ibtn" onclick="uEtappeWeg('${u.id}','${x.id}')">✕</button></div>`).join("") || '<div class="hint">Frei fahren ist Standard. Etappen nur anlegen, wenn du fest planen musst – z. B. wegen einer Fähre.</div>'}
    <form class="add u-kform" onsubmit="uEtappeAdd(event,'${u.id}')"><input type="date" value="${u.von}" style="flex:0 0 9.5em"><input placeholder="von"><input placeholder="nach"><input type="number" placeholder="km" style="flex:0 0 5em">
      <select><option value="offen">Nacht offen</option>${Object.entries(UNTERKUNFT).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select><button class="btn">+</button></form></details>`;
  return h;
}
function karteZeichnen(u){
  const r = INFO.routen[u.id], el = document.getElementById("uMap");
  if (!r || !el) return;
  const zeichne = () => {
    if (!window.L) return;
    const m = L.map(el, {zoomControl: true, attributionControl: true});
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {maxZoom: 18, attribution: "© OpenStreetMap"}).addTo(m);
    const line = L.polyline(r.punkte, {color: "#1d4ed8", weight: 4}).addTo(m);
    L.circleMarker(r.start, {radius: 6, color: "#15803d", fillOpacity: 1}).addTo(m);
    L.circleMarker(r.ziel, {radius: 6, color: "#b91c1c", fillOpacity: 1}).addTo(m);
    m.fitBounds(line.getBounds(), {padding: [12, 12]});
  };
  if (window.L) return zeichne();
  if (!document.getElementById("leafletCss")) {
    const c = document.createElement("link"); c.id = "leafletCss"; c.rel = "stylesheet"; c.href = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css"; document.head.appendChild(c);
    const s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js"; s.onload = () => renderUrlaub(); document.head.appendChild(s);
  }
}

/* ---------------- Aktionen ---------------- */
let mitOffen = null;
const mitU = (id, fn) => save(s => { const u = (s.urlaube || []).find(x => x.id === id); if (u) fn(u, s); });
const finde = (arr, id) => (arr || []).find(x => x.id === id);
Object.assign(window, {
  uMitEdit: id => { mitOffen = mitOffen === id ? null : id; renderUrlaub(); },
  uMitDazu: (id, kid) => mitU(id, (u, s) => { const k = finde((s.urlaub_einst || {}).kontakte, kid); if (k && !(u.mitreisende ||= []).some(p => p.id === kid)) u.mitreisende.push({id: k.id, name: k.name, email: k.email || ""}); }),
  uMitNeu: (ev, id) => { ev.preventDefault(); const f = ev.target, name = f.n.value.trim(), email = f.m.value.trim(); if (!name) return;
    mitU(id, (u, s) => { s.urlaub_einst ||= standardEinst(); const ks = (s.urlaub_einst.kontakte ||= []);
      let k = ks.find(x => x.name.toLowerCase() === name.toLowerCase());
      if (!k) { k = {id: uid(), name, email}; ks.push(k); } else if (email && !k.email) k.email = email;
      if (!(u.mitreisende ||= []).some(p => p.id === k.id)) u.mitreisende.push({id: k.id, name: k.name, email: k.email || ""}); }); },
  uMitWeg: (id, pid) => { const u = U().find(x => x.id === id), p = finde(u && u.mitreisende, pid); if (!p) return;
    const inKosten = (u.kosten || []).some(k => k.zahler === pid || (k.fuer || []).includes(pid)) || (u.check || []).some(c => c.wer === pid);
    if (inKosten && !confirm(`${p.name} hat schon Kosten oder Aufgaben in diesem Urlaub.\nTrotzdem entfernen? Diese laufen dann auf dich.`)) return;
    mitU(id, u => { u.mitreisende = (u.mitreisende || []).filter(x => x.id !== pid);
      (u.kosten || []).forEach(k => { if (k.zahler === pid) k.zahler = "ich"; if (k.fuer) { k.fuer = k.fuer.filter(f => f !== pid); if (!k.fuer.length) k.fuer = ["ich"]; } });
      (u.check || []).forEach(c => { if (c.wer === pid) c.wer = "ich"; }); }); },
  uWahl: id => { sel = id; tab = "uebersicht"; renderUrlaub(); const u = U().find(x => x.id === id); if (u) wetterLaden(u); },
  uTab: k => { tab = k; renderUrlaub(); },
  uArchivToggle: o => { zeigArchiv = o; },
  uErToggle: id => { uOffen.has(id) ? uOffen.delete(id) : uOffen.add(id); renderUrlaub(); },
  uPackOffen: id => { uOffen.has(id) ? uOffen.delete(id) : uOffen.add(id); renderUrlaub(); },
  uCheck: (u, id) => mitU(u, x => { const c = finde(x.check, id); if (c) c.done = !c.done; }),
  uWer: (u, id, w) => mitU(u, x => { const c = finde(x.check, id); if (c) c.wer = w; }),
  uCheckWeg: (u, id) => mitU(u, x => { x.check = x.check.filter(c => c.id !== id); }),
  uCheckAdd: (ev, u) => { ev.preventDefault(); const [a, b] = ev.target.querySelectorAll("input"); const v = a.value.trim(); if (!v) return; mitU(u, x => (x.check ||= []).push({id: uid(), text: v, done: false, quelle: "manuell", wer: "ich", erinnerungen: [], faellig: b.value || ""})); },
  uErAdd: (ev, u, id) => { ev.preventDefault(); const v = ev.target.querySelector("input").value; if (!v) return; if (new Date(v) <= new Date()) return toast("Die Zeit liegt in der Vergangenheit");
    mitU(u, x => { const c = finde(x.check, id); if (c) (c.erinnerungen ||= []).push({id: uid(), zeit: v.slice(0, 16)}); }); toast("Erinnerung gesetzt"); },
  uErWeg: (u, id, eid) => mitU(u, x => { const c = finde(x.check, id); if (c) c.erinnerungen = (c.erinnerungen || []).filter(e => e.id !== eid); }),
  uPack: (u, id) => mitU(u, x => { const p = finde(x.pack, id); if (p) p.done = !p.done; }),
  uPackWeg: (u, id) => mitU(u, x => { x.pack = x.pack.filter(p => p.id !== id); }),
  uPackAdd: (ev, u) => { ev.preventDefault(); const [a, b] = ev.target.querySelectorAll("input"); const v = a.value.trim(); if (!v) return;
    mitU(u, x => (x.pack ||= []).push({id: uid(), text: v, menge: Math.max(1, +b.value || 1), regel: fix(Math.max(1, +b.value || 1)), liter: 0.5, basis: "Standard-Schätzung", gemessen: false, stauraum: "", done: false, baustein: "grund"})); },
  uPackStau: (u, id, v) => mitU(u, x => { const p = finde(x.pack, id); if (p) p.stauraum = v; }),
  uPackMenge: (u, id, v) => mitU(u, x => { const p = finde(x.pack, id); if (p) p.menge = Math.max(1, +v || 1); }),
  uStauMit: (u, name, an) => mitU(u, (x, s) => { const e = s.urlaub_einst || standardEinst(); const alle = (x.motorrad ? (e.stauraeume[x.motorrad] || STAU_STANDARD) : []).map(t => t.name);
    const mit = new Set(x.stauraum_mit || alle); an ? mit.add(name) : mit.delete(name); x.stauraum_mit = [...mit]; }),
  uMessen: (ev, u, id) => { ev.preventDefault(); const v = [...ev.target.querySelectorAll("input")].map(i => parseFloat(i.value.replace(",", ".")));
    let liter = v[3], mass = "";
    if (!(liter > 0) && v[0] > 0 && v[1] > 0 && v[2] > 0) { liter = v[0] * v[1] * v[2] / 1000; mass = `${v[0]} × ${v[1]} × ${v[2]}`; }
    if (!(liter > 0)) return toast("Bitte Länge, Breite, Höhe oder Liter eintragen");
    let txt = "";
    save(s => { const x = (s.urlaube || []).find(q => q.id === u); const p = x && finde(x.pack, id); if (!p) return;
      const jeStueck = p.set ? liter : liter / (p.menge || 1);   // gemessen wird meist der ganze Stapel
      Object.assign(p, {liter: jeStueck, gemessen: true, mass}); txt = p.text;
      const e = s.urlaub_einst ||= standardEinst(); const m = e.pack.find(q => q.text === p.text); if (m) Object.assign(m, {liter: jeStueck, gemessen: true, mass}); });
    toast(`Gemessen: ${fmtL(liter)} l – gilt auch für künftige Urlaube`); },
  uSetLeer: (u, id, teil) => { let jetzt = false;
    save(s => { const x = (s.urlaube || []).find(q => q.id === u); const p = x && finde(x.pack, id); if (!p) return; p.leer ||= [];
      if (p.leer.includes(teil)) p.leer = p.leer.filter(q => q !== teil); else { p.leer.push(teil); jetzt = true;
        if (!s.teile.some(t => !t.done && t.name === `Nachkaufen: ${teil}`)) s.teile.push({id: uid(), name: `Nachkaufen: ${teil}`, todo: null, done: false}); } });
    toast(jetzt ? `„${teil}“ steht jetzt bei den To-dos zum Nachkaufen` : "Wieder voll"); },
  uTeilUebernehmen: (u, t) => { mitU(u, x => { if (!(x.pack || []).some(p => p.text === t)) (x.pack ||= []).push({id: uid(), text: t, menge: 1, regel: fix(1), liter: 0.5, basis: "Standard-Schätzung", gemessen: false, stauraum: "Tankrucksack", done: false, baustein: "moto"}); }); toast(`„${t}“ ist in der Packliste`); },
  uKostenAdd: (ev, u) => { ev.preventDefault(); const f = ev.target, i = f.querySelectorAll("input"), sl = f.querySelectorAll("select");
    mitU(u, x => (x.kosten ||= []).push({id: uid(), text: i[0].value.trim(), betrag: +i[1].value, status: sl[0].value, zahler: sl[1] ? sl[1].value : "ich", fuer: leute(x).map(p => p.id)})); },
  uKostenWeg: (u, id) => mitU(u, x => { x.kosten = (x.kosten || []).filter(k => k.id !== id); }),
  uRueck: u => mitU(u, x => { x.route_rueck = x.route_rueck === false; }),
  uAusgleich: (u, an) => mitU(u, x => { x.ausgeglichen = an ? heute() : null;
    if (!an) { (x.kosten || []).forEach(k => delete k.ausgeglichen); (x.buchungen || []).forEach(b => delete b.ausgeglichen); delete x.sprit_ausgeglichen; } }),
  uAusgleichDlg: id => { const u = U().find(x => x.id === id), offen = kostenPosten(u).filter(k => !k.ausgeglichen);
    $("#uqListe").innerHTML = offen.map(k => `<label class="u-chk" style="display:flex"><input type="checkbox" value="${k.id}"> ${esc(k.text)} – ${eur(+k.betrag || 0)}</label>`).join("") || '<div class="small muted">Keine offenen Posten.</div>';
    $("#uqForm").dataset.id = id; $("#uqForm").alle.checked = false; $("#uqDlg").showModal(); },
  uAusgabe: u => belegNeu({urlaub: u}),
  uLinkAdd: (ev, u) => { ev.preventDefault(); const [a, b] = ev.target.querySelectorAll("input"); let url = b.value.trim(); if (!url) return; if (!/^https?:\/\//i.test(url)) url = "https://" + url;
    mitU(u, x => (x.links ||= []).push({id: uid(), text: a.value.trim(), url})); },
  uLinkWeg: (u, id) => mitU(u, x => { x.links = (x.links || []).filter(l => l.id !== id); }),
  uNotiz: (u, v) => mitU(u, x => { x.notizen = v; }),
  uGebucht: (u, id) => mitU(u, x => { const b = finde(x.buchungen, id); if (b) b.gebucht = !b.gebucht; }),
  uBuchungWeg: (u, id) => { if (confirm("Eintrag löschen?")) mitU(u, x => { x.buchungen = x.buchungen.filter(b => b.id !== id); }); },
  uEtappeAdd: (ev, u) => { ev.preventDefault(); const i = ev.target.querySelectorAll("input"), s = ev.target.querySelector("select");
    mitU(u, x => (x.etappen ||= []).push({id: uid(), datum: i[0].value, von: i[1].value.trim(), nach: i[2].value.trim(), km: +i[3].value || 0, nacht: s.value})); },
  uEtappeWeg: (u, id) => mitU(u, x => { x.etappen = x.etappen.filter(e => e.id !== id); }),
  uLoeschen: u => { const x = U().find(q => q.id === u); if (x && confirm(`„${x.ziel}“ wirklich löschen? Das lässt sich nicht rückgängig machen.`)) { save(s => { s.urlaube = s.urlaube.filter(q => q.id !== u); }); api("/api/urlaub/gpx-loeschen", {id: u}).catch(()=>{}); sel = null; } },
  uGpx: async (ev, u) => { const f = ev.target.files[0]; if (!f) return; if (!/\.gpx$/i.test(f.name)) toast("Hinweis: Die Datei endet nicht auf .gpx");
    try { const text = await f.text(); toast("Route wird gelesen …"); const r = await api("/api/urlaub/gpx", {id: u, name: f.name, text}); INFO.routen[u] = r;
      toast(`Route gespeichert: ${r.km} km – Länder werden ermittelt`); renderUrlaub(); setTimeout(infoLaden, 20000); setTimeout(infoLaden, 90000); }
    catch(e){ toast("GPX nicht lesbar: " + e.message); } },
  uGpxWeg: async u => { if (!confirm("Route entfernen?")) return; await api("/api/urlaub/gpx-loeschen", {id: u}).catch(()=>{}); delete INFO.routen[u]; renderUrlaub(); },
});
function erVorschlag(){ const d = new Date(); d.setDate(d.getDate() + 1); return `${dkey(d)}T09:00`; }

/* ---------------- Urlaub anlegen / bearbeiten ---------------- */
let dlgU = null, dlgOrt = null;
window.uNeu = () => uDialog(null);
window.uBearbeiten = id => uDialog(U().find(x => x.id === id));
function uDialog(u){
  dlgU = u; dlgOrt = u ? {name: u.ziel, cc: u.cc, lat: u.lat, lon: u.lon} : null;
  const f = $("#uForm"), e = E();
  $("#uDlgTitel").textContent = u ? "Urlaub bearbeiten" : "Neuer Urlaub";
  f.ziel.value = u ? u.ziel : ""; $("#uOrtTreffer").innerHTML = u && u.lat ? `<span class="small muted">📍 ${esc(u.ziel)} ${flagge(u.cc)}</span>` : "";
  const d = new Date(); d.setDate(d.getDate() + 30);
  f.von.value = u ? u.von : dkey(d); d.setDate(d.getDate() + 6); f.bis.value = u ? u.bis : dkey(d);
  f.motorrad.innerHTML = `<option value="">ohne Motorrad</option>` + (CFG.motorraeder || []).map(b => `<option ${u && u.motorrad === b.name ? "selected" : ""}>${esc(b.name)}</option>`).join("");
  [...f.querySelectorAll("[name=unterkunft]")].forEach(c => c.checked = u ? (u.unterkunft || []).includes(c.value) : c.value === "hotel");
  f.klima.value = u ? (u.klima || "") : "";
  $("#uMitListe").innerHTML = mitListe(u ? u.mitreisende || [] : []);
  $("#uVorlage").innerHTML = "";
  $("#uDlg").showModal();
}
function mitListe(sel){
  const k = E().kontakte || [];
  return (k.length ? k.map(p => `<label class="u-chk"><input type="checkbox" value="${p.id}" ${sel.some(s => s.id === p.id) ? "checked" : ""}> ${esc(p.name)}</label>`).join(" ") : "")
    + `<div class="hint">${k.length ? "" : "Noch keine Kontakte. "}Neue Mitreisende: Name und E-Mail hier eintragen oder im Urlaubs-Zahnrad.</div>`;
}
let geoT = null;
function ortSuche(){
  clearTimeout(geoT);
  const q = $("#uForm").ziel.value.trim(); if (q.length < 2) return;
  geoT = setTimeout(async () => {
    try { const r = await api("/api/urlaub/geocode?q=" + encodeURIComponent(q));
      window._geo = r.treffer;
      $("#uOrtTreffer").innerHTML = (r.treffer || []).map((t, i) => `<button type="button" class="u-link" onclick="uOrt(${i})">${flagge(t.cc)} ${esc(t.name)}<span class="small muted">${t.region ? ", " + esc(t.region) : ""}, ${esc(t.land || "")}</span></button>`).join("") || '<span class="small muted">Nichts gefunden – Name trotzdem übernehmen geht auch.</span>';
    } catch(_){}
  }, 350);
}
window.uOrt = i => { const t = window._geo[i]; dlgOrt = t; $("#uForm").ziel.value = t.name + (t.land && t.cc !== "DE" ? ` (${t.land})` : ""); $("#uOrtTreffer").innerHTML = `<span class="small muted">📍 ${esc(t.name)}, ${esc(t.land || "")} ${flagge(t.cc)}</span>`;
  klimaVorschlag(); };
async function klimaVorschlag(){
  const f = $("#uForm"); if (!dlgOrt || !dlgOrt.lat || !f.von.value) return;
  try { const k = await api(`/api/urlaub/klima?lat=${dlgOrt.lat}&lon=${dlgOrt.lon}&monat=${+f.von.value.slice(5, 7)}`);
    if (k.ok) { $("#uKlimaHint").textContent = `Vorschlag: ${({warm: "warm", mild: "mild", kalt: "kalt"})[k.klasse]} – im ${MON[+f.von.value.slice(5, 7) - 1]} üblich ${k.tmax}° tagsüber, ${k.tmin}° nachts`; if (!f.klima.value) f.klima.value = k.klasse; vorlageVorschlag(); } } catch(_){}
}
function vorlageVorschlag(){
  if (dlgU) return;
  const f = $("#uForm");
  const probe = {id: "neu", klima: f.klima.value, motorrad: f.motorrad.value, unterkunft: [...f.querySelectorAll("[name=unterkunft]:checked")].map(c => c.value)};
  const v = aehnlicheVorlage(probe);
  $("#uVorlage").innerHTML = v ? `<label class="u-chk"><input type="checkbox" name="vorlage" value="${v.id}" checked> Packliste von <b>${esc(v.ziel)} ${v.von.slice(0, 4)}</b> übernehmen (${esc(v.klima || "")}${v.motorrad ? " · Motorrad" : ""}${(v.unterkunft || []).includes("zelt") ? " · Zelt" : ""}) – Haken zurückgesetzt, Mengen passend zur neuen Dauer</label>` : "";
}
function dialogSpeichern(ev){
  ev.preventDefault();
  const f = $("#uForm"), ziel = f.ziel.value.trim();
  if (!ziel) return toast("Bitte ein Ziel eintragen");
  if (f.bis.value < f.von.value) return toast("Das Ende liegt vor dem Anfang");
  const e = E(), kontakte = e.kontakte || [];
  const gew = [...$("#uMitListe").querySelectorAll("input:checked")].map(c => kontakte.find(k => k.id === c.value)).filter(Boolean);
  const nName = f.neu_name.value.trim(), nMail = f.neu_mail.value.trim();
  let neuK = null; if (nName) { neuK = {id: uid(), name: nName, email: nMail}; gew.push(neuK); }
  const daten = {ziel, cc: dlgOrt?.cc || (dlgU?.cc) || "", lat: dlgOrt?.lat ?? dlgU?.lat ?? null, lon: dlgOrt?.lon ?? dlgU?.lon ?? null, ort_kurz: dlgOrt?.name || dlgU?.ort_kurz || ziel,
    von: f.von.value, bis: f.bis.value, motorrad: f.motorrad.value, unterkunft: [...f.querySelectorAll("[name=unterkunft]:checked")].map(c => c.value), klima: f.klima.value,
    mitreisende: gew.map(p => ({id: p.id, name: p.name, email: p.email || ""}))};
  const vorlageId = f.querySelector("[name=vorlage]:checked")?.value;
  const istNeu = !dlgU, id = dlgU ? dlgU.id : uid();
  save(s => {
    s.urlaub_einst ||= standardEinst(); s.urlaube ||= [];
    if (neuK) s.urlaub_einst.kontakte.push(neuK);
    if (istNeu) {
      const u = {id, ...daten, check: [], pack: [], kosten: [], buchungen: [], etappen: [], links: [], notizen: "", erstellt: new Date().toISOString()};
      const alt = (s.urlaube || []).find(x => x.id === vorlageId);
      STATE.urlaub_einst = s.urlaub_einst;
      u.check = checklisteBauen(u); u.pack = packlisteBauen(u, alt); laenderCheckErgaenzen(u);
      s.urlaube.push(u);
    } else {
      const u = s.urlaube.find(x => x.id === id); if (!u) return;
      const dauerAlt = dauer(u), vonAlt = u.von; Object.assign(u, daten);
      const delta = tageZw(vonAlt, u.von);
      if (delta) (u.check || []).forEach(c => { if (c.faellig) { const d = parseLocal(c.faellig); d.setDate(d.getDate() + delta); c.faellig = dkey(d); }
        (c.erinnerungen || []).forEach(e => { if (!e.gesendet) { const d = parseLocal(e.zeit); d.setDate(d.getDate() + delta); e.zeit = dkey(d) + "T" + e.zeit.slice(11); } }); });
      if (dauer(u) !== dauerAlt) u.pack.forEach(p => { if (p.regel && p.regel.typ === "tag") p.menge = menge(p, dauer(u)); });
      if (daten.motorrad && !u.check.some(c => c.quelle === "moto")) (s.urlaub_einst.moto || []).forEach(t => u.check.push({id: uid(), text: t, done: false, quelle: "moto", wer: "ich", erinnerungen: []}));
      laenderCheckErgaenzen(u);
    }
  });
  sel = id; tab = "uebersicht"; $("#uDlg").close();
  delete KLIMA[id]; delete WETTER[id];
  setTimeout(() => { const u = U().find(x => x.id === id); if (u) wetterLaden(u); }, 400);
}

/* ---------------- Buchung bearbeiten ---------------- */
let bDlg = null;
window.uBuchungEdit = (uId, bId) => {
  const u = U().find(x => x.id === uId), b = bId ? finde(u.buchungen, bId) : null;
  bDlg = {uId, bId}; const f = $("#bForm");
  f.art.value = b ? b.art : "hotel"; f.name.value = b?.name || ""; f.von.value = b?.von || u.von; f.bis.value = b?.bis || "";
  f.zeit.value = b?.zeit || ""; f.hafen_von.value = b?.hafen_von || ""; f.hafen_nach.value = b?.hafen_nach || ""; f.checkin.value = b?.checkin || ""; f.km_bis.value = b?.km_bis || "";
  f.adresse.value = b?.adresse || ""; f.nr.value = b?.nr || ""; f.link.value = b?.link || ""; f.preis.value = b?.preis || ""; f.gebucht.checked = !!b?.gebucht;
  f.zahler.innerHTML = leute(u).map(p => `<option value="${p.id}" ${(b?.zahler || "ich") === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  artUmschalten(); $("#bDlg").showModal();
};
function artUmschalten(){ const f = $("#bForm"), fa = f.art.value === "faehre"; $("#bFaehre").hidden = !fa; $("#bZeitraum").hidden = fa; }
function buchungSpeichern(ev){
  ev.preventDefault();
  const f = $("#bForm"), {uId, bId} = bDlg;
  const d = {art: f.art.value, name: f.name.value.trim(), von: f.von.value, bis: f.bis.value, zeit: f.zeit.value, hafen_von: f.hafen_von.value.trim(), hafen_nach: f.hafen_nach.value.trim(),
    checkin: f.checkin.value.trim(), km_bis: +f.km_bis.value || 0, adresse: f.adresse.value.trim(), nr: f.nr.value.trim(), link: f.link.value.trim() && !/^https?:\/\//i.test(f.link.value.trim()) ? "https://" + f.link.value.trim() : f.link.value.trim(),
    preis: +f.preis.value || 0, gebucht: f.gebucht.checked, zahler: f.zahler.value};
  mitU(uId, u => { u.buchungen ||= []; const b = bId && finde(u.buchungen, bId); if (b) Object.assign(b, d); else u.buchungen.push({id: uid(), ...d}); });
  $("#bDlg").close();
}

/* ---------------- Urlaubs-Zahnrad ---------------- */
window.uEinst = () => {
  const e = E(), f = $("#ueForm");
  f.grund.value = e.grund.join("\n"); f.moto.value = e.moto.join("\n"); f.ausland.value = e.ausland.join("\n");
  f.aufschlag.value = e.aufschlag; f.km_schnitt.value = e.km_schnitt; f.km_max.value = e.km_max;
  $("#ueBikes").innerHTML = (CFG.motorraeder || []).map(b => { const st = e.stauraeume[b.name] || STAU_STANDARD;
    return `<fieldset><legend>🏍️ ${esc(b.name)}</legend><label>Verbrauch (l/100 km)</label><input data-verbrauch="${esc(b.name)}" inputmode="decimal" value="${e.verbrauch[b.name] ?? ""}" placeholder="z. B. 5">
      <label>Stauräume – einer pro Zeile: Name; Liter (leer = ohne Limit)</label><textarea data-stau="${esc(b.name)}" rows="5">${st.map(s => `${s.name}; ${s.liter ?? ""}`).join("\n")}</textarea></fieldset>`; }).join("") || '<div class="hint">Keine Motorräder eingetragen (normale Einstellungen → Motorrad-Check).</div>';
  f.preise.value = Object.entries(e.preise).map(([k, v]) => `${k}; ${v}`).join("\n");
  $("#uePreiseStand").textContent = e.preise_stand || "";
  f.kontakte.value = (e.kontakte || []).map(k => `${k.name}; ${k.email || ""}`).join("\n");
  $("#uePack").innerHTML = packMasterHtml(e.pack);
  $("#ueDlg").showModal();
};
function packMasterHtml(pack){
  return Object.entries(BAUSTEINE).map(([k, n]) => `<details><summary><b>${n}</b> <span class="small muted">${pack.filter(p => p.baustein === k).length}</span></summary>
    ${pack.filter(p => p.baustein === k).map(p => `<div class="u-pm" data-id="${p.id}">
      <input data-f="text" value="${esc(p.text)}" style="flex:2">
      <select data-f="regel"><option value="fix" ${p.regel?.typ !== "tag" ? "selected" : ""}>fest</option><option value="tag" ${p.regel?.typ === "tag" ? "selected" : ""}>pro Tag</option></select>
      <input data-f="n" title="Menge bzw. Faktor pro Tag" value="${p.regel?.typ === "tag" ? String(p.regel.faktor).replace(".", ",") : p.regel?.n || 1}" style="width:3.5em">
      <input data-f="auf" title="+ % Aufschlag" placeholder="+%" value="${p.regel?.aufschlag || ""}" style="width:3.2em">
      <input data-f="max" title="Obergrenze" placeholder="max" value="${p.regel?.max || ""}" style="width:3.2em">
      <input data-f="liter" title="Liter je Stück" value="${String(p.liter ?? "").replace(".", ",")}" style="width:3.5em"><span class="small muted">l${p.gemessen ? " 📏" : ""}</span>
      <input data-f="stau" title="Stauraum" value="${esc(p.stauraum || "")}" placeholder="Stauraum" style="flex:1">
      <button type="button" class="ibtn" onclick="this.parentElement.remove()">✕</button>
      <div class="hint" style="flex-basis:100%;margin:0 0 4px">Annahme: <input data-f="basis" value="${esc(p.basis || "")}" style="width:60%;padding:2px 6px">${p.set ? ` · Set: <input data-f="set" value="${esc(p.set.join(", "))}" style="width:90%;padding:2px 6px">` : ""}</div></div>`).join("")}
    <button type="button" class="link small" onclick="uPmNeu(this,'${k}')">+ Teil</button></details>`).join("");
}
window.uPmNeu = (btn, k) => { const d = document.createElement("div"); d.innerHTML = packMasterHtml([{id: uid(), text: "", baustein: k, regel: fix(1), liter: 0.5, basis: "", stauraum: ""}]);
  const neu = d.querySelector(".u-pm"); btn.before(neu); neu.querySelector("input").focus(); };
function einstSpeichern(ev){
  ev.preventDefault();
  const f = $("#ueForm"), zeilen = t => t.split("\n").map(x => x.trim()).filter(Boolean), zahl = v => parseFloat(String(v).replace(",", "."));
  const pack = [...document.querySelectorAll("#uePack .u-pm")].map(r => { const g = n => r.querySelector(`[data-f=${n}]`)?.value ?? "";
    const text = g("text").trim(); if (!text) return null;
    const alt = E().pack.find(p => p.id === r.dataset.id) || {};
    const baustein = alt.baustein || r.closest("details").querySelector("button[onclick^=uPmNeu]").getAttribute("onclick").match(/'(\w+)'\)/)[1];
    const regel = g("regel") === "tag" ? proTag(zahl(g("n")) || 1, zahl(g("auf")) || 0, zahl(g("max")) || 0) : fix(zahl(g("n")) || 1);
    const liter = zahl(g("liter")) || 0;
    const setStr = r.querySelector("[data-f=set]") ? g("set") : null;
    return {...alt, id: r.dataset.id, text, baustein, regel, liter, gemessen: alt.gemessen && alt.liter === liter, basis: g("basis").trim(), stauraum: g("stau").trim(),
      ...(setStr !== null ? {set: setStr.split(",").map(x => x.trim()).filter(Boolean)} : {})}; }).filter(Boolean);
  const stauraeume = {}, verbrauch = {};
  document.querySelectorAll("#ueBikes [data-stau]").forEach(t => { stauraeume[t.dataset.stau] = zeilen(t.value).map(z => { const [n, l] = z.split(";"); return {name: n.trim(), liter: zahl(l) || null}; }); });
  document.querySelectorAll("#ueBikes [data-verbrauch]").forEach(i => { if (zahl(i.value) > 0) verbrauch[i.dataset.verbrauch] = zahl(i.value); });
  const preise = {}; zeilen(f.preise.value).forEach(z => { const [k, v] = z.split(";"); if (k && zahl(v) > 0) preise[k.trim().toUpperCase()] = zahl(v); });
  const altK = E().kontakte || [];
  const kontakte = zeilen(f.kontakte.value).map(z => { const [n, m] = z.split(";"); const name = n.trim(), email = (m || "").trim(); const a = altK.find(k => k.name === name); return {id: a ? a.id : uid(), name, email}; });
  save(s => { s.urlaub_einst = {...(s.urlaub_einst || standardEinst()), grund: zeilen(f.grund.value), moto: zeilen(f.moto.value), ausland: zeilen(f.ausland.value),
    aufschlag: zahl(f.aufschlag.value) || 0, km_schnitt: zahl(f.km_schnitt.value) || 400, km_max: zahl(f.km_max.value) || 600, pack, stauraeume, verbrauch, preise, kontakte}; });
  $("#ueDlg").close(); toast("Urlaubs-Einstellungen gespeichert");
}

/* ---------------- Auswerten nach dem Urlaub ---------------- */
window.uAuswerten = id => {
  const u = U().find(x => x.id === id);
  $("#uaListe").innerHTML = (u.pack || []).map(p => `<label class="u-chk" style="display:flex"><input type="checkbox" value="${esc(p.text)}"> ${esc(p.text)}</label>`).join("");
  $("#uaForm").dataset.id = id; $("#uaForm").fehlte.value = ""; $("#uaDlg").showModal();
};
function auswertenSpeichern(ev){
  ev.preventDefault();
  const f = $("#uaForm"), weg = [...f.querySelectorAll("#uaListe input:checked")].map(c => c.value), neu = f.fehlte.value.split("\n").map(x => x.trim()).filter(Boolean);
  save(s => { const e = s.urlaub_einst ||= standardEinst(); e.pack = e.pack.filter(p => !weg.includes(p.text));
    neu.forEach(t => e.pack.push({id: uid(), text: t, baustein: "grund", regel: fix(1), liter: 0.5, basis: "Standard-Schätzung", gemessen: false, stauraum: ""}));
    const u = (s.urlaube || []).find(x => x.id === f.dataset.id); if (u) u.ausgewertet = true; });
  $("#uaDlg").close(); toast(`Hauptliste angepasst: ${weg.length} raus, ${neu.length} dazu`);
}

/* ---------------- Export / E-Mail ---------------- */
const TEILE = [["uebersicht", "Übersicht (Ziel, Zeitraum, Mitreisende)"], ["check", "Checkliste"], ["pack", "Packliste (nur bei Bedarf, z. B. für dich selbst)"], ["kosten", "Kosten & Abrechnung"], ["buchungen", "Unterkünfte, Buchungen & Links"], ["route", "Route (GPX-Datei extra)"], ["belege", "Belege (Fotos als Anhang)"]];
window.uExport = id => {
  const u = U().find(x => x.id === id), ph = phase(u);
  const vor = ph === "vor" ? ["uebersicht", "check", "buchungen", "route"] : ["kosten"];  // Packliste nie vorgehakt – jeder packt anders
  $("#uxListe").innerHTML = TEILE.map(([k, n]) => `<label class="u-chk" style="display:flex"><input type="checkbox" value="${k}" ${vor.includes(k) ? "checked" : ""} ${k === "route" && !INFO.routen[id] ? "disabled" : ""}> ${n}${k === "route" && !INFO.routen[id] ? ' <span class="small muted">(keine Route)</span>' : ""}</label>`).join("");
  $("#uxForm").dataset.id = id;
  $("#uxHint").textContent = ph === "vor" ? "Vor dem Urlaub: alles außer Kosten und Packliste vorausgewählt." : "Im/nach dem Urlaub: nur die Kosten vorausgewählt.";
  $("#uxMailHint").textContent = MOBILE ? "Öffnet das Teilen-Fenster – dort Mail oder Gmail wählen, die Dateien hängen schon dran." : "Lädt die Dateien herunter und öffnet Gmail mit fertigem Entwurf – die Dateien aus dem Download-Ordner in die Mail ziehen.";
  $("#uxDlg").showModal();
};
function abschnitte(u, teile){
  const a = [], pers = leute(u);
  if (teile.includes("uebersicht")) a.push({titel: "Übersicht", zeilen: [`Ziel: ${u.ziel}`, `Zeitraum: ${datumJ(u.von)} bis ${datumJ(u.bis)} (${dauer(u)} Tage)`,
    u.motorrad ? `Motorrad: ${u.motorrad}` : "", `Unterkunft: ${(u.unterkunft || []).map(x => UNTERKUNFT[x].replace(/^\S+ /, "")).join(", ") || "–"}`,
    (u.mitreisende || []).length ? `Mitreisende: ${u.mitreisende.map(p => p.name).join(", ")}` : "", ...(laenderVon(u).map(cc => { const L = INFO.laender[cc]; return L ? `${L.name}: ${L.hinweise.join("; ")}` : ""; }))].filter(Boolean)});
  if (teile.includes("check")) a.push({titel: "Checkliste", zeilen: (u.check || []).map(c => `${c.done ? "[x]" : "[  ]"} ${c.text}${pers.length > 1 && c.wer !== "ich" ? ` – ${nameVon(u, c.wer)}` : ""}`)});
  if (teile.includes("pack")) { const z = []; const gr = {}; (u.pack || []).forEach(p => (gr[p.stauraum || "Sonstiges"] ||= []).push(p));
    Object.entries(gr).forEach(([g, ps]) => { z.push(`**${g}**`); ps.forEach(p => z.push(`${p.done ? "[x]" : "[  ]"} ${(p.menge || 1) > 1 ? p.menge + "× " : ""}${p.text}${p.set ? " (" + p.set.join(", ") + ")" : ""}`)); });
    a.push({titel: "Packliste", zeilen: z}); }
  if (teile.includes("kosten")) { const ab = abrechnung(u);
    const z = kostenPosten(u).map(k => `${k.text}: ${k.auto === true ? "ca. " : ""}${eur(+k.betrag || 0)}${pers.length > 1 ? ` – bezahlt von ${nameVon(u, k.zahler)}` : ""}`);
    z.push(`**Gesamt: ${eur(ab.summe)}${pers.length > 1 ? ` – pro Person ca. ${eur(ab.summe / pers.length)}` : ""}**`);
    if (pers.length > 1) { z.push(""); z.push("**Abrechnung**"); pers.forEach(p => z.push(`${p.name}: bezahlt ${eur(ab.bal[p.id].bezahlt)}, Anteil ${eur(ab.bal[p.id].anteil)}`));
      if (u.ausgeglichen) z.push(`Ausgleich erfolgt am ${datumJ(u.ausgeglichen)}.`); else ab.zahl.forEach(x => z.push(`**${nameVon(u, x.von)} zahlt ${nameVon(u, x.an)} ${eur(x.betrag)}**`)); }
    a.push({titel: "Kosten", zeilen: z}); }
  if (teile.includes("buchungen")) a.push({titel: "Unterkünfte & Buchungen", zeilen: [...(u.buchungen || []).map(b => `${b.gebucht ? "[x] gebucht" : "[  ] offen"} – ${(ART[b.art] || "").replace(/^\S+ /, "")}: ${b.name || ""}${b.art === "faehre" ? ` (${b.hafen_von || ""} -> ${b.hafen_nach || ""}, Abfahrt ${b.zeit ? datumJ(b.zeit.slice(0, 10)) + " " + b.zeit.slice(11) : "?"})` : b.von ? ` (${datumJ(b.von)}${b.bis ? " bis " + datumJ(b.bis) : ""})` : ""}${b.nr ? `, Nr. ${b.nr}` : ""}${b.adresse ? `, ${b.adresse}` : ""}`),
    ...(u.links || []).map(l => `Link: ${l.text ? l.text + " – " : ""}${l.url}`), ...(u.notizen ? ["", "Notizen: " + u.notizen] : [])]});
  if (teile.includes("route") && INFO.routen[u.id]) { const r = INFO.routen[u.id]; a.push({titel: "Route", zeilen: [`${r.name}: ${r.km} km${(r.laender || []).length ? " – " + r.laender.map(l => `${l.cc} ${l.km} km`).join(", ") : ""}`, "Die Route liegt als GPX-Datei bei – zum Navigieren in Kurviger oder Calimoto öffnen."]}); }
  return a;
}
async function dateienBauen(u, teile){
  const r = await fetch("/api/urlaub/pdf", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({titel: `Urlaub ${u.ziel} – ${datumJ(u.von)} bis ${datumJ(u.bis)}`, abschnitte: abschnitte(u, teile)})});
  if (!r.ok) throw new Error("PDF konnte nicht erstellt werden");
  const name = `Urlaub ${u.ziel} ${u.von.slice(0, 4)}`.replace(/[^\wäöüÄÖÜß .-]/g, "").trim();
  const files = [new File([await r.blob()], name + ".pdf", {type: "application/pdf"})];
  if (teile.includes("belege")) { const ids = [...(u.kosten || []), ...(u.buchungen || [])].map(k => k.beleg).filter(Boolean);
    for (const [i, bid] of ids.entries()) { const r2 = await fetch(`/api/beleg?id=${encodeURIComponent(bid)}`); if (r2.ok) files.push(new File([await r2.blob()], `Beleg ${i + 1} ${bid}`, {type: r2.headers.get("Content-Type") || "image/jpeg"})); } }
  if (teile.includes("route") && INFO.routen[u.id]) { const g = await fetch(`/api/urlaub/gpx?id=${u.id}`); if (g.ok) files.push(new File([await g.blob()], INFO.routen[u.id].name.replace(/[^\w .-]/g, "") || "route.gpx", {type: "application/gpx+xml"})); }
  return files;
}
function herunterladen(files){ files.forEach(f => { const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); }); }
async function exportAusfuehren(ev){
  ev.preventDefault();
  const wie = ev.submitter?.value || "pdf", f = $("#uxForm"), u = U().find(x => x.id === f.dataset.id);
  const teile = [...f.querySelectorAll("#uxListe input:checked")].map(c => c.value);
  if (!teile.length) return toast("Bitte mindestens einen Teil auswählen");
  if (DEMO) return toast("In der Vorschau nicht verfügbar");
  try {
    const files = await dateienBauen(u, teile);
    const betreff = `Urlaub ${u.ziel} – ${datum(u.von)} bis ${datum(u.bis)}${u.bis.slice(0, 4)}`;
    const mit = u.mitreisende || [];
    const anrede = mit.length === 1 ? `Hallo ${(mit[0].name || "").trim().split(/\s+/)[0]},` : mit.length > 1 ? "Hallo zusammen," : "Hallo,";
    const text = `${anrede}\n\nanbei die Infos zu unserem Urlaub nach ${u.ziel} (${datumJ(u.von)} bis ${datumJ(u.bis)}).\n` +
      ((u.check || []).some(c => c.wer && c.wer !== "ich") ? "\nWer übernimmt was:\n" + u.check.filter(c => c.wer && c.wer !== "ich" && !c.done).map(c => `- ${nameVon(u, c.wer)}: ${c.text}`).join("\n") + "\n" : "") +
      (teile.includes("kosten") && (u.mitreisende || []).length && !u.ausgeglichen ? "\nAbrechnung:\n" + abrechnung(u).zahl.map(z => `- ${nameVon(u, z.von)} zahlt ${nameVon(u, z.an)} ${eur(z.betrag)}`).join("\n") + "\n" : "") + "\nBeste Grüße\nChrischi";
    const an = (u.mitreisende || []).map(p => p.email).filter(Boolean).join(",");
    if (wie === "mail" && MOBILE && navigator.canShare && navigator.canShare({files})) { await navigator.share({files, title: betreff, text}); }
    else if (wie === "mail") { herunterladen(files); window.open(`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(an)}&su=${encodeURIComponent(betreff)}&body=${encodeURIComponent(text)}`, "_blank", "noopener"); toast("Dateien heruntergeladen – bitte in die Mail ziehen"); }
    else herunterladen(files);
    $("#uxDlg").close();
  } catch(e){ if (e.name !== "AbortError") toast("Export fehlgeschlagen: " + e.message); }
}

/* ---------------- Dialoge (HTML) ---------------- */
document.body.insertAdjacentHTML("beforeend", `
<dialog id="uDlg"><form method="dialog" id="uForm"><div class="dlg"><h3 id="uDlgTitel">Neuer Urlaub</h3>
  <label>Ziel (Ort suchen und antippen)</label><input name="ziel" autocomplete="off" placeholder="z. B. Lagos oder Harz"><div id="uOrtTreffer" class="u-links" style="margin-top:4px"></div>
  <div class="two"><div><label>Von</label><input type="date" name="von" required></div><div><label>Bis</label><input type="date" name="bis" required></div></div>
  <div class="two"><div><label>Motorrad</label><select name="motorrad"></select></div><div><label>Klima am Ziel</label><select name="klima"><option value="">automatisch</option><option value="warm">☀️ warm</option><option value="mild">🌤️ mild</option><option value="kalt">🥶 kalt</option></select><div class="hint" id="uKlimaHint"></div></div></div>
  <label>Unterkunft (mehrere möglich)</label><div>${Object.entries(UNTERKUNFT).map(([k, v]) => `<label class="u-chk"><input type="checkbox" name="unterkunft" value="${k}"> ${v}</label>`).join(" ")}</div>
  <label>Mitreisende</label><div id="uMitListe"></div>
  <div class="two"><div><input name="neu_name" placeholder="Neue Person: Name"></div><div><input name="neu_mail" placeholder="E-Mail (optional)" inputmode="email"></div></div>
  <div id="uVorlage" style="margin-top:8px"></div>
</div><div class="foot"><button type="button" class="btn ghost" onclick="this.closest('dialog').close()">Abbrechen</button><button class="btn">Speichern</button></div></form></dialog>

<dialog id="bDlg"><form method="dialog" id="bForm"><div class="dlg"><h3>Buchung / Unterkunft / Fähre</h3>
  <div class="two"><div><label>Art</label><select name="art">${Object.entries(ART).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></div><div><label>Name</label><input name="name" placeholder="z. B. Hotel Lagos / Brittany Ferries"></div></div>
  <div id="bZeitraum" class="two"><div><label>Ab / Anreise</label><input type="date" name="von"></div><div><label>Bis / Abreise</label><input type="date" name="bis"></div></div>
  <div id="bFaehre" hidden><div class="two"><div><label>Abfahrt</label><input type="datetime-local" name="zeit"></div><div><label>Check-in (z. B. 60 min vorher)</label><input name="checkin"></div></div>
    <div class="three"><div><label>Hafen von</label><input name="hafen_von"></div><div><label>Hafen nach</label><input name="hafen_nach"></div><div><label>km ab Start bis Hafen</label><input type="number" name="km_bis" min="0"></div></div>
    <div class="hint">Mit den km prüft das Dashboard, ob du die Fähre mit deinem Tagesschnitt schaffst – so kannst du Abfahrten vor dem Buchen ausprobieren.</div></div>
  <label>Adresse (für den Navi-Knopf)</label><input name="adresse">
  <div class="three"><div><label>Buchungsnummer</label><input name="nr"></div><div><label>Preis (€)</label><input type="number" step="0.01" min="0" name="preis"></div><div><label>Bezahlt von</label><select name="zahler"></select></div></div>
  <label>Link zur Buchung</label><input name="link" inputmode="url">
  <label class="u-chk" style="margin-top:10px"><input type="checkbox" name="gebucht"> gebucht</label>
</div><div class="foot"><button type="button" class="btn ghost" onclick="this.closest('dialog').close()">Abbrechen</button><button class="btn">Speichern</button></div></form></dialog>

<dialog id="ueDlg"><form method="dialog" id="ueForm"><div class="dlg"><h3>⚙ Urlaubs-Einstellungen</h3>
  <fieldset><legend>Checklisten-Vorlagen (ein Punkt pro Zeile)</legend><div class="hint">Zeitpunkt anhängen: „@Abreise 07:00“, „@Rückkehr 18:00“ oder „@-3“ (3 Tage vor Abreise). Dann steht der Punkt chronologisch richtig und erinnert dich per Push, wenn eine Uhrzeit dabei ist.</div><label>Grundliste – bei jedem Urlaub</label><textarea name="grund" rows="4"></textarea>
    <label>Zusätzlich mit Motorrad</label><textarea name="moto" rows="4"></textarea><label>Zusätzlich im Ausland</label><textarea name="ausland" rows="3"></textarea></fieldset>
  <fieldset><legend>Packliste – Hauptliste</legend><div class="hint">Regel „pro Tag“: Faktor (z. B. 1 oder 0,5), + % Aufschlag, optional Obergrenze. Liter je Stück; gemessene Werte (📏) kommen aus den Urlauben. Sets wie die Waschtasche haben eine Inhaltsliste.</div><div id="uePack"></div></fieldset>
  <div id="ueBikes"></div>
  <fieldset><legend>Sprit & Fahren</legend><div class="three"><div><label>Premium-Aufschlag €/l</label><input name="aufschlag" inputmode="decimal"></div><div><label>km/Tag im Schnitt</label><input name="km_schnitt" type="number"></div><div><label>km/Tag höchstens</label><input name="km_max" type="number"></div></div>
    <label>Spritpreise Ausland (Super E5, €/l) – Land; Preis</label><textarea name="preise" rows="4"></textarea><div class="hint">Stand: <span id="uePreiseStand"></span>. Deutschland kommt automatisch von Tankerkönig.</div></fieldset>
  <fieldset><legend>Kontakte für Mitreisende</legend><label>Name; E-Mail – eine Person pro Zeile</label><textarea name="kontakte" rows="3"></textarea></fieldset>
</div><div class="foot"><button type="button" class="btn ghost" onclick="this.closest('dialog').close()">Abbrechen</button><button class="btn">Speichern</button></div></form></dialog>

<dialog id="uxDlg"><form method="dialog" id="uxForm"><div class="dlg"><h3>📤 Export</h3><div class="hint" id="uxHint"></div><div id="uxListe" style="margin:8px 0"></div><div class="hint" id="uxMailHint"></div></div>
<div class="foot"><button type="button" class="btn ghost" onclick="this.closest('dialog').close()">Abbrechen</button><button class="btn ghost" value="pdf">PDF herunterladen</button><button class="btn" value="mail">Per E-Mail schicken</button></div></form></dialog>

<dialog id="uqDlg"><form method="dialog" id="uqForm"><div class="dlg"><h3>✅ Was ist ausgeglichen?</h3>
  <label class="u-chk" style="display:flex;font-weight:700"><input type="checkbox" name="alle" onchange="document.querySelectorAll('#uqListe input').forEach(i=>{i.checked=this.checked;i.disabled=this.checked})"> Alle Kosten – die Abrechnung ist komplett erledigt</label>
  <div class="hint" style="margin:6px 0">Oder nur einzelne Posten auswählen, z. B. das Tanken:</div><div id="uqListe" style="max-height:40vh;overflow:auto"></div></div>
<div class="foot"><button type="button" class="btn ghost" onclick="this.closest('dialog').close()">Abbrechen</button><button class="btn">Bestätigen</button></div></form></dialog>

<dialog id="uaDlg"><form method="dialog" id="uaForm"><div class="dlg"><h3>🎒 Packliste auswerten</h3><div class="hint">Was hast du nicht gebraucht? Angehakte Teile fliegen aus der Hauptliste.</div><div id="uaListe" style="margin:8px 0;max-height:40vh;overflow:auto"></div>
  <label>Was hat gefehlt? (eins pro Zeile – kommt in die Hauptliste)</label><textarea name="fehlte" rows="3"></textarea></div>
<div class="foot"><button type="button" class="btn ghost" onclick="this.closest('dialog').close()">Abbrechen</button><button class="btn">Übernehmen</button></div></form></dialog>`);

$("#uForm").addEventListener("submit", dialogSpeichern);
$("#uForm").ziel.addEventListener("input", ortSuche);
$("#uForm").von.addEventListener("change", () => { const f = $("#uForm"); if (f.bis.value < f.von.value) f.bis.value = f.von.value; klimaVorschlag(); });
["motorrad", "klima"].forEach(n => $("#uForm")[n].addEventListener("change", vorlageVorschlag));
$("#uForm").addEventListener("change", e => { if (e.target.name === "unterkunft") vorlageVorschlag(); });
$("#bForm").addEventListener("submit", buchungSpeichern);
$("#bForm").art.addEventListener("change", artUmschalten);
$("#ueForm").addEventListener("submit", einstSpeichern);
$("#uaForm").addEventListener("submit", auswertenSpeichern);
$("#uqForm").addEventListener("submit", ev => { ev.preventDefault(); const f = $("#uqForm"), id = f.dataset.id, alle = f.alle.checked;
  const ids = [...f.querySelectorAll("#uqListe input:checked")].map(i => i.value);
  if (!alle && !ids.length) return toast("Bitte „Alle Kosten“ oder einzelne Posten auswählen");
  mitU(id, x => {
    const markiere = pid => { if (pid === "sprit") x.sprit_ausgeglichen = true; else if (pid.startsWith("b-")) { const b = finde(x.buchungen, pid.slice(2)); if (b) b.ausgeglichen = true; } else { const k = finde(x.kosten, pid); if (k) k.ausgeglichen = true; } };
    if (alle) { x.ausgeglichen = heute(); kostenPosten(x).forEach(k => markiere(k.id)); }
    else { ids.forEach(markiere); if (kostenPosten(x).every(k => k.ausgeglichen)) x.ausgeglichen = heute(); }
  });
  $("#uqDlg").close(); toast(alle ? "Abrechnung komplett ausgeglichen" : `${ids.length} Posten als ausgeglichen markiert`); });
$("#uxForm").addEventListener("submit", exportAusfuehren);
$("#uNeuBtn").addEventListener("click", window.uNeu);
$("#uCfgBtn").addEventListener("click", window.uEinst);

/* =====================================================================
   Belege & Tanken (ab V2.0)
   Foto → Texterkennung im Browser (Tesseract.js) → prüfen → speichern.
   Tankungen liegen gemeinsam in STATE.tankungen (pro Motorrad), Urlaubs-Ausgaben in u.kosten.
   ===================================================================== */
const BELEG_ART = {tanken: "⛽ Tanken", kilometer: "🔢 Kilometerstand", unterkunft: "🏨 Unterkunft", faehre: "⛴️ Fähre", maut: "🛣️ Maut", essen: "🍽️ Essen", einkauf: "🛒 Einkauf für alle",
  parken: "🅿️ Parken", eintritt: "🎟️ Eintritt", vignette: "🏷️ Vignette", reparatur: "🔧 Reparatur", sonst: "📌 Sonstiges"};
const T = () => (STATE.tankungen ||= []);
const KM = () => (STATE.kmstaende ||= []);
// Letzter bekannter Kilometerstand eines Fahrzeugs (aus km-Fotos und Tankungen)
function kmVon(bike){
  const alle = [...KM().filter(x => x.motorrad === bike), ...T().filter(x => x.motorrad === bike && +x.km > 0)];
  if (!alle.length) return null;
  return alle.reduce((a, x) => (+x.km > +a.km ? x : a));
}
window.kmVon = kmVon;
// Welches Fahrzeug passt zu einem abgelesenen Stand? Das mit dem nächstkleineren letzten Stand (höchstens 20.000 km Abstand)
function fahrzeugZuKm(km){
  let best = null;
  (CFG.motorraeder || []).forEach(b => { const l = kmVon(b.name); if (!l) return; const d = km - l.km;
    if (d >= 0 && d <= 20000 && (!best || d < best.d)) best = {name: b.name, d, l}; });
  return best;
}

// Verbrauch je Motorrad aus Volltankungen: Liter seit der letzten Volltankung ÷ gefahrene km
function verbrauchVon(bike){
  const t = T().filter(x => x.motorrad === bike && +x.km > 0).sort((a, b) => a.km - b.km);
  let letzteVoll = null, liter = 0; const werte = [];
  t.forEach(x => {
    if (letzteVoll !== null) liter += +x.liter || 0;
    if (x.voll) { if (letzteVoll !== null && x.km > letzteVoll.km && liter > 0) werte.push({l100: liter / (x.km - letzteVoll.km) * 100}); letzteVoll = x; liter = 0; }
  });
  const letzte = werte.slice(-5);
  return {schnitt: letzte.length ? letzte.reduce((a, w) => a + w.l100, 0) / letzte.length : null, anzahl: werte.length,
          km: t.length ? t[t.length - 1].km : null, zuletzt: t.length ? t[t.length - 1].datum : null};
}
window.tankInfo = bike => {
  const v = verbrauchVon(bike), k = kmVon(bike);
  if (!v.schnitt && !T().some(x => x.motorrad === bike)) return "";
  const teile = [];
  if (v.schnitt) teile.push(`⛽ ${fmtL(v.schnitt)} l/100 km`);
  else if (T().some(x => x.motorrad === bike)) teile.push("⛽ Verbrauch nach der 2. Volltankung");
  return `<div class="small muted" style="margin:2px 0 4px">${teile.join(" · ")}</div>`;
};

/* --- Texterkennung --- */
let tessLaden = null;
function tesseract(){
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  return tessLaden ||= new Promise((ok, fail) => { const s = document.createElement("script"); s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
    s.onload = () => ok(window.Tesseract); s.onerror = () => fail(new Error("Texterkennung nicht ladbar")); document.head.appendChild(s); });
}
const zahl = s => parseFloat(String(s).replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
function belegAuswerten(text){
  const t = text.replace(/\r/g, ""), r = {};
  // Betrag: bevorzugt Zeilen mit Summe/Gesamt/Total/Zu zahlen, sonst größter €-Betrag
  const zeilen = t.split("\n");
  const betragAus = z => [...z.matchAll(/(\d{1,4}(?:[.\s]\d{3})*[,.]\d{2})(?!\d)/g)].map(m => zahl(m[1])).filter(x => x > 0 && x < 10000);
  for (const z of zeilen) if (/summe|gesamt|total|zu zahlen|betrag|bar|ec-?karte|kartenzahlung/i.test(z)) { const b = betragAus(z); if (b.length) { r.betrag = Math.max(...b); break; } }
  if (!r.betrag) { const alle = zeilen.filter(z => /€|eur/i.test(z)).flatMap(betragAus); if (alle.length) r.betrag = Math.max(...alle); }
  const l = /(\d{1,3}[,.]\d{1,3})\s*(?:l\b|ltr|liter)/i.exec(t) || /(?:menge|liter|ltr)\D{0,12}(\d{1,3}[,.]\d{1,3})/i.exec(t);
  if (l) r.liter = zahl(l[1]);
  const d = /(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})/.exec(t);
  if (d) { const y = d[3].length === 2 ? "20" + d[3] : d[3]; if (+d[2] <= 12 && +d[1] <= 31) r.datum = `${y}-${pad(+d[2])}-${pad(+d[1])}`; }
  // Kilometerstand vom Tacho: größte 3–6-stellige ganze Zahl, die nicht Teil von Datum/Uhrzeit/Betrag ist
  const ganz = [...t.replace(/\d{1,2}[.:\/]\d{1,2}([.:\/]\d{2,4})?/g, " ").matchAll(/(?<![\d,.])(\d{1,3}(?:[.\s]\d{3})+|\d{3,6})(?![\d,])/g)].map(m => +m[1].replace(/[.\s]/g, "")).filter(x => x >= 100 && x < 1000000);
  if (ganz.length) r.km = Math.max(...ganz);
  if (/\b(odo|km|total)\b/i.test(t) && !r.betrag) r.art = "kilometer";
  else if (/super|diesel|e10|e5|benzin|kraftstoff|zapfs|liter/i.test(t)) r.art = "tanken";
  else if (/camping|hotel|übernacht|nacht|pension|hostel/i.test(t)) r.art = "unterkunft";
  else if (/ferry|fähre|ferries|traghetto|ferri/i.test(t)) r.art = "faehre";
  else if (/maut|péage|peage|peaje|portagem|toll|pedaggio/i.test(t)) r.art = "maut";
  else if (/parking|parken|parkhaus|stationnement/i.test(t)) r.art = "parken";
  return r;
}
async function verkleinern(file){
  const img = await createImageBitmap(file).catch(() => null);
  if (!img) return await new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(file); });
  const max = 1600, f = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement("canvas"); c.width = Math.round(img.width * f); c.height = Math.round(img.height * f);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.82);
}

/* --- Dialog --- */
let bgBild = null, bgVorgabe = {};
/* Welcher Urlaub passt zum Belegdatum? Reisezeitraum ±1 Tag (An-/Abreise), sonst keiner */
function urlaubFuerDatum(datum){
  if (!datum) return null;
  const plus = (d, n) => { const x = new Date(d + "T12:00"); x.setDate(x.getDate() + n); return dkey(x); };
  const k = U().filter(u => !imArchiv(u) && u.von && u.bis);
  return k.find(u => u.von <= datum && datum <= u.bis) || k.find(u => plus(u.von, -1) <= datum && datum <= plus(u.bis, 1)) || null;
}
let bgUrlaubAuto = false;
function bgUrlaubNachDatum(){
  const f = $("#bgForm"); if (!bgUrlaubAuto) return;
  const u = urlaubFuerDatum(f.datum.value);
  f.urlaub.value = u ? u.id : "";
  $("#bgAuto").textContent = u ? `↳ automatisch zugeordnet: ${u.ziel} (Belegdatum liegt im Reisezeitraum)` : "↳ Belegdatum liegt in keinem Urlaub – wird als allgemeiner Beleg gespeichert";
  bgUmschalten();
}
let bgFzAuto = true;
function bgKmFahrzeug(){
  const f = $("#bgForm"), km = zahl(f.kmstand.value), h = $("#bgKmHint");
  if (!km) { h.textContent = ""; return; }
  const p = bgFzAuto ? fahrzeugZuKm(km) : null;
  if (p) { f.fz_km.value = p.name; h.textContent = `↳ passt zu ${p.name} (zuletzt ${Math.round(p.l.km).toLocaleString("de-DE")} km am ${datumJ(p.l.datum)})`; return; }
  const l = kmVon(f.fz_km.value);
  h.textContent = l ? (km < l.km ? `⚠ Weniger als der letzte Stand der ${f.fz_km.value} (${Math.round(l.km).toLocaleString("de-DE")} km) – Fahrzeug richtig?` : `zuletzt ${Math.round(l.km).toLocaleString("de-DE")} km am ${datumJ(l.datum)}`)
                : "Erster Stand für dieses Fahrzeug – bitte das Fahrzeug selbst wählen. Ab dann erkennt das Dashboard es am Kilometerstand.";
}
window.belegNeu = (vorgabe = {}) => {
  bgBild = null; bgVorgabe = vorgabe;
  const f = $("#bgForm");
  f.reset();
  bgUrlaubAuto = vorgabe.urlaub === undefined && !vorgabe.motorrad;   // oberer Knopf: Urlaub am Datum erkennen
  const aktiv = bgUrlaubAuto ? urlaubFuerDatum(heute()) : (U().filter(u => phase(u) === "im")[0] || (vorgabe.urlaub && U().find(u => u.id === vorgabe.urlaub)));
  f.urlaub.innerHTML = `<option value="">– kein Urlaub (allgemeiner Beleg) –</option>` + U().filter(u => !imArchiv(u)).map(u => `<option value="${u.id}" ${aktiv && aktiv.id === u.id ? "selected" : ""}>${flagge(u.cc)} ${esc(u.ziel)}</option>`).join("");
  if (vorgabe.urlaub === null) f.urlaub.value = "";
  f.art.value = vorgabe.art || "sonst"; f.datum.value = heute(); f.voll.checked = true;
  f.motorrad.innerHTML = (CFG.motorraeder || []).map(b => `<option>${esc(b.name)}</option>`).join("");
  const u = U().find(x => x.id === f.urlaub.value);
  f.motorrad.value = vorgabe.motorrad || (u && u.motorrad) || (CFG.motorraeder || [])[0]?.name || "";
  f.fz_km.innerHTML = f.motorrad.innerHTML; f.fz_km.value = vorgabe.motorrad || (CFG.motorraeder || [])[0]?.name || "";
  bgFzAuto = !vorgabe.motorrad; $("#bgKmHint").textContent = "";
  $("#bgVorschau").innerHTML = ""; $("#bgOcr").textContent = ""; $("#bgAuto").textContent = "";
  if (bgUrlaubAuto) bgUrlaubNachDatum();
  bgUmschalten(); $("#bgDlg").showModal();
};
function bgUmschalten(){
  const f = $("#bgForm"), art = f.art.value, km = art === "kilometer", u = km ? null : U().find(x => x.id === f.urlaub.value);
  $("#bgTank").hidden = art !== "tanken";
  $("#bgKmBox").hidden = !km; $("#bgKmFz").hidden = !km; if (!km) $("#bgKmHint").textContent = ""; $("#bgBetragBox").hidden = km; $("#bgUrlaubBox").hidden = km; $("#bgTextBox").hidden = km;
  $("#bgSammel").hidden = !(art === "tanken" && f.sammel.checked);
  $("#bgLand").hidden = art !== "maut";
  $("#bgTeilen").hidden = km || !u || !(u.mitreisende || []).length;
  if (u) {
    const pers = leute(u);
    f.zahler.innerHTML = pers.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join("");
    $("#bgFuer").innerHTML = pers.map(p => `<label class="u-chk"><input type="checkbox" value="${p.id}" ${art === "tanken" && !f.sammel.checked && p.id !== "ich" ? "" : "checked"}> ${esc(p.name)}</label>`).join(" ");
    f.land.innerHTML = ["DE", ...laenderVon(u)].map(cc => `<option value="${cc}">${flagge(cc)} ${esc(INFO.laender?.[cc]?.name || cc)}</option>`).join("");
  }
  $("#bgUrlaubHint").textContent = u ? (art === "tanken" ? "Kommt in den Tank-Verlauf des Motorrads und als Ausgabe in den Urlaub." : art === "unterkunft" || art === "faehre" ? "Kommt als „gebucht“ unter Route & Unterkünfte und damit in die Kosten." : "Kommt als Ausgabe in die Kosten des Urlaubs.")
    : (art === "tanken" ? "Kommt in den Tank-Verlauf des Motorrads (Verbrauch, km-Stand)." : "Allgemeiner Beleg: wird mit Foto auf dem Pi gespeichert – später fürs Finanzdashboard.");
}
async function bgFoto(ev){
  const file = ev.target.files[0]; if (!file) return;
  bgBild = await verkleinern(file);
  $("#bgVorschau").innerHTML = `<img src="${bgBild}" alt="Beleg" style="max-width:100%;max-height:220px;border-radius:10px;display:block;margin:6px 0">`;
  const out = $("#bgOcr"); out.textContent = "🔍 Texterkennung läuft … (beim ersten Mal etwas länger)";
  try {
    const Tess = await tesseract();
    const {data} = await Tess.recognize(bgBild, "deu+eng");
    const r = belegAuswerten(data.text || ""), f = $("#bgForm");
    if (r.art && !bgVorgabe.art) { f.art.value = r.art; bgUmschalten(); }
    if (f.art.value === "kilometer") {
      if (r.km) { f.kmstand.value = r.km; bgKmFahrzeug(); }
      out.textContent = r.km ? `Erkannt: ${r.km.toLocaleString("de-DE")} km – bitte kurz prüfen.` : "Keinen Kilometerstand erkannt – bitte von Hand eintragen.";
      return;
    }
    if (r.betrag) f.betrag.value = r.betrag.toFixed(2);
    if (r.liter) f.liter.value = String(r.liter).replace(".", ",");
    if (r.datum) { f.datum.value = r.datum; bgUrlaubNachDatum(); }
    if (r.art && !bgVorgabe.art) { f.art.value = r.art; bgUmschalten(); }
    out.textContent = r.betrag ? `Erkannt: ${eur(r.betrag)}${r.liter ? `, ${fmtL(r.liter)} l` : ""}${r.datum ? `, ${datumJ(r.datum)}` : ""} – bitte kurz prüfen.` : "Kein Betrag erkannt – bitte von Hand eintragen.";
  } catch(e){ out.textContent = "Texterkennung nicht möglich – bitte von Hand eintragen. (" + e.message + ")"; }
}
async function bgSpeichern(ev){
  ev.preventDefault();
  const f = $("#bgForm"), art = f.art.value, betrag = zahl(f.betrag.value) || 0, uId = art === "kilometer" ? "" : f.urlaub.value, u = U().find(x => x.id === uId);
  if (art === "kilometer") {
    const km = Math.round(zahl(f.kmstand.value) || 0), fz = f.fz_km.value;
    if (!km) return toast("Bitte den Kilometerstand eintragen");
    if (!fz) return toast("Bitte das Fahrzeug wählen");
    const l = kmVon(fz);
    if (l && km < l.km && !confirm(`${km.toLocaleString("de-DE")} km ist weniger als der letzte Stand der ${fz} (${Math.round(l.km).toLocaleString("de-DE")} km).\nTrotzdem speichern?`)) return;
    let beleg = "";
    if (bgBild && !DEMO) { try { beleg = (await api("/api/beleg", {bild: bgBild})).id; } catch(e){ return toast("Foto nicht gespeichert: " + e.message); } }
    save(s => (s.kmstaende ||= []).push({id: uid(), motorrad: fz, km, datum: f.datum.value, beleg}));
    $("#bgDlg").close();
    return toast(`🔢 ${fz}: ${km.toLocaleString("de-DE")} km gespeichert`);
  }
  if (!betrag && art !== "tanken") return toast("Bitte einen Betrag eintragen");
  let beleg = "";
  if (bgBild && !DEMO) { try { beleg = (await api("/api/beleg", {bild: bgBild})).id; } catch(e){ return toast("Foto nicht gespeichert: " + e.message); } }
  const text = f.text.value.trim() || BELEG_ART[art].replace(/^\S+ /, "");
  const fuer = u ? [...$("#bgFuer").querySelectorAll("input:checked")].map(i => i.value) : ["ich"];
  const zahler = u && (u.mitreisende || []).length ? f.zahler.value : "ich";
  const id = uid();
  save(s => {
    const x = (s.urlaube || []).find(q => q.id === uId);
    if (art === "tanken") {
      const meine = f.sammel.checked ? zahl(f.meine_liter.value) : zahl(f.liter.value);
      (s.tankungen ||= []).push({id, motorrad: f.motorrad.value, datum: f.datum.value, liter: meine || 0, km: zahl(f.km.value) || 0, voll: f.voll.checked,
        betrag, beleg, urlaub: uId || null, sammel: f.sammel.checked});
      if (x && betrag) (x.kosten ||= []).push({id: "t-" + id, text: `⛽ ${f.sammel.checked ? "Sammeltankung" : "Tanken"}${text !== "Tanken" ? " – " + text : ""}`, betrag, status: "bezahlt", zahler, fuer: f.sammel.checked ? fuer : (fuer.length ? fuer : ["ich"]), beleg, art, datum: f.datum.value});
    } else if (x && (art === "unterkunft" || art === "faehre")) {
      (x.buchungen ||= []).push({id, art: art === "faehre" ? "faehre" : (/camp|zelt/i.test(text) ? "zelt" : "hotel"), name: text, von: f.datum.value, zeit: art === "faehre" ? f.datum.value + "T12:00" : "",
        preis: betrag, gebucht: true, zahler, fuer, beleg});
    } else if (x) {
      (x.kosten ||= []).push({id, text: `${BELEG_ART[art].split(" ")[0]} ${text}`, betrag, status: "bezahlt", zahler, fuer: fuer.length ? fuer : ["ich"], beleg, art, datum: f.datum.value, land: art === "maut" ? f.land.value : undefined});
    } else {
      (s.belege_ohne ||= []).push({id, art, text, betrag, datum: f.datum.value, beleg});
    }
  });
  $("#bgDlg").close();
  toast(art === "tanken" ? "Tankung gespeichert" : u ? "Ausgabe gespeichert" : "Beleg gespeichert");
}
window.belegZeigen = bid => window.open(DEMO ? "#" : `/api/beleg?id=${encodeURIComponent(bid)}`, "_blank", "noopener");

document.body.insertAdjacentHTML("beforeend", `
<dialog id="bgDlg"><form method="dialog" id="bgForm"><div class="dlg"><h3>📷 Beleg / Ausgabe</h3>
  <label class="u-upload" style="margin:0">📷 Beleg fotografieren oder Bild wählen<input type="file" name="foto" accept="image/*" capture="environment" hidden></label>
  <div id="bgVorschau"></div><div class="hint" id="bgOcr"></div>
  <div class="two"><div><label>Art</label><select name="art">${Object.entries(BELEG_ART).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></div>
    <div id="bgBetragBox"><label>Betrag (€)</label><input name="betrag" inputmode="decimal" placeholder="0,00"></div>
    <div id="bgKmBox" hidden><label>Kilometerstand (km)</label><input name="kmstand" inputmode="numeric" placeholder="z. B. 12345"></div></div>
  <div class="two"><div><label>Datum</label><input type="date" name="datum"></div><div id="bgTextBox"><label>Wofür / wo (optional)</label><input name="text" placeholder="z. B. Camping Bordeaux"></div>
    <div id="bgKmFz" class="km-only"><label>Fahrzeug</label><select name="fz_km"></select></div></div>
  <div class="hint" id="bgKmHint" style="color:#1d4ed8"></div>
  <div id="bgUrlaubBox"><label>Wofür – Urlaub</label><select name="urlaub"></select><div class="hint" id="bgAuto" style="color:#1d4ed8"></div><div class="hint" id="bgUrlaubHint"></div></div>
  <div id="bgTank"><fieldset><legend>⛽ Tanken</legend>
    <div class="three"><div><label>Motorrad</label><select name="motorrad"></select></div><div><label>Liter</label><input name="liter" inputmode="decimal"></div><div><label>Kilometerstand</label><input name="km" inputmode="numeric"></div></div>
    <label class="u-chk"><input type="checkbox" name="voll"> vollgetankt (nötig für den Verbrauch)</label>
    <label class="u-chk"><input type="checkbox" name="sammel"> Sammeltankung – mehrere an einer Zapfsäule, einer zahlt</label>
    <div id="bgSammel" hidden><label>Meine Liter (Zapfsäule kurz abfotografieren und abtippen)</label><input name="meine_liter" inputmode="decimal">
      <div class="hint">Deine Liter zählen für deinen Verbrauch, der Betrag oben ist der Gesamtbeleg und wird unten aufgeteilt.</div></div></fieldset></div>
  <div id="bgLand" hidden><label>Land (für die Maut-Summe je Land)</label><select name="land"></select></div>
  <div id="bgTeilen"><div class="two"><div><label>Bezahlt von</label><select name="zahler"></select></div><div><label>Für</label><div id="bgFuer"></div></div></div></div>
</div><div class="foot"><button type="button" class="btn ghost" onclick="this.closest('dialog').close()">Abbrechen</button><button class="btn">Speichern</button></div></form></dialog>`);
$("#bgForm").foto.addEventListener("change", bgFoto);
["art", "urlaub", "sammel"].forEach(n => $("#bgForm")[n].addEventListener("change", bgUmschalten));
$("#bgForm").kmstand.addEventListener("input", bgKmFahrzeug);
$("#bgForm").fz_km.addEventListener("change", () => { bgFzAuto = false; bgKmFahrzeug(); });
$("#bgForm").datum.addEventListener("change", bgUrlaubNachDatum);
$("#bgForm").urlaub.addEventListener("change", () => { bgUrlaubAuto = false; $("#bgAuto").textContent = ""; });
document.getElementById("btnBeleg")?.addEventListener("click", () => belegNeu());
$("#bgForm").addEventListener("submit", bgSpeichern);


/* ---------------- Einhängen ---------------- */
const _renderTodos = renderTodos;
renderTodos = function(){ _renderTodos(); renderUrlaub(); };
window.renderUrlaub = renderUrlaub;
// Start: warten, bis der Zustand vom Pi da ist, dann Routen/Länder und Wetter laden
const anlauf = () => { if (!STATE.rev) return setTimeout(anlauf, 700); infoLaden(); const u = U().find(x => x.id === sel) || U().slice().sort((a, b) => a.von.localeCompare(b.von)).find(x => !imArchiv(x)); if (u) wetterLaden(u); };
setTimeout(anlauf, 300);
setInterval(infoLaden, 10 * 60e3);

/* ---------------- Vorschau-Daten ---------------- */
if (typeof demoApi === "function") {
  const _demo = demoApi;
  demoApi = (path, body) => {
    if (path.startsWith("/api/urlaub/info")) return Promise.resolve({routen: {demo1: {name: "Route-Portugal-2027.gpx", km: 2820, laender_fertig: true, laender: [{cc: "DE", km: 640}, {cc: "FR", km: 1180}, {cc: "ES", km: 820}, {cc: "PT", km: 180}],
      start: [53.39, 10.16], ziel: [37.1, -8.67], punkte: [[53.39, 10.16], [50.9, 6.9], [48.8, 2.3], [45.7, -0.6], [43.3, -1.9], [41.6, -4.7], [39.5, -6.4], [37.1, -8.67]]}},
      sprit_de: 1.79, laender_stand: "Dez. 2026", laender_quelle: "https://www.adac.de/der-adac/rechtsberatung/motorrad/ausland/",
      laender: {FR: {name: "Frankreich", flagge: "🇫🇷", hinweise: ["CE-geprüfter Helm mit reflektierenden Aufklebern (Fahrer und Beifahrer)", "CE-zertifizierte Motorradhandschuhe – Pflicht für Fahrer und Beifahrer", "Warnweste mitführen – für alle Mitfahrenden"], teile: ["Reflex-Aufkleber für den Helm", "Warnweste"]},
        ES: {name: "Spanien", flagge: "🇪🇸", hinweise: ["Warnweste mitführen"], teile: ["Warnweste"]}, PT: {name: "Portugal", flagge: "🇵🇹", hinweise: ["Warnweste: Pflicht nur für in Portugal zugelassene Motorräder – mitnehmen schadet nicht"], teile: []}}});
    if (path.startsWith("/api/urlaub/klima")) return Promise.resolve({ok: true, tmax: 27, tmin: 17, regentage: 2, klasse: "warm"});
    if (path.startsWith("/api/urlaub/geocode")) return Promise.resolve({treffer: [{name: "Lagos", land: "Portugal", cc: "PT", region: "Faro", lat: 37.1, lon: -8.67}]});
    if (path.startsWith("/api/urlaub/vorhersage")) return Promise.resolve({tage: []});
    return _demo(path, body);
  };
  try {
    if (typeof DEMO_STATE === "object" && !DEMO_STATE.urlaube) {
      const y = new Date().getFullYear() + 1;
      const demo = {id: "demo1", ziel: "Lagos (Portugal)", ort_kurz: "Lagos", cc: "PT", lat: 37.1, lon: -8.67, von: `${y}-09-11`, bis: `${y}-09-26`, motorrad: "Z650", unterkunft: ["zelt", "hotel", "freunde"], klima: "warm",
        mitreisende: [{id: "max", name: "Max", email: "max@example.org"}], kosten: [{id: "k1", text: "Maut Frankreich/Spanien", betrag: 140, status: "geschaetzt", zahler: "max", fuer: ["ich", "max"]}],
        buchungen: [{id: "b1", art: "hotel", name: "Hotel Bordeaux Centre", von: `${y}-09-12`, bis: `${y}-09-13`, preis: 89, gebucht: true, zahler: "ich", nr: "BK-48213"},
          {id: "b2", art: "zelt", name: "Camping San Sebastián", von: `${y}-09-13`, bis: `${y}-09-14`, preis: 32, gebucht: false, zahler: "max"},
          {id: "b3", art: "faehre", name: "Fähre (Test)", zeit: `${y}-09-14T18:00`, hafen_von: "Santander", hafen_nach: "Gijón", km_bis: 1950, gebucht: false, preis: 0}],
        etappen: [], links: [{id: "l1", text: "Infos Algarve", url: "https://www.visitportugal.com"}], notizen: "", erstellt: ""};
      DEMO_STATE.urlaub_einst = standardEinst();
      DEMO_STATE.urlaub_einst.verbrauch = {Z650: 5};
      DEMO_STATE.urlaube = [demo, {id: "demo2", ziel: "Harz", ort_kurz: "Wernigerode", cc: "DE", lat: 51.83, lon: 10.78, von: `${y}-04-30`, bis: `${y}-05-03`, motorrad: "CF Moto", unterkunft: ["hotel"], klima: "mild", mitreisende: [], kosten: [], buchungen: [], etappen: [], links: [], notizen: ""}];
      const stAlt = STATE.urlaub_einst; STATE.urlaub_einst = DEMO_STATE.urlaub_einst;
      DEMO_STATE.urlaube.forEach(u => { u.check = checklisteBauen(u); u.pack = packlisteBauen(u); });
      demo.check[0].done = true; demo.check[1].done = true; demo.check[2].wer = "max";
      demo.pack.find(p => p.set).leer = ["Zahnpasta"]; demo.pack.slice(0, 6).forEach(p => p.done = true);
      demo.stauraum_mit = ["Seitenkoffer links", "Seitenkoffer rechts", "Tankrucksack", "Gepäckrolle"];
      demo.pack.find(p => p.text.startsWith("Unterhosen")).gemessen = true;
      if (STATE.rev && STATE.rev === DEMO_STATE.rev) { STATE.urlaube = DEMO_STATE.urlaube; STATE.urlaub_einst = DEMO_STATE.urlaub_einst; }
    }
  } catch(_){}
}
renderUrlaub();
})();
