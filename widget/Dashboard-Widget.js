// Dashboard-Widget für Scriptable (mittlere Größe)
// Zeigt TÜV-Warnungen, die nächsten Termine und die vorrangigen To-dos aus deinem Dashboard.
// Tippen öffnet das Dashboard. Braucht eine aktive Tailscale-Verbindung auf dem iPhone.

const URL_DASHBOARD = "https://homeserver.tail098c65.ts.net:9443";

const BLAU = new Color("#1a3a9c"), BLAU2 = new Color("#122c80");
const HELL = new Color("#dbe7ff"), WEISS = Color.white();
const ORANGE = new Color("#fb923c"), ROT = new Color("#dc2626");
const TAGE = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

async function laden() {
  const fm = FileManager.local();
  const cache = fm.joinPath(fm.documentsDirectory(), "dashboard-widget.json");
  try {
    const r = new Request(URL_DASHBOARD + "/api/widget");
    r.timeoutInterval = 10;
    const d = await r.loadJSON();
    fm.writeString(cache, JSON.stringify(d));
    return d;
  } catch (e) {
    // Ohne Verbindung (z. B. Tailscale aus): letzten Stand zeigen
    if (fm.fileExists(cache)) return Object.assign(JSON.parse(fm.readString(cache)), { offline: true });
    return { fehler: true };
  }
}

function wann(t) {
  const d = new Date(t.start), heute = new Date();
  const morgen = new Date(); morgen.setDate(heute.getDate() + 1);
  const gleich = (a, b) => a.toDateString() === b.toDateString();
  const tag = gleich(d, heute) ? "Heute" : gleich(d, morgen) ? "Morgen" : `${TAGE[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}.`;
  if (t.ganztags) return tag;
  return `${tag} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function zeile(stack, text, groesse, farbe, fett) {
  const t = stack.addText(text);
  t.font = fett ? Font.semiboldSystemFont(groesse) : Font.systemFont(groesse);
  t.textColor = farbe;
  t.lineLimit = 1;
  return t;
}

function kopf(stack, text) {
  const t = zeile(stack, text.toUpperCase(), 10, HELL, true);
  t.textOpacity = 0.8;
  stack.addSpacer(3);
}

async function bauen() {
  const d = await laden();
  const w = new ListWidget();
  const g = new LinearGradient();
  g.colors = [BLAU, BLAU2]; g.locations = [0, 1];
  w.backgroundGradient = g;
  w.setPadding(12, 14, 12, 14);
  w.url = URL_DASHBOARD;
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

  if (d.fehler) {
    zeile(w, "Dashboard nicht erreichbar", 14, WEISS, true);
    w.addSpacer(4);
    zeile(w, "Ist Tailscale auf dem iPhone an?", 12, HELL);
    return w;
  }

  // TÜV-Warnungen ganz oben
  for (const t of (d.tuev || []).slice(0, 2)) {
    const s = w.addStack();
    s.backgroundColor = t.stufe === "abgelaufen" ? ROT : ORANGE;
    s.cornerRadius = 8;
    s.setPadding(3, 8, 3, 8);
    zeile(s, t.stufe === "abgelaufen" ? `⚠️ TÜV ${t.name} abgelaufen (${t.monat})` : `TÜV ${t.name} fällig (${t.monat})`, 11, WEISS, true);
    w.addSpacer(4);
  }

  const spalten = w.addStack();
  spalten.layoutHorizontally();
  spalten.topAlignContent();

  // Links: Termine
  const links = spalten.addStack();
  links.layoutVertically();
  links.size = new Size(150, 0);
  // nur Termine bis Sonntag (sonntags bis zum nächsten Sonntag) – so viele, wie ins Widget passen
  kopf(links, "📅 Als Nächstes");
  const alle = d.termine || [];
  const platz = (d.tuev || []).length ? 2 : 3;
  const anzahl = alle.length > platz ? platz - 1 : platz;  // eine Zeile für „+ weitere“ freihalten
  if (!alle.length) zeile(links, "Keine Termine", 12, HELL);
  for (const t of alle.slice(0, anzahl)) {
    zeile(links, t.titel, 12, WEISS, true);
    zeile(links, wann(t), 10, HELL);
    links.addSpacer(2);
  }
  if (alle.length > anzahl) zeile(links, `+ ${alle.length - anzahl} weitere`, 11, HELL, true);

  spalten.addSpacer(12);

  // Rechts: vorrangige To-dos
  const rechts = spalten.addStack();
  rechts.layoutVertically();
  rechts.size = new Size(150, 0);
  kopf(rechts, `🔴 Vorrangig (${d.todos_vorrangig || 0})`);
  const todos = (d.todos || []).slice(0, (d.tuev || []).length ? 3 : 5);
  if (!todos.length) zeile(rechts, "Alles erledigt 👍", 12, HELL);
  for (const t of todos) zeile(rechts, "• " + t, 12, WEISS);

  w.addSpacer();
  const fuss = zeile(w, d.offline ? `Offline · Stand ${d.stand}` : `Stand ${d.stand}`, 9, HELL);
  fuss.textOpacity = 0.6;
  fuss.rightAlignText();
  return w;
}

const widget = await bauen();
if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
