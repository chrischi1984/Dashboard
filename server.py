#!/usr/bin/env python3
"""Dashboard-Server fuer den Raspberry Pi "homeserver".

Liefert index.html aus und holt Wetter, DWD-Warnungen, iCloud-Kalender,
Spritpreise, Aktienkurse und Radiosender. Speichert To-dos und Teileliste
in DATA_DIR/state.json, Einstellungen in DATA_DIR/config.json.
Nur Python-Standardbibliothek.
"""
import base64
import hashlib
import datetime as dt
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    from zoneinfo import ZoneInfo
    TZ = ZoneInfo("Europe/Berlin")
except Exception:  # pragma: no cover
    ZoneInfo = None
    TZ = None

APP_DIR = os.environ.get("APP_DIR", os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.environ.get("DATA_DIR", "/data")
PORT = int(os.environ.get("PORT", "8090"))
HOST = os.environ.get("HOST", "0.0.0.0")
VORRAT_URL = os.environ.get("VORRAT_URL", "http://127.0.0.1:8080")
BLUTDRUCK_URL = os.environ.get("BLUTDRUCK_URL", "http://127.0.0.1:8000")
VERSION = "V2.63"
UA = "Dashboard-Homeserver/1.0 (privat)"

STATE_FILE = os.path.join(DATA_DIR, "state.json")
CONFIG_FILE = os.path.join(DATA_DIR, "config.json")
BACKUP_DIR = os.path.join(DATA_DIR, "sicherungen")

DEFAULT_CONFIG = {
    "ort": "Laßrönne",
    "lat": 53.392,
    "lon": 10.158,
    "apple_id": "",
    "apple_pw": "",          # app-spezifisches Passwort, wird nie ausgeliefert
    "kalender_aus": [],      # Namen von Kalendern, die ausgeblendet werden
    "tankerkoenig_key": "",
    "sprit_sorte": "e5",
    "sprit_radius": 10,
    "sprit_radius_ausland": 50,  # Umkreis im Ausland (Frankreich, Spanien, Österreich)
    "sprit_favoriten": [],   # IDs der Lieblings-Tankstellen
    "aktien": [
        {"symbol": "BEI.DE", "name": "Beiersdorf"},
        {"symbol": "HAG.DE", "name": "Hensoldt"},
    ],
    "motorraeder": [{"name": "CF Moto", "tuev": ""}, {"name": "Z650", "tuev": ""}],
    "moto_min_temp": 10,
    "moto_max_boe": 50,
    "moto_max_regen_prob": 40,
    "radio": {"name": "ffn 80902000", "url": "https://stream.ffn.de/ffn-80902000/mp3-192"},
    "radio_suche": "ffn 80902000",
    "radio_zuletzt": [],
    "spotify_client_id": "473a5ad70bcf4de5a46f29aa39eab351",  # öffentliche App-ID (kein Geheimnis)
    "finanz_url": "",           # Adresse des Finanzdashboards (Link in der Aktien-Kachel)
    "termin_kalender": "",      # Kalender für neue Termine aus dem Dashboard
    "ics_links": "",            # Alamos-/iCal-Links, einer pro Zeile (privat, wird nie ausgeliefert)
    "ics_ziel": "",             # iCloud-Kalender, in den die Alamos-Termine kommen
    "ics_intervall_tage": 7,
}
SECRET_KEYS = {"apple_pw", "tankerkoenig_key", "ics_links"}
SYNC_FILE = os.path.join(DATA_DIR, "alamos-sync.json")

lock = threading.Lock()
cache = {}


# ---------------------------------------------------------------- Hilfen
def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def save_json(path, data, private=False):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    if private:
        os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def get_config():
    cfg = dict(DEFAULT_CONFIG)
    cfg.update(load_json(CONFIG_FILE, {}))
    return cfg


def public_config(cfg):
    out = {k: v for k, v in cfg.items() if k not in SECRET_KEYS}
    out["hat_apple_pw"] = bool(cfg.get("apple_pw"))
    out["hat_tankerkoenig_key"] = bool(cfg.get("tankerkoenig_key"))
    links = [l.strip() for l in (cfg.get("ics_links") or "").splitlines() if l.strip()]
    out["ics_anzahl"] = len(links)
    # nur gekürzt anzeigen, damit der private Teil nicht auf dem Bildschirm steht
    out["ics_kurz"] = ["…/" + (m.group(1) + "…" if (m := re.search(r"(private-\w{4})", l)) else l[-12:]) + "/cal.ics" for l in links]
    st = load_json(SYNC_FILE, {})
    out["ics_status"] = {k: st.get(k) for k in ("letzter", "neu", "geaendert", "geloescht", "fehler", "gesamt")}
    out["version"] = VERSION
    return out


def http_get_json(url, headers=None, timeout=15):
    req = urllib.request.Request(url, headers={"User-Agent": UA, **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def cached(key, seconds, fn, force=False):
    now = time.time()
    hit = cache.get(key)
    if hit and not force and now - hit[0] < seconds:
        return hit[1]
    try:
        val = fn()
        cache[key] = (now, val)
        return val
    except Exception as e:
        if hit:  # alten Stand liefern, wenn das Netz hakt
            old = dict(hit[1]) if isinstance(hit[1], dict) else {"daten": hit[1]}
            old["veraltet"] = True
            old["fehler"] = str(e)
            return old
        raise


# ---------------------------------------------------------------- Wetter
def standort(cfg, qs):
    """Unterwegs schickt das iPhone seinen Standort mit (?lat=&lon=). Gibt (cfg-Kopie, Cache-Zusatz) zurück."""
    try:
        lat, lon = float(qs.get("lat", [""])[0]), float(qs.get("lon", [""])[0])
    except ValueError:
        return cfg, ""
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return cfg, ""
    c = dict(cfg)
    c.update(lat=round(lat, 3), lon=round(lon, 3), unterwegs=True)
    return c, f"-{lat:.2f},{lon:.2f}"


def ort_name(lat, lon):
    d = http_get_json("https://nominatim.openstreetmap.org/reverse?" + urllib.parse.urlencode(
        {"lat": lat, "lon": lon, "format": "json", "zoom": 10, "accept-language": "de"}))
    a = d.get("address") or {}
    name = a.get("city") or a.get("town") or a.get("village") or a.get("municipality") or a.get("county") or ""
    return {"ort": name, "land": (a.get("country_code") or "").upper()}


def fetch_weather(cfg):
    q = {
        "latitude": cfg["lat"], "longitude": cfg["lon"], "timezone": "auto" if cfg.get("unterwegs") else "Europe/Berlin",
        "forecast_days": 4, "past_days": 1, "wind_speed_unit": "kmh",
        "current": "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,"
                   "wind_speed_10m,wind_gusts_10m,wind_direction_10m,precipitation,is_day,"
                   "pressure_msl,cloud_cover",
        "hourly": "temperature_2m,apparent_temperature,precipitation_probability,precipitation,"
                  "weather_code,wind_speed_10m,wind_gusts_10m,is_day,relative_humidity_2m,dew_point_2m",
        "daily": "weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,"
                 "precipitation_sum,precipitation_probability_max,wind_gusts_10m_max,uv_index_max",
    }
    return http_get_json("https://api.open-meteo.com/v1/forecast?" + urllib.parse.urlencode(q))


def fetch_warnings(cfg):
    d = http_get_json(f"https://api.brightsky.dev/alerts?lat={cfg['lat']}&lon={cfg['lon']}")
    out = []
    for a in d.get("alerts", []):
        out.append({
            "titel": a.get("headline_de") or a.get("event_de"),
            "text": a.get("description_de"),
            "stufe": a.get("severity"),  # minor, moderate, severe, extreme
            "von": a.get("onset"), "bis": a.get("expires"),
        })
    return {"warnungen": out}


# ---------------------------------------------------------------- Kalender (iCloud CalDAV)
NS = {"d": "DAV:", "c": "urn:ietf:params:xml:ns:caldav", "a": "http://apple.com/ns/ical/", "k": "urn:ietf:params:xml:ns:carddav"}


def dav(method, url, auth, body, depth="0"):
    req = urllib.request.Request(url, data=body.encode("utf-8"), method=method, headers={
        "Authorization": auth, "Depth": depth, "User-Agent": UA,
        "Content-Type": "application/xml; charset=utf-8"})
    with urllib.request.urlopen(req, timeout=25) as r:
        return ET.fromstring(r.read())


def ical_unfold(text):
    return re.sub(r"\r?\n[ \t]", "", text).splitlines()


def ical_unescape(s):
    return s.replace("\\n", " ").replace("\\N", " ").replace("\\,", ",").replace("\\;", ";").replace("\\\\", "\\")


def ical_time(value, params):
    """Gibt (datetime lokal, ganztaegig) zurueck."""
    if "VALUE=DATE" in params or re.fullmatch(r"\d{8}", value):
        return dt.datetime.strptime(value[:8], "%Y%m%d"), True
    if value.endswith("Z"):
        t = dt.datetime.strptime(value, "%Y%m%dT%H%M%SZ").replace(tzinfo=dt.timezone.utc)
        return (t.astimezone(TZ).replace(tzinfo=None) if TZ else t.replace(tzinfo=None)), False
    t = dt.datetime.strptime(value[:15], "%Y%m%dT%H%M%S")
    m = re.search(r"TZID=([^;:]+)", params)
    if m and ZoneInfo and TZ:
        try:
            t = t.replace(tzinfo=ZoneInfo(m.group(1).strip('"'))).astimezone(TZ).replace(tzinfo=None)
        except Exception:
            pass
    return t, False


def parse_events(ics, kalender, farbe, href=""):
    events, cur = [], None
    for line in ical_unfold(ics):
        if line == "BEGIN:VEVENT":
            cur = {}
        elif line == "END:VEVENT" and cur is not None:
            if "start" in cur:
                events.append(cur)
            cur = None
        elif cur is not None and ":" in line:
            head, value = line.split(":", 1)
            name, _, params = head.partition(";")
            if name == "SUMMARY":
                cur["titel"] = ical_unescape(value)
            elif name == "LOCATION":
                cur["ort"] = ical_unescape(value)
            elif name in ("DTSTART", "DTEND"):
                t, allday = ical_time(value, params)
                cur["start" if name == "DTSTART" else "ende"] = t
                if name == "DTSTART":
                    cur["ganztags"] = allday
            elif name == "STATUS" and value.upper() == "CANCELLED":
                cur["abgesagt"] = True
            elif name in ("RRULE", "RECURRENCE-ID"):
                cur["serie"] = True
    out = []
    for e in events:
        if e.get("abgesagt"):
            continue
        ende = e.get("ende") or e["start"]
        out.append({
            "titel": e.get("titel", "(ohne Titel)"), "ort": e.get("ort", ""),
            "start": e["start"].isoformat(timespec="minutes"),
            "ende": ende.isoformat(timespec="minutes"),
            "ganztags": e.get("ganztags", False), "kalender": kalender, "farbe": farbe,
            "href": href, "serie": bool(e.get("serie") or "RRULE:" in ics),
            "alamos": "/alamos-" in href,
        })
    return out


def caldav_auth(cfg):
    return "Basic " + base64.b64encode(f"{cfg['apple_id']}:{cfg['apple_pw']}".encode()).decode()


def caldav_calendars(cfg):
    """Liefert (auth, [(url, name, farbe), ...]) der iCloud-Kalender mit Terminen."""
    auth = caldav_auth(cfg)
    base = "https://caldav.icloud.com/"
    x = dav("PROPFIND", base, auth,
            '<d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>')
    principal = x.find(".//d:current-user-principal/d:href", NS).text
    x = dav("PROPFIND", urllib.parse.urljoin(base, principal), auth,
            '<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">'
            '<d:prop><c:calendar-home-set/></d:prop></d:propfind>')
    home = urllib.parse.urljoin(base, x.find(".//c:calendar-home-set/d:href", NS).text)
    x = dav("PROPFIND", home, auth,
            '<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" '
            'xmlns:a="http://apple.com/ns/ical/"><d:prop><d:resourcetype/><d:displayname/>'
            '<a:calendar-color/><c:supported-calendar-component-set/></d:prop></d:propfind>', "1")
    kalender = []
    for resp in x.findall("d:response", NS):
        prop = resp.find(".//d:prop", NS)
        if prop is None or prop.find("d:resourcetype/c:calendar", NS) is None:
            continue
        comps = [c.get("name") for c in prop.findall("c:supported-calendar-component-set/c:comp", NS)]
        if comps and "VEVENT" not in comps:
            continue
        name = (prop.findtext("d:displayname", "", NS) or "Kalender").strip()
        farbe = (prop.findtext("a:calendar-color", "", NS) or "#3b82f6")[:7]
        kalender.append((urllib.parse.urljoin(home, resp.findtext("d:href", "", NS)), name, farbe))
    return auth, kalender


def fetch_calendar(cfg, von=None, bis=None):
    if not cfg.get("apple_id") or not cfg.get("apple_pw"):
        return {"eingerichtet": False, "termine": []}
    auth, kalender = caldav_calendars(cfg)
    now = dt.datetime.now(dt.timezone.utc)
    start = (von or (now - dt.timedelta(days=1))).strftime("%Y%m%dT000000Z")
    end = (bis or (now + dt.timedelta(days=400))).strftime("%Y%m%dT000000Z")  # Standard: gut ein Jahr voraus
    query = ('<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">'
             f'<d:prop><c:calendar-data><c:expand start="{start}" end="{end}"/></c:calendar-data></d:prop>'
             '<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">'
             f'<c:time-range start="{start}" end="{end}"/></c:comp-filter></c:comp-filter></c:filter>'
             '</c:calendar-query>')
    termine, namen = [], []
    aus = set(cfg.get("kalender_aus") or [])
    for url, name, farbe in kalender:
        namen.append({"name": name, "farbe": farbe, "aus": name in aus})
        if name in aus:
            continue
        try:
            x = dav("REPORT", url, auth, query, "1")
        except urllib.error.HTTPError:
            continue
        for resp in x.findall("d:response", NS):
            cd = resp.find(".//c:calendar-data", NS)
            if cd is not None and cd.text:
                termine += parse_events(cd.text, name, farbe, urllib.parse.urljoin(url, resp.findtext("d:href", "", NS)))
    termine.sort(key=lambda e: (e["start"][:10], not e["ganztags"], e["start"]))
    # Doppelte (gleicher Titel/Start in mehreren Kalendern) entfernen
    seen, uniq = set(), []
    for t in termine:
        k = (t["titel"], t["start"])
        if k not in seen:
            seen.add(k)
            uniq.append(t)
    return {"eingerichtet": True, "termine": uniq, "kalender": namen}


def caldav_write(method, url, auth, body=None):
    req = urllib.request.Request(url, data=body.encode("utf-8") if body is not None else None, method=method,
                                 headers={"Authorization": auth, "User-Agent": UA,
                                          "Content-Type": "text/calendar; charset=utf-8"})
    with urllib.request.urlopen(req, timeout=25) as r:
        return r.status


def pick_calendar(kalender, wunsch, fallback_hint=""):
    for url, name, _ in kalender:
        if wunsch and name == wunsch:
            return url, name
    for url, name, _ in kalender:
        if fallback_hint and fallback_hint.lower() in name.lower():
            return url, name
    if not kalender:
        raise RuntimeError("Kein Kalender gefunden")
    for url, name, _ in kalender:  # ohne Wunsch: der Standardkalender („Kalender“/„Calendar“) statt einfach des ersten
        if name.strip().lower() in ("kalender", "calendar", "home", "zuhause"):
            return url, name
    return kalender[0][0], kalender[0][1]


def ical_escape(t):
    return (t or "").replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def _icloud_href(href):
    p = urllib.parse.urlparse(href or "")
    if p.scheme != "https" or not (p.hostname or "").endswith("icloud.com"):
        raise RuntimeError("Ungültiger Termin")
    return href


def _ical_fold(line):
    out, b = [], line.encode("utf-8")
    while len(b) > 74:
        cut = 74
        while cut > 0 and (b[cut] & 0xC0) == 0x80:  # nicht mitten in einem UTF-8-Zeichen trennen
            cut -= 1
        out.append(b[:cut].decode("utf-8"))
        b = b" " + b[cut:]
    out.append(b.decode("utf-8"))
    return "\r\n".join(out)


def _zeitzeilen(d):
    tag = dt.date.fromisoformat(d["datum"])
    if d.get("ganztags"):
        return [f"DTSTART;VALUE=DATE:{tag:%Y%m%d}", f"DTEND;VALUE=DATE:{tag + dt.timedelta(days=1):%Y%m%d}"]
    def utc(hhmm):
        t = dt.datetime.combine(tag, dt.time(*map(int, hhmm.split(":"))))
        t = t.replace(tzinfo=TZ) if TZ else t
        return t.astimezone(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    von = d.get("von") or "09:00"
    bis = d.get("bis") or (dt.datetime.strptime(von, "%H:%M") + dt.timedelta(hours=1)).strftime("%H:%M")
    if bis <= von:
        raise RuntimeError("Das Ende muss nach dem Beginn liegen")
    return [f"DTSTART:{utc(von)}", f"DTEND:{utc(bis)}"]


def update_event(cfg, d):
    """Ändert Titel, Datum, Zeit und Ort eines bestehenden Termins. Alles andere (Erinnerungen, Notizen …) bleibt."""
    href = _icloud_href(d.get("href"))
    titel = (d.get("titel") or "").strip()
    if not titel:
        raise RuntimeError("Bitte einen Titel eingeben")
    auth = caldav_auth(cfg)
    req = urllib.request.Request(href, headers={"Authorization": auth, "User-Agent": UA})
    with urllib.request.urlopen(req, timeout=25) as r:
        etag, ics = r.headers.get("ETag"), r.read().decode("utf-8")
    if "\nRRULE:" in "\n" + ics or "RECURRENCE-ID" in ics:
        raise RuntimeError("Serientermine bitte am iPhone ändern")
    neu, im_event, in_alarm = [], False, False
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    for line in ical_unfold(ics):
        name = line.split(":", 1)[0].split(";", 1)[0].upper()
        if line == "BEGIN:VEVENT":
            im_event = True
            neu.append(line)
            continue
        if line == "BEGIN:VALARM":
            in_alarm = True
        if line == "END:VALARM":
            in_alarm = False
        if im_event and not in_alarm:
            if name in ("DTSTART", "DTEND", "DURATION", "SUMMARY", "LOCATION", "DTSTAMP", "LAST-MODIFIED"):
                continue
            if name == "SEQUENCE":
                try:
                    line = f"SEQUENCE:{int(line.split(':', 1)[1]) + 1}"
                except ValueError:
                    continue
            if line == "END:VEVENT":
                neu += _zeitzeilen(d) + [f"SUMMARY:{ical_escape(titel)}", f"DTSTAMP:{stamp}", f"LAST-MODIFIED:{stamp}"]
                if (d.get("ort") or "").strip():
                    neu.append(f"LOCATION:{ical_escape(d['ort'].strip())}")
                im_event = False
        neu.append(line)
    body = "\r\n".join(_ical_fold(l) for l in neu) + "\r\n"
    req = urllib.request.Request(href, data=body.encode("utf-8"), method="PUT", headers={
        "Authorization": auth, "User-Agent": UA, "Content-Type": "text/calendar; charset=utf-8", **({"If-Match": etag} if etag else {})})
    with urllib.request.urlopen(req, timeout=25):
        pass
    cache.pop("kal", None)
    [cache.pop(k, None) for k in list(cache) if str(k).startswith("kalb-")]
    return {"ok": True}


def delete_event(cfg, d):
    href = _icloud_href(d.get("href"))
    if d.get("serie"):
        raise RuntimeError("Serientermine bitte am iPhone löschen")
    caldav_write("DELETE", href, caldav_auth(cfg))
    cache.pop("kal", None)
    [cache.pop(k, None) for k in list(cache) if str(k).startswith("kalb-")]
    return {"ok": True}


def create_event(cfg, d):
    """Legt einen Termin im iCloud-Kalender an (d: titel, datum, von, bis, ganztags, ort, kalender)."""
    if not cfg.get("apple_id") or not cfg.get("apple_pw"):
        raise RuntimeError("Kalender ist noch nicht verbunden")
    titel = (d.get("titel") or "").strip()
    if not titel:
        raise RuntimeError("Bitte einen Titel eingeben")
    tag = dt.date.fromisoformat(d["datum"])
    auth, kalender = caldav_calendars(cfg)
    url, name = pick_calendar(kalender, d.get("kalender") or cfg.get("termin_kalender"))
    uid = f"{int(time.time() * 1000)}-{os.urandom(4).hex()}@dashboard"
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    if d.get("ganztags"):
        zeit = f"DTSTART;VALUE=DATE:{tag:%Y%m%d}\r\nDTEND;VALUE=DATE:{tag + dt.timedelta(days=1):%Y%m%d}"
    else:
        def utc(hhmm):
            t = dt.datetime.combine(tag, dt.time(*map(int, hhmm.split(":"))))
            t = t.replace(tzinfo=TZ) if TZ else t
            return t.astimezone(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        von = d.get("von") or "09:00"
        bis = d.get("bis") or (dt.datetime.strptime(von, "%H:%M") + dt.timedelta(hours=1)).strftime("%H:%M")
        if bis <= von:
            raise RuntimeError("Das Ende muss nach dem Beginn liegen")
        zeit = f"DTSTART:{utc(von)}\r\nDTEND:{utc(bis)}"
    ort = f"LOCATION:{ical_escape(d.get('ort'))}\r\n" if (d.get("ort") or "").strip() else ""
    alarme = ""
    for trig in (d.get("erinnerungen") or [])[:2]:  # z. B. "-PT1H", "-P1D", "PT9H" (ganztägig: 9 Uhr am Tag)
        if trig and re.fullmatch(r"-?P(\d+D)?(T(\d+H)?(\d+M)?)?", trig) and trig not in ("P", "-P", "PT", "-PT"):
            alarme += ("BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Erinnerung\r\n"
                       f"TRIGGER:{trig}\r\nEND:VALARM\r\n")
    ics = ("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Dashboard//DE\r\nBEGIN:VEVENT\r\n"
           f"UID:{uid}\r\nDTSTAMP:{stamp}\r\n{zeit}\r\nSUMMARY:{ical_escape(titel)}\r\n{ort}{alarme}"
           "END:VEVENT\r\nEND:VCALENDAR\r\n")
    caldav_write("PUT", url.rstrip("/") + "/" + uid.replace("@", "-") + ".ics", auth, ics)
    cache.pop("kal", None)
    [cache.pop(k, None) for k in list(cache) if str(k).startswith("kalb-")]  # auch die Monatsansicht neu laden
    return {"ok": True, "kalender": name}


# ---------------------------------------------------------------- Alamos-/iCal-Abgleich
def split_ics(raw):
    """Zerlegt eine iCal-Datei in VTIMEZONE-Blöcke und VEVENT-Blöcke je UID (Rohtext bleibt erhalten)."""
    lines = raw.replace("\r\n", "\n").split("\n")
    tz, events, cur, kind = [], {}, None, None
    for ln in lines:
        if ln.startswith("BEGIN:VTIMEZONE") and cur is None:
            cur, kind = [ln], "tz"
        elif ln.startswith("BEGIN:VEVENT") and cur is None:
            cur, kind = [ln], "ev"
        elif cur is not None:
            cur.append(ln)
            if (kind == "tz" and ln.startswith("END:VTIMEZONE")) or (kind == "ev" and ln.startswith("END:VEVENT")):
                block = "\r\n".join(cur)
                if kind == "tz":
                    tz.append(block)
                else:
                    unfolded = re.sub(r"\r?\n[ \t]", "", block)
                    m = re.search(r"^UID[^:]*:(.+)$", unfolded, re.M)
                    uid = (m.group(1).strip() if m else None) or ("ohne-uid-" + hashlib.sha1(unfolded.encode()).hexdigest()[:16])
                    events.setdefault(uid, []).append(block)
                cur = None
    return tz, events


def sync_ics(cfg, force=False):
    links = [l.strip() for l in (cfg.get("ics_links") or "").splitlines() if l.strip()]
    st = load_json(SYNC_FILE, {"uids": {}})
    if not links:
        return st
    if not force and st.get("letzter"):
        alt = dt.datetime.fromisoformat(st["letzter"])
        if dt.datetime.now() - alt < dt.timedelta(days=max(1, int(cfg.get("ics_intervall_tage") or 7))):
            return st
    if not cfg.get("apple_id") or not cfg.get("apple_pw"):
        st["fehler"] = "Kalender ist noch nicht verbunden"
        return st
    try:
        auth, kalender = caldav_calendars(cfg)
        url, name = pick_calendar(kalender, cfg.get("ics_ziel"), "feuerwehr")
        alle = {}
        for link in links:
            link = re.sub(r"^webcals?://", "https://", link)
            req = urllib.request.Request(link, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=30) as r:
                raw = r.read().decode("utf-8", "replace")
            if "BEGIN:VCALENDAR" not in raw:
                raise RuntimeError("Ein Link liefert keinen Kalender")
            tz, events = split_ics(raw)
            for uid, blocks in events.items():
                alle[uid] = ("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Dashboard//Alamos-Abgleich//DE\r\n"
                             + "".join(t + "\r\n" for t in tz) + "".join(b + "\r\n" for b in blocks)
                             + "END:VCALENDAR\r\n")
        uids = st.get("uids") or {}
        neu = geaendert = geloescht = fehlgeschlagen = 0
        heute = dt.date.today().strftime("%Y%m%d")
        for uid, ics in alle.items():
            h = hashlib.sha1(ics.encode()).hexdigest()
            alt = uids.get(uid)
            if alt and alt.get("hash") == h and alt.get("kalender") == url:
                continue
            href = url.rstrip("/") + "/alamos-" + re.sub(r"[^A-Za-z0-9_-]", "_", uid)[:120] + ".ics"
            m = re.search(r"^DTSTART[^:]*:(\d{8})", re.sub(r"\r?\n[ \t]", "", ics), re.M)
            try:
                caldav_write("PUT", href, auth, ics)
            except urllib.error.HTTPError as e:
                if e.code == 401:
                    raise
                fehlgeschlagen += 1  # z. B. Termin gibt's schon (früher von Hand importiert)
                continue
            if alt and alt.get("href") and alt["href"] != href:
                try:
                    caldav_write("DELETE", alt["href"], auth)
                except urllib.error.HTTPError:
                    pass
            uids[uid] = {"href": href, "hash": h, "kalender": url, "start": m.group(1) if m else ""}
            neu += 0 if alt else 1
            geaendert += 1 if alt else 0
        # In Alamos gelöscht -> bei uns auch weg, aber nur künftige Termine (Vergangenes bleibt als Verlauf)
        for uid in [u for u in uids if u not in alle and (uids[u].get("start") or "99999999") >= heute]:
            try:
                caldav_write("DELETE", uids[uid]["href"], auth)
            except urllib.error.HTTPError as e:
                if e.code != 404:
                    continue
            del uids[uid]
            geloescht += 1
        st = {"uids": uids, "letzter": dt.datetime.now().isoformat(timespec="minutes"), "kalender": name,
              "neu": neu, "geaendert": geaendert, "geloescht": geloescht, "gesamt": len(uids),
              "fehler": f"{fehlgeschlagen} Termin(e) konnten nicht eingetragen werden" if fehlgeschlagen else None}
        cache.pop("kal", None)
    except Exception as e:
        st["fehler"] = ("Anmeldung bei Apple fehlgeschlagen" if isinstance(e, urllib.error.HTTPError) and e.code == 401
                        else str(e))
        st["fehler_zeit"] = dt.datetime.now().isoformat(timespec="minutes")
    save_json(SYNC_FILE, st)
    return st



# ---------------------------------------------------------------- Push-Mitteilungen (Web-Push, iPhone ab iOS 16.4)
# pywebpush wird beim Start des Containers einmalig nach /data/pylib installiert (siehe docker-compose.yml).
try:
    from pywebpush import webpush, WebPushException
    from py_vapid import Vapid
    from cryptography.hazmat.primitives import serialization
    PUSH_OK = True
except Exception:
    PUSH_OK = False

VAPID_FILE = os.path.join(DATA_DIR, "vapid_private.pem")
PUSH_FILE = os.path.join(DATA_DIR, "push-geraete.json")
PUSH_LOG = os.path.join(DATA_DIR, "push-gesendet.json")


def _vapid():
    if os.path.exists(VAPID_FILE):
        return Vapid.from_file(VAPID_FILE)
    v = Vapid()
    v.generate_keys()
    v.save_key(VAPID_FILE)
    os.chmod(VAPID_FILE, 0o600)
    return v


def push_public_key():
    raw = _vapid().public_key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def send_push(title, body, tag="dashboard"):
    """Schickt eine Mitteilung an alle eingerichteten Geräte, gibt die Zahl der erfolgreichen zurück."""
    if not PUSH_OK:
        return 0
    _vapid()
    payload = json.dumps({"title": title, "body": body, "tag": tag})
    with lock:
        subs = load_json(PUSH_FILE, [])
    ok, weg = 0, set()
    for sub in subs:
        try:
            webpush(sub, data=payload, vapid_private_key=VAPID_FILE,
                    vapid_claims={"sub": "mailto:dashboard@example.org"}, ttl=86400, headers={"urgency": "high"})
            ok += 1
        except WebPushException as e:
            if getattr(e.response, "status_code", None) in (403, 404, 410):
                weg.add(sub.get("endpoint"))
        except Exception:
            pass
    if weg:
        with lock:
            save_json(PUSH_FILE, [x for x in load_json(PUSH_FILE, []) if x.get("endpoint") not in weg], private=True)
    return ok


def tuev_stufe(tuev, heute=None):
    """'' = alles gut, 'faellig' = im TÜV-Monat, 'abgelaufen' = ab dem 1. des Folgemonats."""
    m = re.fullmatch(r"(\d{4})-(\d{2})", tuev or "")
    if not m:
        return ""
    heute = heute or dt.date.today()
    diff = (int(m.group(1)) - heute.year) * 12 + (int(m.group(2)) - heute.month)
    return "abgelaufen" if diff < 0 else "faellig" if diff == 0 else ""


def check_tuev(cfg, jetzt=None):
    """Schickt je Fahrzeug, TÜV-Datum und Stufe genau eine Mitteilung (tagsüber, 8–21 Uhr)."""
    jetzt = jetzt or dt.datetime.now()
    if not (8 <= jetzt.hour < 21):
        return []
    with lock:
        log = load_json(PUSH_LOG, {})
    gesendet = []
    for b in cfg.get("motorraeder") or []:
        stufe = tuev_stufe(b.get("tuev"), jetzt.date())
        if not stufe:
            continue
        key = f"{b.get('name')}|{b.get('tuev')}|{stufe}"
        if key in log:
            continue
        mmjj = b["tuev"][5:] + "/" + b["tuev"][:4]
        if stufe == "faellig":
            titel, text = "TÜV fällig", f"TÜV bei {b.get('name')} ist fällig ({mmjj})."
        else:
            titel, text = "Achtung! TÜV abgelaufen", f"Achtung! TÜV bei {b.get('name')} abgelaufen (war {mmjj})."
        if send_push(titel, text, "tuev-" + b.get("name", "")) > 0:
            log[key] = jetzt.isoformat(timespec="minutes")
            gesendet.append(text)
    if gesendet:
        with lock:
            save_json(PUSH_LOG, log)
    return gesendet




# ================================================================ Urlaub (V1.9)
GPX_DIR = os.path.join(DATA_DIR, "gpx")
ROUTEN_FILE = os.path.join(DATA_DIR, "routen.json")

# Hinweise für Motorradfahrer je Land (Stand Dez. 2026, unverbindlich – vor der Reise beim ADAC prüfen).
# Quellen: ÖAMTC „Mitführpflichten Motorrad 2025“, ADAC Rechtsberatung Motorrad Ausland, motorradonline.de
LAENDER_STAND = "Dez. 2026"
LAENDER_QUELLE = "https://www.adac.de/der-adac/rechtsberatung/motorrad/ausland/"
LAENDER = {
    "FR": {"name": "Frankreich", "flagge": "🇫🇷", "url": "https://www.adac.de/der-adac/rechtsberatung/motorrad/ausland/frankreich/",
           "hinweise": ["CE-geprüfter Helm mit reflektierenden Aufklebern (Fahrer und Beifahrer)",
                        "CE-zertifizierte Motorradhandschuhe – Pflicht für Fahrer und Beifahrer",
                        "Warnweste mitführen – für alle Mitfahrenden"],
           "teile": ["Reflex-Aufkleber für den Helm", "CE-Motorradhandschuhe", "Warnweste"]},
    "BE": {"name": "Belgien", "flagge": "🇧🇪", "hinweise": ["Schutzkleidung Pflicht: Handschuhe, langärmelige Jacke, lange Hose oder Overall, Stiefel über die Knöchel"],
           "teile": ["Motorradstiefel (knöchelhoch)", "Motorradhandschuhe"]},
    "IT": {"name": "Italien", "flagge": "🇮🇹", "hinweise": ["Warnweste – Pflicht für alle Mitfahrenden"], "teile": ["Warnweste"]},
    "ES": {"name": "Spanien", "flagge": "🇪🇸", "hinweise": ["Warnweste mitführen"], "teile": ["Warnweste"]},
    "PT": {"name": "Portugal", "flagge": "🇵🇹", "hinweise": ["Warnweste: Pflicht nur für in Portugal zugelassene Motorräder – mitnehmen schadet nicht"], "teile": []},
    "HR": {"name": "Kroatien", "flagge": "🇭🇷", "hinweise": ["Ersatzlampenset mitführen (gilt nicht für LED/Xenon)"], "teile": ["Ersatzlampenset"]},
    "LU": {"name": "Luxemburg", "flagge": "🇱🇺", "hinweise": ["Warnweste mitführen – für alle Mitfahrenden"], "teile": ["Warnweste"]},
    "SK": {"name": "Slowakei", "flagge": "🇸🇰", "hinweise": ["Warnweste mitführen – für alle Mitfahrenden"], "teile": ["Warnweste"]},
    "SI": {"name": "Slowenien", "flagge": "🇸🇮", "hinweise": ["Warnweste mitführen"], "teile": ["Warnweste"]},
    "HU": {"name": "Ungarn", "flagge": "🇭🇺", "hinweise": ["Warnweste mitführen – für alle Mitfahrenden"], "teile": ["Warnweste"]},
    "LT": {"name": "Litauen", "flagge": "🇱🇹", "hinweise": ["Warnweste mitführen"], "teile": ["Warnweste"]},
    "AT": {"name": "Österreich", "flagge": "🇦🇹", "hinweise": ["Keine besonderen Mitführpflichten bekannt – Vignette/Maut prüfen"], "teile": []},
    "CH": {"name": "Schweiz", "flagge": "🇨🇭", "hinweise": ["Keine besonderen Mitführpflichten bekannt – Vignette/Maut prüfen"], "teile": []},
    "NL": {"name": "Niederlande", "flagge": "🇳🇱", "hinweise": ["Keine besonderen Mitführpflichten bekannt"], "teile": []},
    "DK": {"name": "Dänemark", "flagge": "🇩🇰", "hinweise": ["Keine besonderen Mitführpflichten bekannt"], "teile": []},
    "PL": {"name": "Polen", "flagge": "🇵🇱", "hinweise": ["Keine besonderen Mitführpflichten bekannt"], "teile": []},
    "CZ": {"name": "Tschechien", "flagge": "🇨🇿", "hinweise": ["Warnweste bei Panne/Unfall tragen"], "teile": ["Warnweste"]},
    "DE": {"name": "Deutschland", "flagge": "🇩🇪", "hinweise": [], "teile": []},
}


def geocode(q):
    d = http_get_json("https://geocoding-api.open-meteo.com/v1/search?" +
                      urllib.parse.urlencode({"name": q, "count": 6, "language": "de", "format": "json"}))
    return {"treffer": [{"name": r.get("name"), "land": r.get("country"), "cc": (r.get("country_code") or "").upper(),
                         "region": r.get("admin1") or "", "lat": r.get("latitude"), "lon": r.get("longitude")}
                        for r in d.get("results") or []]}


def klima(lat, lon, monat):
    """Übliches Wetter im Reisemonat: Mittel der letzten 3 Jahre (Open-Meteo-Archiv)."""
    heute = dt.date.today()
    tmax, tmin, regentage, jahre = [], [], 0, 0
    for j in range(1, 4):
        y = heute.year - j
        start = dt.date(y, monat, 1)
        ende = (dt.date(y + (monat == 12), monat % 12 + 1, 1) - dt.timedelta(days=1))
        d = http_get_json("https://archive-api.open-meteo.com/v1/archive?" + urllib.parse.urlencode({
            "latitude": lat, "longitude": lon, "start_date": start.isoformat(), "end_date": ende.isoformat(),
            "daily": "temperature_2m_max,temperature_2m_min,precipitation_sum", "timezone": "auto"}), timeout=25)
        dd = d.get("daily") or {}
        tmax += [x for x in dd.get("temperature_2m_max") or [] if x is not None]
        tmin += [x for x in dd.get("temperature_2m_min") or [] if x is not None]
        regentage += sum(1 for x in dd.get("precipitation_sum") or [] if x is not None and x >= 1)
        jahre += 1
    if not tmax:
        return {"ok": False}
    mx, mn = sum(tmax) / len(tmax), sum(tmin) / len(tmin)
    return {"ok": True, "tmax": round(mx), "tmin": round(mn), "regentage": round(regentage / jahre),
            "klasse": "warm" if mx >= 24 else "mild" if mx >= 14 else "kalt"}


def vorhersage(lat, lon):
    d = http_get_json("https://api.open-meteo.com/v1/forecast?" + urllib.parse.urlencode({
        "latitude": lat, "longitude": lon, "forecast_days": 16, "timezone": "auto",
        "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max"}))
    dd = d.get("daily") or {}
    return {"tage": [{"datum": t, "code": c, "max": a, "min": b, "regen": p} for t, c, a, b, p in
                     zip(dd.get("time", []), dd.get("weather_code", []), dd.get("temperature_2m_max", []),
                         dd.get("temperature_2m_min", []), dd.get("precipitation_probability_max", []))]}


def spritpreis_de(cfg):
    """Mittlerer Super-E5-Preis der offenen Tankstellen in der Nähe (Tankerkönig), sonst None."""
    try:
        f = cached("sprit", 600, lambda: fetch_fuel(cfg))
        p = [s["preis"] for s in f.get("tankstellen", []) if s.get("preis")]
        return round(sum(p) / len(p), 3) if p else None
    except Exception:
        return None


def _haversine(a, b):
    import math
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(h))


def parse_gpx(text):
    pts = []
    for tag in ("trkpt", "rtept"):
        for m in re.finditer(r"<%s\b[^>]*>" % tag, text):
            t = m.group(0)
            la = re.search(r'lat="([-0-9.]+)"', t)
            lo = re.search(r'lon="([-0-9.]+)"', t)
            if la and lo:
                pts.append((float(la.group(1)), float(lo.group(1))))
        if pts:
            break
    if len(pts) < 2:
        raise ValueError("In der Datei wurden keine Routenpunkte gefunden – ist es wirklich eine GPX-Datei?")
    km, cum = 0.0, [0.0]
    for i in range(1, len(pts)):
        km += _haversine(pts[i - 1], pts[i])
        cum.append(km)
    step = max(1, len(pts) // 400)
    vereinfacht = [list(p) for p in pts[::step]] + [list(pts[-1])]
    return pts, cum, round(km), vereinfacht


def _land_von(lat, lon):
    d = http_get_json("https://nominatim.openstreetmap.org/reverse?" + urllib.parse.urlencode(
        {"format": "json", "lat": lat, "lon": lon, "zoom": 3, "accept-language": "de"}), timeout=15)
    return ((d.get("address") or {}).get("country_code") or "").upper()


def laender_der_route(uid):
    """Läuft im Hintergrund: Länder entlang der Route (Probe ca. alle 40 km, OSM-Nominatim, max. 1 Anfrage/s)."""
    with open(os.path.join(GPX_DIR, uid + ".gpx"), encoding="utf-8", errors="replace") as f:
        pts, cum, km, _ = parse_gpx(f.read())
    proben, naechste = [], 0.0
    for p, c in zip(pts, cum):
        if c >= naechste:
            proben.append((p, c))
            naechste = c + max(40.0, km / 120)
    proben.append((pts[-1], cum[-1]))
    laender, letzte, letzte_km = {}, None, 0.0
    for p, c in proben:
        try:
            cc = _land_von(*p) or letzte
        except Exception:
            cc = letzte
        if letzte is not None:
            laender[letzte] = laender.get(letzte, 0) + (c - letzte_km)
        letzte, letzte_km = cc, c
        time.sleep(1.1)
    with lock:
        r = load_json(ROUTEN_FILE, {})
        if uid in r:
            r[uid]["laender"] = [{"cc": k, "km": round(v)} for k, v in sorted(laender.items(), key=lambda x: -x[1]) if k and v > 0]
            r[uid]["laender_fertig"] = True
            save_json(ROUTEN_FILE, r)


def gpx_speichern(uid, name, text):
    if not re.fullmatch(r"[\w-]{4,40}", uid or ""):
        raise ValueError("ungültige Urlaubs-ID")
    pts, cum, km, vereinfacht = parse_gpx(text)
    os.makedirs(GPX_DIR, exist_ok=True)
    with open(os.path.join(GPX_DIR, uid + ".gpx"), "w", encoding="utf-8") as f:
        f.write(text)
    info = {"name": (name or "route.gpx")[:80], "km": km, "punkte": vereinfacht,
            "start": list(pts[0]), "ziel": list(pts[-1]), "laender": [], "laender_fertig": False,
            "hochgeladen": dt.datetime.now().isoformat(timespec="minutes")}
    with lock:
        r = load_json(ROUTEN_FILE, {})
        r[uid] = info
        save_json(ROUTEN_FILE, r)
    threading.Thread(target=laender_der_route, args=(uid,), daemon=True).start()
    return info


# ---------------------------------------------------------------- einfache PDF-Erzeugung (Text, Helvetica, Umlaute)
def _pdf_text(s):
    s = re.sub(r"[^\u0000-\u00ff€–—„“”‚‘’…•]", "", s)  # Emojis usw. entfernen
    b = s.encode("cp1252", "replace")
    return b.replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)")


def make_pdf(titel, abschnitte):
    """abschnitte: [{"titel": str, "zeilen": [str]}] → einfaches, sauberes A4-PDF."""
    W, H, L, R, T, B = 595, 842, 50, 50, 60, 60
    import textwrap
    seiten, cur, y = [], [], H - T

    def neue():
        nonlocal cur, y
        if cur:
            seiten.append(cur)
        cur, y = [], H - T

    def zeile(txt, size=10.5, bold=False, farbe=(0.04, 0.11, 0.30), abstand=None):
        nonlocal y
        lh = abstand or size * 1.45
        if y - lh < B:
            neue()
        cur.append((txt, size, bold, farbe, y))
        y -= lh

    # Kopf
    cur.append(("__BAND__", 0, False, None, 0))
    zeile(titel, 20, True, (1, 1, 1), 34)
    zeile("Erstellt am " + dt.date.today().strftime("%d.%m.%Y") + " mit dem Dashboard", 9, False, (0.85, 0.9, 1), 30)
    for a in abschnitte:
        y -= 6
        zeile(a["titel"], 13, True, (0.10, 0.23, 0.61), 20)
        for z in a.get("zeilen") or ["–"]:
            fett = z.startswith("**")
            z = z.strip("*")
            for i, teil in enumerate(textwrap.wrap(z, 92) or [""]):
                zeile(("    " if i else "") + teil, 10.5, fett)
    neue()
    objs = []

    def add(b):
        objs.append(b)
        return len(objs)

    font = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
    fontb = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
    pages_id = len(objs) + 1 + 2 * len(seiten)
    kids = []
    for nr, s in enumerate(seiten):
        ops = []
        for txt, size, bold, farbe, yy in s:
            if txt == "__BAND__":
                ops.append(b"0.10 0.23 0.61 rg 0 %d %d 110 re f" % (H - 110, W))
                continue
            ops.append(b"BT /%s %.1f Tf %.3f %.3f %.3f rg %d %.1f Td (%s) Tj ET" % (
                b"F2" if bold else b"F1", size, farbe[0], farbe[1], farbe[2], L, yy - size, _pdf_text(txt)))
        ops.append(b"BT /F1 8 Tf 0.4 0.45 0.6 rg %d 30 Td (Seite %d von %d) Tj ET" % (W - R - 60, nr + 1, len(seiten)))
        stream = b"\n".join(ops)
        c = add(b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream))
        kids.append(add(b"<< /Type /Page /Parent %d 0 R /MediaBox [0 0 %d %d] /Contents %d 0 R "
                        b"/Resources << /Font << /F1 %d 0 R /F2 %d 0 R >> >> >>" % (pages_id, W, H, c, font, fontb)))
    add(b"<< /Type /Pages /Kids [%s] /Count %d >>" % (b" ".join(b"%d 0 R" % k for k in kids), len(kids)))
    cat = add(b"<< /Type /Catalog /Pages %d 0 R >>" % pages_id)
    out, offs = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"), []
    for i, o in enumerate(objs, 1):
        offs.append(len(out))
        out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    x = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    out += b"".join(b"%010d 00000 n \n" % o for o in offs)
    out += b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, cat, x)
    return bytes(out)


def check_urlaub_push(jetzt=None):
    """7 Tage und 1 Tag vor Abfahrt um 18 Uhr: offene Planungspunkte melden (einmalig)."""
    jetzt = jetzt or dt.datetime.now()
    if jetzt.hour != 18:
        return 0
    with lock:
        st = load_json(STATE_FILE, empty_state())
        log = load_json(PUSH_LOG, {})
    n = 0
    for u in st.get("urlaube", []):
        try:
            tage = (dt.date.fromisoformat(u.get("von", "")) - jetzt.date()).days
        except ValueError:
            continue
        if tage not in (7, 1):
            continue
        key = f"urlaub|{u.get('id')}|{tage}"
        if key in log:
            continue
        offen = [c for c in u.get("check", []) if not c.get("done")]
        offen_b = [b for b in u.get("buchungen", []) if not b.get("gebucht") and b.get("art") not in ("freunde",)]
        wann = "morgen" if tage == 1 else "in einer Woche"
        if offen or offen_b:
            text = f"{u.get('ziel')} geht {wann} los – noch offen: {len(offen)} {'Punkt' if len(offen) == 1 else 'Punkte'}" + (f", {len(offen_b)} Buchungen" if offen_b else "")
        else:
            text = f"{u.get('ziel')} geht {wann} los – alles erledigt 👍"
        if send_push("🏖️ Urlaub", text, "urlaub-" + str(u.get("id"))) > 0:
            log[key] = jetzt.isoformat(timespec="minutes")
            n += 1
    if n:
        with lock:
            save_json(PUSH_LOG, log)
    return n




# ---------------------------------------------------------------- Belege (Fotos) – ab V2.0
BELEG_DIR = os.path.join(DATA_DIR, "belege")


def beleg_speichern(data_url):
    m = re.match(r"data:image/(jpeg|png|webp);base64,(.+)$", data_url or "", re.S)
    if not m:
        raise ValueError("Kein Bild erhalten")
    raw = base64.b64decode(m.group(2))
    if len(raw) > 8 * 1024 * 1024:
        raise ValueError("Bild zu groß (max. 8 MB)")
    if not (raw[:3] == b"\xff\xd8\xff" or raw[:8] == b"\x89PNG\r\n\x1a\n" or raw[8:12] == b"WEBP"):
        raise ValueError("Unbekanntes Bildformat")
    endung = {"jpeg": "jpg", "png": "png", "webp": "webp"}[m.group(1)]
    bid = dt.datetime.now().strftime("%Y%m%d-%H%M%S-") + hashlib.sha1(raw).hexdigest()[:8]
    os.makedirs(BELEG_DIR, exist_ok=True)
    with open(os.path.join(BELEG_DIR, f"{bid}.{endung}"), "wb") as f:
        f.write(raw)
    return {"id": f"{bid}.{endung}"}

# ---------------------------------------------------------------- Erinnerungen an To-dos und Teile (Push)
WDH_STUNDEN = (8, 22)  # stündliche Erinnerungen nur tagsüber


def wdh_letzte(w, jetzt):
    """Letzte fällige Wiederholung (<= jetzt) eines regelmäßigen To-dos als 'YYYY-MM-DDTHH:MM', sonst None."""
    if not w or not w.get("art"):
        return None
    try:
        hh, mm = (int(x) for x in (w.get("zeit") or "09:00").split(":"))
        start = dt.datetime.strptime((w.get("start") or jetzt.strftime("%Y-%m-%d"))[:10], "%Y-%m-%d")
    except Exception:
        return None
    art = w["art"]
    if art == "stuendlich":
        k = jetzt.replace(minute=mm, second=0, microsecond=0)
        if k > jetzt:
            k -= dt.timedelta(hours=1)
        if k.hour > WDH_STUNDEN[1]:
            k = k.replace(hour=WDH_STUNDEN[1])
        if k.hour < WDH_STUNDEN[0]:
            k = (k - dt.timedelta(days=1)).replace(hour=WDH_STUNDEN[1])
    else:
        k = jetzt.replace(hour=hh, minute=mm, second=0, microsecond=0)
        if art == "taeglich":
            if k > jetzt:
                k -= dt.timedelta(days=1)
        elif art == "woechentlich":
            k -= dt.timedelta(days=(k.weekday() - start.weekday()) % 7)
            if k > jetzt:
                k -= dt.timedelta(days=7)
        elif art == "monatlich":
            def am(j, m):
                import calendar
                return k.replace(year=j, month=m, day=min(start.day, calendar.monthrange(j, m)[1]))
            k = am(k.year, k.month)
            if k > jetzt:
                j, m = (k.year, k.month - 1) if k.month > 1 else (k.year - 1, 12)
                k = am(j, m)
        else:
            return None
    if k < start:
        return None
    return k.strftime("%Y-%m-%dT%H:%M")


def regel_faellig(t, jetzt):
    """Regelmäßiges To-do ist fällig, wenn die letzte Wiederholung noch nicht abgehakt wurde."""
    l = wdh_letzte(t.get("wdh"), jetzt)
    return bool(l) and l > (t.get("erledigt_bis") or "")


def check_erinnerungen(jetzt=None):
    """Schickt fällige Erinnerungen (je To-do/Teil beliebig viele) einmalig als Push-Mitteilung."""
    jetzt = jetzt or dt.datetime.now()
    jetzt_s = jetzt.strftime("%Y-%m-%dT%H:%M")
    zu_alt = (jetzt - dt.timedelta(days=1)).strftime("%Y-%m-%dT%H:%M")
    with lock:
        st = load_json(STATE_FILE, empty_state())
    todos = {t.get("id"): t for t in st.get("todos", [])}
    erledigt = set()
    ucheck = [dict(c, titel=f"{u.get('ziel')}: {c.get('text', '')}") for u in st.get("urlaube", []) for c in u.get("check", [])]
    for art, liste in (("todo", st.get("todos", [])), ("teil", st.get("teile", [])), ("todo", ucheck)):
        for it in liste:
            if it.get("done"):
                continue
            for e in it.get("erinnerungen") or []:
                z = e.get("zeit") or ""
                if e.get("gesendet") or not z or z > jetzt_s:
                    continue
                if z < zu_alt:  # z. B. Pi war aus: nicht mehr nachschicken
                    erledigt.add(e.get("id"))
                    continue
                if art == "todo":
                    n = send_push("⏰ Erinnerung", it.get("titel", ""), "erinnerung-" + str(e.get("id")))
                else:
                    pr = todos.get(it.get("todo"))
                    text = it.get("name", "") + (f" – für „{pr.get('titel')}“" if pr else "")
                    n = send_push("⏰ Kaufen", text, "erinnerung-" + str(e.get("id")))
                if n > 0:
                    erledigt.add(e.get("id"))
    regel_push = {}
    for t in st.get("todos", []):
        if t.get("prio") != "regel" or not t.get("wdh"):
            continue
        l = wdh_letzte(t["wdh"], jetzt)
        if not l or l <= (t.get("erledigt_bis") or "") or l <= (t.get("gepusht") or "") or l < zu_alt:
            continue
        if send_push("🔁 " + t.get("titel", ""), "Regelmäßige Erinnerung", "regel-" + str(t.get("id")) + "-" + l) > 0:
            regel_push[t.get("id")] = l
    if not erledigt and not regel_push:
        return 0
    with lock:
        cur = load_json(STATE_FILE, empty_state())
        for t in cur.get("todos", []):
            if t.get("id") in regel_push:
                t["gepusht"] = regel_push[t["id"]]
        for liste in (cur.get("todos", []), cur.get("teile", []), *[u.get("check", []) for u in cur.get("urlaube", [])]):
            for it in liste:
                for e in it.get("erinnerungen") or []:
                    if e.get("id") in erledigt:
                        e["gesendet"] = jetzt.isoformat(timespec="minutes")
        cur["rev"] = int(cur.get("rev", 0)) + 1
        save_json(STATE_FILE, cur)
    return len(erledigt) + len(regel_push)


FINANZ_API = os.environ.get("FINANZ_API", "http://127.0.0.1:8001/api/dashboard/erinnerungen")


def finanz_abgleich(daten=None):
    """Holt die offenen Erinnerungen des Finanztools (nur lokal auf dem Pi) und spiegelt sie als nachrangige To-dos.
    Format: {"erinnerungen": [{"id": "dkb-2026-12", "titel": "Kontoauszug DKB einspielen", "ab": "2027-01-01T09:00", "link": "/#import"}]}
    Verschwindet eine id aus der Liste, ist die Sache im Finanztool erledigt -> To-do wird entfernt."""
    if daten is None:
        try:
            daten = http_get_json(FINANZ_API, timeout=5)
        except Exception:
            return None  # Finanztool aus oder (noch) ohne Schnittstelle: nichts anfassen
    liste = [e for e in (daten or {}).get("erinnerungen", []) if e.get("id") and e.get("titel")]
    jetzt_s = dt.datetime.now().strftime("%Y-%m-%dT%H:%M")
    with lock:
        st = load_json(STATE_FILE, empty_state())
        todos = st.setdefault("todos", [])
        vorhanden = {t.get("fin_id"): t for t in todos if t.get("quelle") == "finanz"}
        neu_ids = set()
        geaendert = False
        for e in liste:
            fid = "fin-" + str(e["id"])[:80]
            neu_ids.add(fid)
            titel = "💶 " + str(e["titel"])[:120]
            ab = (e.get("ab") or "")[:16] or jetzt_s
            link = str(e.get("link") or "")[:200]
            t = vorhanden.get(fid)
            if not t:
                todos.append({"id": fid, "fin_id": fid, "quelle": "finanz", "titel": titel, "prio": "niedrig", "done": False,
                              "link": link, "erinnerungen": [{"id": fid + "-e", "zeit": ab}],
                              "erstellt": dt.datetime.now().isoformat(timespec="seconds")})
                geaendert = True
            elif t.get("titel") != titel or t.get("link") != link:
                t["titel"], t["link"] = titel, link
                geaendert = True
        weg = [t for t in todos if t.get("quelle") == "finanz" and t.get("fin_id") not in neu_ids]
        if weg:
            st["todos"] = [t for t in todos if t not in weg]
            ids = {t["id"] for t in weg}
            for p in st.get("teile", []):
                if p.get("todo") in ids:
                    p["todo"] = None
            geaendert = True
        if geaendert:
            st["rev"] = int(st.get("rev", 0)) + 1
            save_json(STATE_FILE, st)
    return {"aktiv": len(neu_ids), "entfernt": len(weg)}


def finanz_loop():
    while True:
        try:
            finanz_abgleich()
        except Exception:
            pass
        time.sleep(300)


def erinnerung_loop():
    while True:
        try:
            check_erinnerungen()
        except Exception:
            pass
        try:
            check_urlaub_push()
        except Exception:
            pass
        time.sleep(60 - dt.datetime.now().second + 2)  # kurz nach jeder vollen Minute


def sync_loop():
    while True:
        try:
            sync_ics(get_config())
        except Exception:
            pass
        try:
            check_tuev(get_config())
        except Exception:
            pass
        time.sleep(3600)  # stündlich prüfen, ob der nächste Abgleich fällig ist


# ---------------------------------------------------------------- Geburtstage aus den iCloud-Kontakten (CardDAV)
def fetch_birthdays(cfg):
    if not cfg.get("apple_id") or not cfg.get("apple_pw"):
        return {"eingerichtet": False, "geburtstage": []}
    auth = caldav_auth(cfg)
    base = "https://contacts.icloud.com/"
    x = dav("PROPFIND", base, auth,
            '<d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>')
    principal = urllib.parse.urljoin(base, x.find(".//d:current-user-principal/d:href", NS).text)
    x = dav("PROPFIND", principal, auth,
            '<d:propfind xmlns:d="DAV:" xmlns:k="urn:ietf:params:xml:ns:carddav">'
            '<d:prop><k:addressbook-home-set/></d:prop></d:propfind>')
    home = urllib.parse.urljoin(principal, x.find(".//k:addressbook-home-set/d:href", NS).text)
    x = dav("PROPFIND", home, auth, '<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>', "1")
    books = [urllib.parse.urljoin(home, r.findtext("d:href", "", NS)) for r in x.findall("d:response", NS)
             if r.find(".//d:resourcetype/k:addressbook", NS) is not None] or [home]
    query = ('<k:addressbook-query xmlns:d="DAV:" xmlns:k="urn:ietf:params:xml:ns:carddav">'
             '<d:prop><k:address-data><k:prop name="FN"/><k:prop name="BDAY"/></k:address-data></d:prop>'
             '<k:filter><k:prop-filter name="BDAY"/></k:filter></k:addressbook-query>')
    out = []
    for book in books:
        try:
            x = dav("REPORT", book, auth, query, "1")
        except urllib.error.HTTPError:
            continue
        for ad in x.iter("{urn:ietf:params:xml:ns:carddav}address-data"):
            name, bday = None, None
            for line in ical_unfold(ad.text or ""):
                head, _, val = line.partition(":")
                key = head.split(";")[0].upper()
                if key.endswith("FN") and not name:
                    name = ical_unescape(val).strip()
                elif key.endswith("BDAY") and not bday:
                    bday = (head, val.strip())
            if not name or not bday:
                continue
            head, val = bday
            v = val.replace("-", "")
            m = re.match(r"^(\d{4})?(\d{2})(\d{2})", v.lstrip("-")) if not val.startswith("--") else re.match(r"^()(\d{2})(\d{2})", v)
            if not m:
                continue
            jahr = int(m.group(1)) if m.group(1) else None
            if jahr in (1604, 1900) and ("OMIT-YEAR" in head.upper() or jahr == 1604):
                jahr = None
            out.append({"name": name, "monat": int(m.group(2)), "tag": int(m.group(3)), "jahr": jahr})
    out.sort(key=lambda b: (b["monat"], b["tag"], b["name"]))
    return {"eingerichtet": True, "geburtstage": out}


# ---------------------------------------------------------------- Sprit, Aktien, Radio
ORLEN_MARKEN = ("star", "orlen")  # Tankstellen der ORLEN Deutschland GmbH (Gutscheinkarten gelten dort)


def _orlen(s):
    marke = (s.get("brand") or "").strip().lower()
    name = (s.get("name") or "").strip().lower()
    return any(marke == m or marke.startswith(m + " ") or name.startswith(m + " ") for m in ORLEN_MARKEN)


def fetch_fuel(cfg):
    if not cfg.get("tankerkoenig_key"):
        return {"eingerichtet": False, "tankstellen": []}
    rad = max(1, min(25, float(cfg.get("sprit_radius") or 10)))  # Tankerkönig erlaubt höchstens 25 km
    q = {"lat": cfg["lat"], "lng": cfg["lon"], "rad": rad,
         "sort": "dist", "type": "all", "apikey": cfg["tankerkoenig_key"]}
    d = http_get_json("https://creativecommons.tankerkoenig.de/json/list.php?" + urllib.parse.urlencode(q))
    if not d.get("ok"):
        raise RuntimeError(d.get("message", "Tankerkönig-Fehler"))
    sorte = cfg.get("sprit_sorte", "e5")
    st = []
    for s in d.get("stations", []):
        preis = s.get(sorte)
        if s.get("isOpen") and isinstance(preis, (int, float)) and preis > 0:
            st.append({"id": s.get("id"), "name": (s.get("brand") or s.get("name") or "").strip() or s.get("name"),
                       "ort": f"{s.get('street', '').title()} {s.get('houseNumber') or ''}, {s.get('place', '').title()}".strip(),
                       "preis": preis, "km": s.get("dist"),
                       "lat": s.get("lat"), "lng": s.get("lng"),
                       "orlen": _orlen(s)})
    favs = set(cfg.get("sprit_favoriten") or [])
    st.sort(key=lambda s: (s["preis"], s["km"]))
    fav = [dict(s, fav=True) for s in st if s["id"] in favs]
    rest = [dict(s, fav=False) for s in st if s["id"] not in favs][:5]
    return {"eingerichtet": True, "sorte": sorte, "tankstellen": fav + rest}


# ---------------- Spritpreise im Ausland (offizielle, kostenlose Quellen) ----------------
SPRIT_LAENDER = {"FR": "Frankreich", "ES": "Spanien", "AT": "Österreich"}
SPRIT_QUELLE = {"FR": "prix-carburants.gouv.fr", "ES": "Ministerio (geoportal)", "AT": "E-Control"}


def _km(lat1, lon1, lat2, lon2):
    import math
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(a))


def _num(v):
    if isinstance(v, (int, float)):
        return float(v)
    try:
        return float(str(v).strip().replace(",", "."))
    except (TypeError, ValueError):
        return None


def _sprit_fr(lat, lon, rad, sorte):
    feld = {"e5": "sp95_prix", "e10": "e10_prix", "diesel": "gazole_prix"}[sorte]
    q = {"where": f"within_distance(geom, geom'POINT({lon} {lat})', {int(rad)}km) and {feld} is not null",
         "order_by": f"{feld} asc", "limit": 100}
    d = http_get_json("https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/"
                      "prix-des-carburants-en-france-flux-instantane-v2/records?" + urllib.parse.urlencode(q), timeout=20)
    out = []
    for r in d.get("results", []):
        g = r.get("geom") or {}
        la, lo = _num(g.get("lat")), _num(g.get("lon"))
        if la is None or lo is None:  # Ersatz: Koordinaten mal 100000
            la, lo = _num(r.get("latitude")), _num(r.get("longitude"))
            if la is None or lo is None:
                continue
            if abs(la) > 90:
                la, lo = la / 100000, lo / 100000
        preis = _num(r.get(feld))
        if not preis:
            continue
        ville = (r.get("ville") or "").title()
        out.append({"id": f"fr{r.get('id')}", "name": ville or "Tankstelle",
                    "ort": f"{(r.get('adresse') or '').title()}, {r.get('cp') or ''} {ville}".strip(", "),
                    "preis": preis, "lat": la, "lng": lo})
    return out


def _es_alle():
    return http_get_json("https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres/",
                         headers={"Accept": "application/json"}, timeout=40)


def _sprit_es(lat, lon, rad, sorte):
    feld = {"e5": "Precio Gasolina 95 E5", "e10": "Precio Gasolina 95 E10", "diesel": "Precio Gasoleo A"}[sorte]
    d = cached("sprit-es-alle", 1800, _es_alle)  # ganz Spanien, 30 Min. gemerkt
    out = []
    for r in d.get("ListaEESSPrecio", []):
        la, lo, preis = _num(r.get("Latitud")), _num(r.get("Longitud (WGS84)")), _num(r.get(feld))
        if la is None or lo is None or not preis or abs(la - lat) > rad / 100 or abs(lo - lon) > rad / 60:
            continue
        loc = (r.get("Localidad") or "").title()
        out.append({"id": f"es{r.get('IDEESS')}", "name": (r.get("Rótulo") or "Gasolinera").strip().title(),
                    "ort": f"{(r.get('Dirección') or '').title()}, {loc}".strip(", "),
                    "preis": preis, "lat": la, "lng": lo})
    return out


def _sprit_at(lat, lon, rad, sorte):
    typ = "DIE" if sorte == "diesel" else "SUP"  # Österreich: Super 95 (kein eigenes E10/E5)
    d = http_get_json("https://api.e-control.at/sprit/1.0/search/gas-stations/by-address?" + urllib.parse.urlencode(
        {"latitude": lat, "longitude": lon, "fuelType": typ, "includeClosed": "false"}), timeout=20)
    out = []
    for r in d if isinstance(d, list) else []:
        loc = r.get("location") or {}
        preis = next((_num(p.get("amount")) for p in (r.get("prices") or []) if p.get("fuelType") == typ), None)
        la, lo = _num(loc.get("latitude")), _num(loc.get("longitude"))
        if not preis or la is None or lo is None:
            continue
        out.append({"id": f"at{r.get('id')}", "name": (r.get("name") or "Tankstelle").strip(),
                    "ort": f"{loc.get('address') or ''}, {loc.get('postalCode') or ''} {loc.get('city') or ''}".strip(", "),
                    "preis": preis, "lat": la, "lng": lo})
    return out


def fetch_fuel_ausland(cfg, land):
    sorte = cfg.get("sprit_sorte", "e5")
    rad = max(1, min(100, float(cfg.get("sprit_radius_ausland") or 50)))
    if land not in SPRIT_LAENDER:
        return {"eingerichtet": True, "verfuegbar": False, "land": land, "tankstellen": []}
    lat, lon = cfg["lat"], cfg["lon"]
    roh = {"FR": _sprit_fr, "ES": _sprit_es, "AT": _sprit_at}[land](lat, lon, rad, sorte)
    st = []
    for s in roh:
        s["km"] = round(_km(lat, lon, s["lat"], s["lng"]), 1)
        if s["km"] <= rad and 0.5 < s["preis"] < 5:
            st.append(dict(s, fav=False, orlen=False))
    st.sort(key=lambda s: (s["preis"], s["km"]))
    return {"eingerichtet": True, "verfuegbar": True, "ausland": True, "land": land, "land_name": SPRIT_LAENDER[land],
            "quelle": SPRIT_QUELLE[land], "radius": rad, "sorte": sorte, "tankstellen": st[:6]}


# ---------------- gettex-Kurse über onvista (wie im Finanztool) ----------------
# 1) ISIN suchen: /instruments/query?searchValue=ISIN -> entityType + entityValue (wird gemerkt)
# 2) /instruments/{entityType}/{entityValue}/snapshot -> quoteList mit allen Börsenplätzen; davon gettex:
#    bid = Geldkurs (angezeigt), last = letzter Abschluss (Ersatz), previousLast = Vortagesschluss (für %)
ONVISTA = "https://api.onvista.de/api/v1/instruments"
GETTEX_FILE = os.path.join(DATA_DIR, "gettex.json")
ISIN_RE = re.compile(r"^[A-Z]{2}[A-Z0-9]{9}[0-9]$")


def _liste(x, *keys):
    if isinstance(x, list):
        return x
    if isinstance(x, dict):
        for k in keys:
            if isinstance(x.get(k), list):
                return x[k]
            if isinstance(x.get(k), dict):
                inner = _liste(x[k], "list")
                if inner:
                    return inner
    return []


def _zahl(d, *keys):
    for k in keys:
        v = d.get(k)
        if isinstance(v, (int, float)) and v > 0:
            return float(v)
        if isinstance(v, str):
            try:
                f = float(v.replace(",", "."))
                if f > 0:
                    return f
            except ValueError:
                pass
    return None


def onvista_instrument(isin):
    g = load_json(GETTEX_FILE, {})
    treffer = (g.get("instrumente") or {}).get(isin)
    if treffer:
        return treffer
    d = http_get_json(f"{ONVISTA}/query?searchValue={urllib.parse.quote(isin)}", timeout=15)
    kand = _liste(d, "list", "instrumentList", "result")
    x = next((k for k in kand if (k.get("isin") or "").upper() == isin), kand[0] if kand else None)
    if not x or not x.get("entityType") or not x.get("entityValue"):
        raise ValueError("ISIN bei onvista nicht gefunden")
    treffer = {"typ": x["entityType"], "wert": str(x["entityValue"])}
    g.setdefault("instrumente", {})[isin] = treffer
    save_json(GETTEX_FILE, g)
    return treffer


def gettex_kurs(isin):
    """gettex-Geldkurs (sonst letzter Abschluss) über onvista. Gibt None zurück, wenn gettex fehlt."""
    ins = onvista_instrument(isin)
    d = http_get_json(f"{ONVISTA}/{urllib.parse.quote(ins['typ'])}/{urllib.parse.quote(ins['wert'])}/snapshot", timeout=15)
    for q in _liste(d.get("quoteList") if isinstance(d, dict) else None, "list"):
        m = q.get("market") or {}
        name = (m.get("name") if isinstance(m, dict) else str(m)) or ""
        code = (m.get("codeExchange") if isinstance(m, dict) else "") or ""
        if "gettex" not in name.lower() and code.upper() != "TRO":
            continue
        bid, last = _zahl(q, "bid", "bidPrice", "priceBid"), _zahl(q, "last", "price")
        vortag = _zahl(q, "previousLast", "previousClose", "prevLast")
        kurs = bid or last
        if not kurs:
            return None
        return {"kurs": kurs, "art": "Geldkurs" if bid else "letzter Abschluss", "vortag": vortag,
                "zeit": (q.get("datetimeBid") if bid else q.get("datetimeLast")) or "",
                "waehrung": q.get("isoCurrency") or "EUR"}
    return None


def utc_zu_lokal(zeit):
    """ISO-Zeit (mit Zeitzone oder in UTC) -> 'TT.MM. HH:MM' Ortszeit."""
    try:
        z = dt.datetime.fromisoformat(re.sub(r"\.\d+", "", str(zeit).strip()).replace("Z", "+00:00"))
        if z.tzinfo is None:
            z = z.replace(tzinfo=dt.timezone.utc)
        return z.astimezone(TZ).strftime("%d.%m. %H:%M") if TZ else z.astimezone().strftime("%d.%m. %H:%M")
    except Exception:
        return ""


_FX = {}


def eur_kurs(waehrung):
    """Umrechnungsfaktor Fremdwährung -> EUR (Yahoo, 1 h Cache). GBp/ZAc = Pence/Cent."""
    teiler = 1
    if waehrung in ("GBp", "GBX", "ZAc", "ILA"):
        teiler, waehrung = 100, {"GBp": "GBP", "GBX": "GBP", "ZAc": "ZAR", "ILA": "ILS"}[waehrung]
    w = waehrung.upper()
    if w == "EUR":
        return 1 / teiler
    hit = _FX.get(w)
    if not hit or time.time() - hit[1] > 3600:
        d = http_get_json("https://query1.finance.yahoo.com/v8/finance/chart/"
                          + urllib.parse.quote(w + "EUR=X") + "?range=1d&interval=1d")
        hit = (d["chart"]["result"][0]["meta"]["regularMarketPrice"], time.time())
        _FX[w] = hit
    return hit[0] / teiler


def fetch_stocks(cfg):
    out = []
    for a in cfg.get("aktien", []):
        name = a.get("name") or a.get("symbol") or a.get("isin")
        k = None
        if a.get("isin"):
            try:
                k = gettex_kurs(a["isin"])
            except Exception as e:
                if not a.get("symbol"):
                    out.append({"name": name, "symbol": a["isin"], "fehler": "gettex-Kurs nicht abrufbar (" + str(e)[:60] + ")"})
                    continue
        if k and k["waehrung"].upper() != "EUR":
            try:
                k["kurs"] *= eur_kurs(k["waehrung"])
                k["vortag"] = k["vortag"] * eur_kurs(k["waehrung"]) if k.get("vortag") else None
            except Exception:
                k = None
        if k:
            out.append({"name": name, "symbol": a.get("symbol") or a["isin"], "isin": a["isin"], "kurs": k["kurs"], "waehrung": "EUR",
                        "prozent": round((k["kurs"] - k["vortag"]) / k["vortag"] * 100, 2) if k.get("vortag") else None,
                        "quelle": "gettex", "art": k["art"], "stand": utc_zu_lokal(k.get("zeit", ""))})
            continue
        if not a.get("symbol"):
            out.append({"name": name, "symbol": a.get("isin", ""), "fehler": "bei gettex gerade kein Kurs"})
            continue
        try:
            d = http_get_json("https://query1.finance.yahoo.com/v8/finance/chart/"
                              + urllib.parse.quote(a["symbol"]) + "?range=1d&interval=1d")
            res = (d.get("chart") or {}).get("result")
            if not res:
                fe = ((d.get("chart") or {}).get("error") or {}).get("description")
                raise ValueError(fe or "Kürzel bei Yahoo unbekannt")
            m = res[0]["meta"]
            kurs, vortag = m.get("regularMarketPrice"), m.get("chartPreviousClose") or m.get("previousClose")
            if kurs is None:
                raise ValueError("kein aktueller Kurs")
            orig = m.get("currency") or "EUR"
            eintrag = {"name": name, "symbol": a["symbol"],
                       "prozent": round((kurs - vortag) / vortag * 100, 2) if kurs and vortag else None}
            try:
                f = eur_kurs(orig)
                eintrag.update(kurs=kurs * f, waehrung="EUR")
                if orig.upper() != "EUR":
                    eintrag.update(orig_kurs=kurs, orig_waehrung=orig)
            except Exception:
                eintrag.update(kurs=kurs, waehrung=orig)
            out.append(eintrag)
        except urllib.error.HTTPError as e:
            out.append({"name": name, "symbol": a["symbol"],
                        "fehler": "Kürzel bei Yahoo unbekannt" if e.code == 404 else f"Yahoo antwortet {e.code}"})
        except Exception as e:
            out.append({"name": name, "symbol": a["symbol"], "fehler": str(e)[:80]})
    return {"aktien": out}


def search_radio(term):
    q = urllib.parse.urlencode({"name": term, "limit": 20, "hidebroken": "true",
                                "order": "clickcount", "reverse": "true"})
    d = http_get_json("https://de1.api.radio-browser.info/json/stations/search?" + q)
    return {"sender": [{"name": s["name"].strip(), "url": s.get("url_resolved") or s.get("url"),
                        "logo": s.get("favicon"), "info": f"{s.get('codec', '')} {s.get('bitrate') or ''}".strip()}
                       for s in d if (s.get("url_resolved") or s.get("url"))]}


# ---------------------------------------------------------------- Vorrat & Blutdruck (eigene Apps auf dem Pi)
def _days_between(a, b):
    return (dt.date.fromisoformat(b[:10]) - dt.date.fromisoformat(a[:10])).days


def _count(it):
    return sum(float(b.get("qty") or 0) for b in it.get("batches") or [])


def _pieces(it):
    p = it.get("pieces")
    return p if p and (p.get("n") or 0) > 0 else None


def _parse_amount(m):
    t = (m or "").lower().replace(",", ".")
    r = re.search(r"(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(kg|kilo|g|gr|mg|ml|cl|l|liter|ltr)\b", t)
    if not r:
        return None
    k = int(r.group(1)) if r.group(1) else 1
    f = {"kg": ("kg", 1), "kilo": ("kg", 1), "g": ("kg", .001), "gr": ("kg", .001), "mg": ("kg", .000001),
         "l": ("l", 1), "liter": ("l", 1), "ltr": ("l", 1), "ml": ("l", .001), "cl": ("l", .01)}[r.group(3)]
    return f[0], float(r.group(2)) * k * f[1]


def _need(S, it):
    """Gleiche Regel wie in der Vorrats-App: wie viel muss auf die Einkaufsliste?"""
    items = {i["id"]: i for i in S.get("items", [])}
    linked = [items[x] for x in it.get("linked") or [] if x in items]
    mn, mx = it.get("min"), it.get("max")
    unit = "stk" if _pieces(it) else (it.get("unit") if it.get("unit") in ("kg", "l") else "stk")
    if unit != "stk":
        a = _parse_amount(it.get("menge"))
        if not a or a[0] != unit or mn is None:
            return 0
        tot = sum(_count(o) * b[1] for o in [it] + linked for b in [_parse_amount(o.get("menge"))] if b and b[0] == unit)
        if tot <= mn + 1e-9:
            return max(1, int((mx - tot) / a[1] + 1e-9)) if (mx is not None and mx > tot) else int((mn - tot) / a[1] + 1e-9) + 1
        return 0
    c = _count(it) + sum(_count(o) for o in linked)
    P = _pieces(it)
    if mn is not None and c <= mn:
        want = mx - c if (mx is not None and mx > c) else mn - c + 1
        return max(1, -(-want // P["n"])) if P else want
    return 0


def fetch_vorrat():
    d = http_get_json(VORRAT_URL + "/api/state", timeout=8)
    S = d.get("state") or {}
    today = dt.date.today().isoformat()
    mhd = []
    for it in S.get("items") or []:
        groups = {}
        for b in it.get("batches") or []:
            if not float(b.get("qty") or 0) > 0 or not b.get("mhd"):
                continue
            g = groups.setdefault(b["mhd"], b.get("added"))
            if b.get("added") and (not g or b["added"] < g):
                groups[b["mhd"]] = b["added"]
        for m, added in groups.items():
            try:
                shelf = it.get("shelf")
                fresh = True if shelf == "fresh" else False if shelf == "long" else _days_between(added or today, m) <= 90
                left = _days_between(today, m)
            except ValueError:
                continue
            if left <= (1 if fresh else 14):
                mhd.append({"name": it.get("name", "?"), "mhd": m, "tage": left})
    mhd.sort(key=lambda x: x["tage"])
    knapp, seen = [], set()
    items = {i["id"]: i for i in S.get("items") or []}
    for it in S.get("items") or []:
        if it["id"] in seen:
            continue
        grp = {it["id"], *(it.get("linked") or [])} | {o["id"] for o in items.values() if it["id"] in (o.get("linked") or [])}
        seen |= grp
        n = _need(S, it)
        if n and n > 0:
            knapp.append({"name": it.get("name", "?"), "fehlt": n})
    knapp.sort(key=lambda x: x["name"].lower())
    return {"mhd": mhd, "knapp": knapp}


def fetch_blutdruck():
    ms = http_get_json(BLUTDRUCK_URL + "/api/measurements?limit=3", timeout=8)
    st = http_get_json(BLUTDRUCK_URL + "/api/settings", timeout=8)
    per_day = max(1, min(3, int(st.get("per_day", 1))))
    times = sorted((st.get("times") or ["08:00"])[:per_day])
    days = st.get("days") or [True] * 7
    skip = int(st.get("skip_before") or 0)
    last = ms[0]["ts"] if ms else None
    now = dt.datetime.now()
    naechste = None
    for k in range(8):
        d = (now + dt.timedelta(days=k)).date()
        if not days[d.weekday()]:
            continue
        for hhmm in times:
            h, m = (int(x) for x in hhmm.split(":"))
            slot = dt.datetime.combine(d, dt.time(h, m))
            if slot <= now:
                continue
            if last and dt.datetime.fromisoformat(last) >= slot - dt.timedelta(minutes=skip):
                continue  # schon vorher gemessen -> diese Erinnerung entfaellt
            naechste = slot.isoformat(timespec="minutes")
            break
        if naechste:
            break
    return {"letzte": [{"ts": x["ts"], "sys": x["sys"], "dia": x["dia"], "puls": x.get("pulse"), "cat": x.get("cat")} for x in ms],
            "naechste": naechste}


# ---------------------------------------------------------------- To-dos / Teile
def empty_state():
    return {"rev": 0, "todos": [], "teile": []}


def write_state(new):
    with lock:
        cur = load_json(STATE_FILE, empty_state())
        if int(new.get("rev", -1)) != int(cur.get("rev", 0)):
            return False, cur
        new["rev"] = int(cur.get("rev", 0)) + 1
        new["geaendert"] = dt.datetime.now().isoformat(timespec="seconds")
        save_json(STATE_FILE, new)
        day = dt.date.today().isoformat()
        os.makedirs(BACKUP_DIR, exist_ok=True)
        save_json(os.path.join(BACKUP_DIR, f"state-{day}.json"), new)
        files = sorted(f for f in os.listdir(BACKUP_DIR) if f.startswith("state-"))
        for f in files[:-30]:
            os.remove(os.path.join(BACKUP_DIR, f))
        return True, new


# ---------------------------------------------------------------- HTTP

# ---------------------------------------------------------------- iPhone-Widget (Scriptable)
def widget_data(cfg):
    """Kompakte Übersicht fürs mittlere iPhone-Widget: TÜV-Warnungen, nächste Termine, vorrangige To-dos."""
    jetzt = dt.datetime.now()
    tuev = []
    for b in cfg.get("motorraeder") or []:
        st = tuev_stufe(b.get("tuev"), jetzt.date())
        if st:
            tuev.append({"name": b.get("name"), "stufe": st, "monat": b["tuev"][5:] + "/" + b["tuev"][:4]})
    termine = []
    # Zeitraum: Mo–Sa bis einschließlich diesen Sonntag; sonntags zusätzlich die ganze nächste Woche
    tage_bis_so = 6 - jetzt.weekday()
    ende = (jetzt.date() + dt.timedelta(days=tage_bis_so if tage_bis_so > 0 else 7)).isoformat()
    try:
        kal = cached("kal", 300, lambda: fetch_calendar(cfg))
        aus = set(cfg.get("kalender_aus") or [])
        heute = jetzt.date().isoformat()
        for t in kal.get("termine", []):
            if t.get("kalender") in aus:
                continue
            if t.get("ganztags"):
                if t["start"][:10] < heute or (t.get("ende") or t["start"])[:10] < heute:
                    continue
            elif (t.get("ende") or t["start"]) < jetzt.strftime("%Y-%m-%dT%H:%M"):
                continue
            if t["start"][:10] > ende:
                break  # Termine sind nach Start sortiert
            termine.append({"titel": t["titel"], "start": t["start"], "ganztags": bool(t.get("ganztags"))})
            if len(termine) >= 40:
                break
    except Exception:
        pass
    st = load_json(STATE_FILE, empty_state())
    jetzt_s = jetzt.strftime("%Y-%m-%dT%H:%M")
    # wie im Dashboard: To-dos erst ab der ersten Erinnerung, ohne Erinnerung sofort
    offen = [t for t in st.get("todos", []) if not t.get("done")
             and (regel_faellig(t, jetzt) if t.get("prio") == "regel"
                  else min([e.get("zeit", "") for e in t.get("erinnerungen") or []] or [""]) <= jetzt_s)]
    vor = [t["titel"] for t in offen if t.get("prio") != "niedrig"]
    return {"version": VERSION, "stand": jetzt.strftime("%H:%M"), "tuev": tuev, "termine": termine,
            "bis": ende, "naechste_woche": tage_bis_so == 0,
            "todos": vor[:5], "todos_vorrangig": len(vor), "todos_gesamt": len(offen)}


class Handler(BaseHTTPRequestHandler):
    server_version = "Dashboard"

    def log_message(self, fmt, *args):
        pass

    def send(self, code, data, ctype="application/json; charset=utf-8"):
        body = data if isinstance(data, bytes) else json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n).decode("utf-8") or "{}") if n else {}

    def radio_stream(self, cfg):
        """Leitet den Radio-Stream über den Pi durch: gleiche Adresse wie das Dashboard,
        damit Edge (Tracking-Schutz, Weiterleitungen) nichts blockiert."""
        url = (cfg.get("radio") or {}).get("url") or ""
        if not url.startswith(("http://", "https://")):
            return self.send(404, {"fehler": "kein Sender eingestellt"})
        try:
            up = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 Dashboard"}), timeout=20)
        except Exception as e:
            return self.send(502, {"fehler": f"Sender nicht erreichbar: {e}"})
        ctype = up.headers.get("Content-Type", "audio/mpeg").split(";")[0]
        if not ctype.startswith(("audio/", "application/ogg")):
            up.close()
            return self.send(415, {"fehler": f"Der Link liefert keinen Ton ({ctype})"})
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        try:
            while True:
                chunk = up.read(16384)
                if not chunk:
                    break
                self.wfile.write(chunk)
        except Exception:
            pass  # Hörer hat gestoppt oder Verbindung weg
        finally:
            up.close()
            self.close_connection = True

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(u.query)
        force = "neu" in qs
        cfg = get_config()
        try:
            if u.path.startswith("/icons/"):
                name = os.path.basename(u.path)
                typ = {"png": "image/png", "webmanifest": "application/manifest+json"}.get(name.rsplit(".", 1)[-1])
                fp = os.path.join(APP_DIR, "icons", name)
                if typ and re.fullmatch(r"[\w.-]+", name) and os.path.isfile(fp):
                    with open(fp, "rb") as f:
                        return self.send(200, f.read(), typ)
                return self.send(404, b"not found", "text/plain")
            if u.path in ("/", "/index.html", "/callback"):
                with open(os.path.join(APP_DIR, "index.html"), "rb") as f:
                    return self.send(200, f.read(), "text/html; charset=utf-8")
            if u.path == "/sw.js":
                with open(os.path.join(APP_DIR, "sw.js"), "rb") as f:
                    return self.send(200, f.read(), "text/javascript; charset=utf-8")
            if u.path == "/api/push/key":
                if not PUSH_OK:
                    return self.send(503, {"fehler": "Push-Modul fehlt noch – Container einmal neu starten"})
                return self.send(200, {"key": push_public_key()})
            if u.path == "/api/push/status":
                with lock:
                    return self.send(200, {"verfuegbar": PUSH_OK, "geraete": len(load_json(PUSH_FILE, []))})
            if u.path == "/api/widget":
                return self.send(200, widget_data(cfg))
            if u.path == "/radio":
                return self.radio_stream(cfg)
            if u.path == "/urlaub.js":
                with open(os.path.join(APP_DIR, "urlaub.js"), "rb") as f:
                    return self.send(200, f.read(), "text/javascript; charset=utf-8")
            if u.path == "/api/urlaub/geocode":
                q = (qs.get("q") or [""])[0].strip()
                return self.send(200, cached("geo:" + q.lower(), 86400, lambda: geocode(q)) if q else {"treffer": []})
            if u.path == "/api/urlaub/klima":
                la, lo, mo = float(qs["lat"][0]), float(qs["lon"][0]), int(qs["monat"][0])
                return self.send(200, cached(f"klima:{la:.2f}:{lo:.2f}:{mo}", 7 * 86400, lambda: klima(la, lo, mo)))
            if u.path == "/api/urlaub/vorhersage":
                la, lo = float(qs["lat"][0]), float(qs["lon"][0])
                return self.send(200, cached(f"vh:{la:.2f}:{lo:.2f}", 3600, lambda: vorhersage(la, lo)))
            if u.path == "/api/urlaub/info":
                with lock:
                    routen = load_json(ROUTEN_FILE, {})
                return self.send(200, {"routen": routen, "sprit_de": spritpreis_de(cfg),
                                       "laender": LAENDER, "laender_stand": LAENDER_STAND, "laender_quelle": LAENDER_QUELLE})
            if u.path == "/api/beleg":
                bid = (qs.get("id") or [""])[0]
                fp = os.path.join(BELEG_DIR, bid)
                if not re.fullmatch(r"[\w-]{10,60}\.(jpg|png|webp)", bid) or not os.path.isfile(fp):
                    return self.send(404, {"fehler": "Beleg nicht gefunden"})
                with open(fp, "rb") as f:
                    return self.send(200, f.read(), {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}[bid.rsplit(".", 1)[1]])
            if u.path == "/api/urlaub/gpx":
                uid = (qs.get("id") or [""])[0]
                fp = os.path.join(GPX_DIR, uid + ".gpx")
                if not re.fullmatch(r"[\w-]{4,40}", uid) or not os.path.isfile(fp):
                    return self.send(404, {"fehler": "keine Route"})
                with open(fp, "rb") as f:
                    return self.send(200, f.read(), "application/gpx+xml")
            if u.path == "/api/ping":
                return self.send(200, {"ok": True, "version": VERSION})
            if u.path == "/api/config":
                return self.send(200, public_config(cfg))
            if u.path == "/api/state":
                return self.send(200, load_json(STATE_FILE, empty_state()))
            if u.path == "/api/wetter":
                c, k = standort(cfg, qs)
                return self.send(200, cached("wetter" + k, 900, lambda: fetch_weather(c), force))
            if u.path == "/api/warnungen":
                c, k = standort(cfg, qs)
                return self.send(200, cached("warn" + k, 600, lambda: fetch_warnings(c), force))
            if u.path == "/api/ort":
                c, k = standort(cfg, qs)
                if not k:
                    return self.send(400, {"fehler": "lat/lon fehlen"})
                return self.send(200, cached("ort" + k, 7 * 86400, lambda: ort_name(c["lat"], c["lon"]), False))
            if u.path == "/api/kalender":
                return self.send(200, cached("kal", 300, lambda: fetch_calendar(cfg), force))
            if u.path == "/api/kalender/bereich":
                von = dt.datetime.strptime(qs.get("von", [""])[0], "%Y-%m-%d")
                bis = dt.datetime.strptime(qs.get("bis", [""])[0], "%Y-%m-%d")
                if not (0 < (bis - von).days <= 120):
                    return self.send(400, {"fehler": "Zeitraum höchstens 120 Tage"})
                return self.send(200, cached(f"kalb-{von:%Y%m%d}-{bis:%Y%m%d}", 120, lambda: fetch_calendar(cfg, von, bis), force))
            if u.path == "/api/geburtstage":
                return self.send(200, cached("geb", 6 * 3600, lambda: fetch_birthdays(cfg), force))
            if u.path == "/api/sprit":
                c, k = standort(cfg, qs)
                land = re.sub(r"[^A-Z]", "", (qs.get("land", [""])[0] or "").upper())[:2]
                if c.get("unterwegs") and land and land != "DE":
                    return self.send(200, cached(f"sprit-{land}{k}", 600, lambda: fetch_fuel_ausland(c, land), force))
                return self.send(200, cached("sprit" + k, 600, lambda: fetch_fuel(c), force))
            if u.path == "/api/aktien":
                return self.send(200, cached("aktien", 55, lambda: fetch_stocks(cfg), force))
            if u.path == "/api/vorrat":
                return self.send(200, cached("vorrat", 120, fetch_vorrat, force))
            if u.path == "/api/blutdruck":
                return self.send(200, cached("blutdruck", 120, fetch_blutdruck, force))
            if u.path == "/api/radio/suche":
                term = (qs.get("q") or [""])[0].strip()
                return self.send(200, search_radio(term) if term else {"sender": []})
            return self.send(404, {"fehler": "nicht gefunden"})
        except urllib.error.HTTPError as e:
            msg = "Anmeldung fehlgeschlagen – Apple-ID oder app-spezifisches Passwort prüfen" if e.code == 401 else f"HTTP {e.code}"
            return self.send(502, {"fehler": msg})
        except Exception as e:
            return self.send(502, {"fehler": str(e)})

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        try:
            data = self.body()
            if u.path == "/api/state":
                ok, st = write_state(data)
                return self.send(200 if ok else 409, st)
            if u.path == "/api/push/subscribe":
                if not (isinstance(data, dict) and str(data.get("endpoint", "")).startswith("https://") and data.get("keys")):
                    return self.send(400, {"fehler": "ungültiges Abo"})
                with lock:
                    weg = {data["endpoint"], data.get("alt")}  # altes Abo vom selben Gerät mit entfernen
                    subs = [x for x in load_json(PUSH_FILE, []) if x.get("endpoint") not in weg]
                    subs.append({"endpoint": data["endpoint"], "keys": data["keys"]})
                    save_json(PUSH_FILE, subs, private=True)
                return self.send(200, {"geraete": len(subs)})
            if u.path == "/api/push/test":
                return self.send(200, {"gesendet": send_push("Dashboard", "Test: Push-Mitteilungen funktionieren.", "test")})
            if u.path == "/api/beleg":
                return self.send(200, beleg_speichern(data.get("bild")))
            if u.path == "/api/beleg-loeschen":
                bid = data.get("id") or ""
                if re.fullmatch(r"[\w-]{10,60}\.(jpg|png|webp)", bid):
                    try:
                        os.remove(os.path.join(BELEG_DIR, bid))
                    except OSError:
                        pass
                return self.send(200, {"ok": True})
            if u.path == "/api/urlaub/gpx":
                return self.send(200, gpx_speichern(data.get("id"), data.get("name"), data.get("text") or ""))
            if u.path == "/api/urlaub/gpx-loeschen":
                uid = data.get("id") or ""
                if re.fullmatch(r"[\w-]{4,40}", uid):
                    with lock:
                        r = load_json(ROUTEN_FILE, {})
                        r.pop(uid, None)
                        save_json(ROUTEN_FILE, r)
                    try:
                        os.remove(os.path.join(GPX_DIR, uid + ".gpx"))
                    except OSError:
                        pass
                return self.send(200, {"ok": True})
            if u.path == "/api/urlaub/pdf":
                return self.send(200, make_pdf(str(data.get("titel") or "Urlaub")[:120], data.get("abschnitte") or []), "application/pdf")
            if u.path == "/api/termin":
                return self.send(200, create_event(get_config(), data))
            if u.path == "/api/termin/aendern":
                return self.send(200, update_event(get_config(), data))
            if u.path == "/api/termin/loeschen":
                return self.send(200, delete_event(get_config(), data))
            if u.path == "/api/alamos/abgleich":
                st = sync_ics(get_config(), force=True)
                return self.send(200 if not st.get("fehler") else 502,
                                 public_config(get_config())["ics_status"] | {"fehler": st.get("fehler")})
            if u.path == "/api/config":
                with lock:
                    cfg = get_config()
                    for k, v in data.items():
                        if k not in DEFAULT_CONFIG:
                            continue
                        if k in SECRET_KEYS and not v:
                            continue  # leer = unveraendert lassen
                        cfg[k] = v
                    if data.get("apple_loeschen"):
                        cfg["apple_pw"] = ""
                    if data.get("ics_loeschen"):
                        cfg["ics_links"] = ""
                    save_json(CONFIG_FILE, cfg, private=True)
                cache.clear()
                return self.send(200, public_config(cfg))
            return self.send(404, {"fehler": "nicht gefunden"})
        except urllib.error.HTTPError as e:
            return self.send(502, {"fehler": "Apple-Anmeldung fehlgeschlagen" if e.code == 401 else f"HTTP {e.code} vom Kalender"})
        except Exception as e:
            return self.send(400, {"fehler": str(e)})


if __name__ == "__main__":
    os.makedirs(DATA_DIR, exist_ok=True)
    threading.Thread(target=sync_loop, daemon=True).start()
    threading.Thread(target=erinnerung_loop, daemon=True).start()
    threading.Thread(target=finanz_loop, daemon=True).start()
    print(f"Dashboard {VERSION} auf Port {PORT}, Daten in {DATA_DIR}", flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
