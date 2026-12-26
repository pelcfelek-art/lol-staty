"""Lokalna strona ze statystykami kont z League of Legends.

Uruchom start.bat (albo: python serwer.py) i wejdź na http://localhost:5177.
Potrzebny jest tylko Python, bez żadnych dodatkowych bibliotek.
"""

import json
import os
import re
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

FOLDER = Path(__file__).resolve().parent
STRONA = FOLDER / "strona"
DANE = Path(os.environ.get("LOL_DANE", FOLDER / "dane"))
PORT = int(os.environ.get("LOL_PORT", "5177"))
# Podmieniane tylko w testach, żeby nie pytać prawdziwego Riota.
RIOT_URL = os.environ.get("LOL_RIOT_URL", "https://{host}.api.riotgames.com")

GIER_NA_START = 200  # ile ostatnich gier pobrać na konto
GIER_WIECEJ = 200  # ile dokłada przycisk "Pobierz starsze"
CO_ILE_ODSWIEZAC = 15 * 60
ILE_SZCZEGOLOW = 1000  # ile starszych meczów uzupełnić o szczegóły w jednej rundzie

# serwer gry -> (klaster dla meczów, klaster dla kont)
SERWERY = {
    "eun1": ("europe", "europe"),
    "euw1": ("europe", "europe"),
    "tr1": ("europe", "europe"),
    "ru": ("europe", "europe"),
    "me1": ("europe", "europe"),
    "na1": ("americas", "americas"),
    "br1": ("americas", "americas"),
    "la1": ("americas", "americas"),
    "la2": ("americas", "americas"),
    "kr": ("asia", "asia"),
    "jp1": ("asia", "asia"),
    "oc1": ("sea", "asia"),
    "sg2": ("sea", "asia"),
    "tw2": ("sea", "asia"),
    "vn2": ("sea", "asia"),
}


# ---------------------------------------------------------------- baza danych

SCHEMAT = """
CREATE TABLE IF NOT EXISTS konta (
    id INTEGER PRIMARY KEY,
    nazwa TEXT NOT NULL,
    tag TEXT NOT NULL,
    serwer TEXT NOT NULL,
    puuid TEXT NOT NULL,
    ikona INTEGER,
    poziom INTEGER,
    rangi TEXT NOT NULL DEFAULT '[]',
    ile_gier INTEGER NOT NULL,
    odswiezone REAL,
    blad TEXT
);
CREATE TABLE IF NOT EXISTS gry (
    konto INTEGER NOT NULL REFERENCES konta(id) ON DELETE CASCADE,
    mecz TEXT NOT NULL,
    kolejka INTEGER NOT NULL,
    start INTEGER NOT NULL,
    czas INTEGER NOT NULL,
    postac INTEGER NOT NULL,
    wygrana INTEGER NOT NULL,
    remake INTEGER NOT NULL,
    k INTEGER NOT NULL,
    d INTEGER NOT NULL,
    a INTEGER NOT NULL,
    cs INTEGER NOT NULL,
    druzyna INTEGER NOT NULL,
    pozycja TEXT NOT NULL,
    PRIMARY KEY (konto, mecz)
);
CREATE TABLE IF NOT EXISTS pominiete (mecz TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS mecze (mecz TEXT PRIMARY KEY, dane TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS czeka (
    id INTEGER PRIMARY KEY,
    nazwa TEXT NOT NULL,
    tag TEXT NOT NULL,
    serwer TEXT NOT NULL,
    blad TEXT
);
"""


def baza():
    polaczenie = sqlite3.connect(DANE / "staty.db", timeout=30)
    polaczenie.row_factory = sqlite3.Row
    polaczenie.execute("PRAGMA foreign_keys = ON")
    return polaczenie


class Baza:
    """`with Baza() as b:` zapisuje zmiany i zawsze zamyka połączenie."""

    def __enter__(self):
        self.b = baza()
        return self.b

    def __exit__(self, typ, *_):
        try:
            if typ is None:
                self.b.commit()
        finally:
            self.b.close()


# ------------------------------------------------------------------- Riot API


class BladRiota(Exception):
    def __init__(self, kod, tekst=""):
        super().__init__(f"{kod} {tekst}".strip())
        self.kod = kod
        self.tekst = tekst


class Limiter:
    """Pilnuje limitów klucza: 20 zapytań/s i 100 zapytań/2 min na każdy host."""

    LIMITY = ((1.0, 20), (120.0, 100))

    def __init__(self):
        self.blokada = threading.Lock()
        self.historia = {}
        self.pauza = {}

    def _ile_czekac(self, host, rezerwa, teraz):
        czekaj = self.pauza.get(host, 0) - teraz
        historia = self.historia.setdefault(host, deque())
        while historia and historia[0] <= teraz - 121:
            historia.popleft()
        for okno, limit in self.LIMITY:
            limit -= rezerwa if limit > 50 else 2
            # Zapas 0,5 s, bo Riot liczy czas po swojej stronie.
            w_oknie = [t for t in historia if t > teraz - okno - 0.5]
            if len(w_oknie) >= limit:
                czekaj = max(czekaj, w_oknie[-limit] + okno + 0.5 - teraz)
        return czekaj

    def czekaj(self, host, rezerwa):
        while True:
            with self.blokada:
                teraz = time.monotonic()
                ile = self._ile_czekac(host, rezerwa, teraz)
                if ile <= 0:
                    self.historia[host].append(teraz)
                    return
            time.sleep(min(ile, 1.0))

    def wstrzymaj(self, host, sekundy):
        with self.blokada:
            self.pauza[host] = time.monotonic() + sekundy


class Riot:
    def __init__(self):
        self.plik = DANE / "klucz.txt"
        self.klucz = self.plik.read_text("utf-8").strip() if self.plik.exists() else ""
        self.stan = "ok" if self.klucz else "brak"  # brak / ok / zly
        self.limiter = Limiter()

    def ustaw_klucz(self, klucz):
        self.klucz = klucz
        self.stan = "ok"
        self.plik.write_text(klucz, "utf-8")

    def pobierz(self, host, sciezka, w_tle=False):
        """w_tle zostawia kilka zapytań wolnych na dodawanie kont ze strony."""
        if not self.klucz:
            raise BladRiota(401, "brak klucza")
        adres = RIOT_URL.format(host=host) + sciezka
        for proba in range(5):
            self.limiter.czekaj(host, rezerwa=12 if w_tle else 2)
            klucz = self.klucz
            zapytanie = urllib.request.Request(
                adres, headers={"X-Riot-Token": klucz, "User-Agent": "python-client/1.0"}
            )
            try:
                with urllib.request.urlopen(zapytanie, timeout=20) as odp:
                    return json.load(odp)
            except urllib.error.HTTPError as e:
                tresc = e.read(2000).decode("utf-8", "replace")
                if e.code == 429:
                    self.limiter.wstrzymaj(host, int(e.headers.get("Retry-After") or 10) + 1)
                    continue
                if e.code >= 500 and proba < 3:
                    time.sleep(1.5 * (proba + 1))
                    continue
                if e.code in (401, 403) and klucz == self.klucz:
                    self.stan = "zly"
                raise BladRiota(e.code, tresc) from None
            except (urllib.error.URLError, TimeoutError, ConnectionError, ValueError) as e:
                if proba < 3:
                    time.sleep(1.5 * (proba + 1))
                    continue
                raise BladRiota(0, str(e)) from None
        raise BladRiota(429, "Riot kazał poczekać")

    # --- konkretne zapytania

    def konto_po_nazwie(self, klaster, nazwa, tag, w_tle=False):
        n, t = urllib.parse.quote(nazwa, safe=""), urllib.parse.quote(tag, safe="")
        return self.pobierz(klaster, f"/riot/account/v1/accounts/by-riot-id/{n}/{t}", w_tle)

    def konto_po_puuid(self, klaster, puuid, w_tle=False):
        return self.pobierz(klaster, f"/riot/account/v1/accounts/by-puuid/{puuid}", w_tle)

    def serwer_konta(self, klaster, puuid):
        sciezka = f"/riot/account/v1/region/by-game/lol/by-puuid/{puuid}"
        return self.pobierz(klaster, sciezka)["region"].lower()

    def przywolywacz(self, serwer, puuid, w_tle=False):
        return self.pobierz(serwer, f"/lol/summoner/v4/summoners/by-puuid/{puuid}", w_tle)

    def rangi(self, serwer, puuid, w_tle=False):
        return self.pobierz(serwer, f"/lol/league/v4/entries/by-puuid/{puuid}", w_tle)

    def lista_meczow(self, klaster, puuid, start, ile):
        sciezka = f"/lol/match/v5/matches/by-puuid/{puuid}/ids?start={start}&count={ile}"
        return self.pobierz(klaster, sciezka, True)

    def mecz(self, klaster, mecz):
        return self.pobierz(klaster, f"/lol/match/v5/matches/{mecz}", True)


def opis_bledu(e):
    return {
        0: "Nie udało się połączyć z Riotem. Sprawdź internet.",
        401: "Klucz Riot API nie działa. Wklej nowy.",
        403: "Klucz Riot API wygasł albo jest zły. Wklej nowy.",
        429: "Za dużo zapytań do Riota. Spróbuj za dwie minuty.",
    }.get(e.kod, f"Riot odpowiedział błędem {e.kod}. Spróbuj później.")


# ---------------------------------------------------------- pobieranie w tle


def wiersz_gry(konto_id, mecz_id, info, gracz):
    czas = info.get("gameDuration", 0)
    if "gameEndTimestamp" not in info:  # stare mecze mają czas w milisekundach
        czas //= 1000
    arena = info.get("gameMode") == "CHERRY"
    przerwany = str(info.get("endOfGameResult", "")).startswith("Abort")
    return (
        konto_id,
        mecz_id,
        info.get("queueId", 0),
        info.get("gameStartTimestamp") or info.get("gameCreation", 0),
        czas,
        gracz.get("championId", 0),
        int(bool(gracz.get("win"))),
        int(bool(gracz.get("gameEndedInEarlySurrender")) or przerwany),
        gracz.get("kills", 0),
        gracz.get("deaths", 0),
        gracz.get("assists", 0),
        gracz.get("totalMinionsKilled", 0) + gracz.get("neutralMinionsKilled", 0),
        gracz.get("playerSubteamId" if arena else "teamId", 0) or 0,
        gracz.get("teamPosition") or "",
    )


def szczegoly(info):
    """Cały mecz do podglądu na stronie: obie drużyny, runy, czary i przedmioty."""
    arena = info.get("gameMode") == "CHERRY"
    gracze = []
    for g in info["participants"]:
        perki = g.get("perks") or {}
        odlamki = perki.get("statPerks") or {}
        runy = [
            [s.get("style", 0), *(w.get("perk", 0) for w in s.get("selections", []))]
            for s in perki.get("styles", [])
        ]
        gracze.append(
            {
                "druzyna": g.get("playerSubteamId" if arena else "teamId", 0) or 0,
                "miejsce": (g.get("subteamPlacement") or 0) if arena else 0,
                "wygrana": bool(g.get("win")),
                "nazwa": g.get("riotIdGameName") or g.get("summonerName") or "",
                "postac": g.get("championId", 0),
                "poziom": g.get("champLevel", 0),
                "k": g.get("kills", 0),
                "d": g.get("deaths", 0),
                "a": g.get("assists", 0),
                "cs": g.get("totalMinionsKilled", 0) + g.get("neutralMinionsKilled", 0),
                "zloto": g.get("goldEarned", 0),
                "obrazenia": g.get("totalDamageDealtToChampions", 0),
                "czary": [g.get("summoner1Id", 0), g.get("summoner2Id", 0)],
                "przedmioty": [g.get(f"item{i}", 0) for i in range(6)],
                "totem": g.get("item6", 0),
                "zRoli": g.get("roleBoundItem") or 0,
                # [styl, runa, runa...] dla głównej i pobocznej ścieżki; w Arenie run nie ma
                "runy": [r for r in runy if r[0]],
                "odlamki": [odlamki.get(p, 0) for p in ("offense", "flex", "defense")],
                "augmenty": [a for i in range(1, 7) if (a := g.get(f"playerAugment{i}"))],
            }
        )
    druzyny = []
    for d in [] if arena else info.get("teams", []):
        cele = d.get("objectives") or {}
        ile = [cele.get(c, {}).get("kills", 0) for c in ("tower", "dragon", "baron")]
        druzyny.append([d.get("teamId", 0), *ile])
    wersja = ".".join(str(info.get("gameVersion", "")).split(".")[:2])
    return {"wersja": wersja, "arena": arena, "druzyny": druzyny, "gracze": gracze}


def zapisz_szczegoly(b, mecz_id, info):
    dane = json.dumps(info and szczegoly(info), ensure_ascii=False, separators=(",", ":"))
    b.execute("INSERT OR REPLACE INTO mecze VALUES (?,?)", (mecz_id, dane))


class Pobieranie(threading.Thread):
    def __init__(self, riot):
        super().__init__(daemon=True)
        self.riot = riot
        self.pobudka = threading.Event()
        self.pracuje = False
        self.zrobione = 0
        self.wszystkie = 0
        self.wersja = 1  # rośnie po każdej zmianie danych, strona wie kiedy odświeżyć

    def zmiana(self):
        self.wersja += 1

    def run(self):
        while True:
            self.pobudka.clear()
            if self.riot.stan == "ok":
                self.pracuje = True
                self.zrobione = self.wszystkie = 0
                try:
                    self.runda()
                except Exception as e:  # wątek ma przeżyć każdy pojedynczy błąd
                    print("Błąd pobierania:", repr(e), file=sys.stderr)
                finally:
                    self.pracuje = False
                    self.zmiana()
            self.pobudka.wait(CO_ILE_ODSWIEZAC)

    def runda(self):
        self.dodaj_czekajace()
        if self.riot.stan != "ok":
            return
        with Baza() as b:
            konta = [dict(w) for w in b.execute("SELECT * FROM konta ORDER BY id")]
        kolejki = []
        for konto in konta:
            blad = None
            try:
                self.odswiez_profil(konto)
                brakuje = self.brakujace(konto)
                kolejki.append((konto, deque(brakuje)))
                self.wszystkie += len(brakuje)
            except BladRiota as e:
                blad = opis_bledu(e)
                if e.kod == 404:
                    blad = "Riot nie znajduje już tego konta. Usuń je i dodaj pod nową nazwą."
            with Baza() as b:
                b.execute(
                    "UPDATE konta SET blad = ?, odswiezone = ? WHERE id = ?",
                    (blad, konto["odswiezone"] if blad else time.time(), konto["id"]),
                )
            self.zmiana()
            if self.riot.stan != "ok":
                return

        # Po jednym meczu z każdego konta na zmianę, żeby wszystkie rosły równo.
        while any(k for _, k in kolejki):
            for konto, kolejka in kolejki:
                if not kolejka:
                    continue
                if self.pobudka.is_set():  # doszło konto albo nowy klucz: licz od nowa
                    return
                try:
                    self.zapisz_mecz(konto, kolejka.popleft())
                except BladRiota:
                    if self.riot.stan != "ok":
                        return
                self.zrobione += 1
        self.uzupelnij_szczegoly()

    def uzupelnij_szczegoly(self):
        """Dociąga całe mecze do gier zapisanych, zanim strona je pokazywała."""
        with Baza() as b:
            brakuje = b.execute(
                "SELECT mecz FROM gry WHERE mecz NOT IN (SELECT mecz FROM mecze)"
                " GROUP BY mecz ORDER BY MAX(start) DESC LIMIT ?",
                (ILE_SZCZEGOLOW,),
            ).fetchall()
        self.wszystkie += len(brakuje)
        for (mecz_id,) in brakuje:
            if self.pobudka.is_set():
                return
            klaster = SERWERY[mecz_id.split("_")[0].lower()][0]
            try:
                info = self.riot.mecz(klaster, mecz_id)["info"]
            except BladRiota as e:
                if self.riot.stan != "ok":
                    return
                if e.kod != 404:
                    continue
                info = None  # Riot już go nie ma, więc nie pytamy drugi raz
            with Baza() as b:
                zapisz_szczegoly(b, mecz_id, info)
            self.zrobione += 1

    def dodaj_czekajace(self):
        """Konta wpisane bez działającego klucza dodajemy, gdy klucz się pojawi."""
        with Baza() as b:
            czekajace = [dict(w) for w in b.execute("SELECT * FROM czeka ORDER BY id")]
        for c in czekajace:
            blad = None
            try:
                wstaw_konto(self.riot, c["nazwa"], c["tag"], c["serwer"])
            except Odmowa as e:
                blad = str(e)
            except BladRiota as e:
                if self.riot.stan != "ok":
                    return
                blad = opis_bledu(e)
            with Baza() as b:
                if blad:
                    b.execute("UPDATE czeka SET blad = ? WHERE id = ?", (blad, c["id"]))
                else:
                    b.execute("DELETE FROM czeka WHERE id = ?", (c["id"],))
            self.zmiana()

    def odswiez_profil(self, konto):
        klaster = SERWERY[konto["serwer"]][1]
        try:
            dane = self.riot.konto_po_puuid(klaster, konto["puuid"], True)
        except BladRiota as e:
            if e.kod != 400:
                raise
            # puuid jest inny dla każdego klucza, więc po zmianie klucza szukamy od nowa.
            dane = self.riot.konto_po_nazwie(klaster, konto["nazwa"], konto["tag"], True)
        konto["puuid"] = dane["puuid"]
        profil = self.riot.przywolywacz(konto["serwer"], konto["puuid"], True)
        rangi = [
            {
                "kolejka": r["queueType"],
                "tier": r["tier"],
                "dywizja": r["rank"],
                "lp": r["leaguePoints"],
                "w": r["wins"],
                "l": r["losses"],
            }
            for r in self.riot.rangi(konto["serwer"], konto["puuid"], True)
            if r.get("tier")
        ]
        with Baza() as b:
            b.execute(
                "UPDATE konta SET nazwa=?, tag=?, puuid=?, ikona=?, poziom=?, rangi=? WHERE id=?",
                (
                    dane.get("gameName") or konto["nazwa"],
                    dane.get("tagLine") or konto["tag"],
                    konto["puuid"],
                    profil.get("profileIconId"),
                    profil.get("summonerLevel"),
                    json.dumps(rangi),
                    konto["id"],
                ),
            )

    def brakujace(self, konto):
        klaster = SERWERY[konto["serwer"]][0]
        ids = []
        while len(ids) < konto["ile_gier"]:
            ile = min(100, konto["ile_gier"] - len(ids))
            strona = self.riot.lista_meczow(klaster, konto["puuid"], len(ids), ile)
            ids += strona
            if len(strona) < ile:
                break
        with Baza() as b:
            mamy = {w[0] for w in b.execute("SELECT mecz FROM gry WHERE konto=?", (konto["id"],))}
            mamy |= {w[0] for w in b.execute("SELECT mecz FROM pominiete")}
        return [m for m in ids if m not in mamy]

    def zapisz_mecz(self, konto, mecz_id):
        with Baza() as b:
            jest = b.execute(
                "SELECT 1 FROM gry WHERE konto=? AND mecz=?", (konto["id"], mecz_id)
            ).fetchone()
        if jest:  # już zapisany przy okazji innego naszego konta z tego samego meczu
            return
        try:
            info = self.riot.mecz(SERWERY[konto["serwer"]][0], mecz_id)["info"]
        except BladRiota as e:
            if e.kod == 404:
                with Baza() as b:
                    b.execute("INSERT OR IGNORE INTO pominiete VALUES (?)", (mecz_id,))
            raise
        with Baza() as b:
            # Customy, practice tool i tutoriale nie liczą się do statystyk.
            if info.get("queueId", 0) in (0, 2000, 2010, 2020):
                b.execute("INSERT OR IGNORE INTO pominiete VALUES (?)", (mecz_id,))
                return
            nasze = {w["puuid"]: w["id"] for w in b.execute("SELECT id, puuid FROM konta")}
            zapisz_szczegoly(b, mecz_id, info)
            for gracz in info["participants"]:
                konto_id = nasze.get(gracz.get("puuid"))
                if konto_id:
                    b.execute(
                        f"INSERT OR IGNORE INTO gry VALUES ({','.join('?' * 14)})",
                        wiersz_gry(konto_id, mecz_id, info, gracz),
                    )
        self.zmiana()


# --------------------------------------------------------------- akcje strony


class Odmowa(Exception):
    """Błąd do pokazania na stronie."""


def dane_strony():
    with Baza() as b:
        konta = [
            {
                "id": w["id"],
                "nazwa": w["nazwa"],
                "tag": w["tag"],
                "serwer": w["serwer"],
                "ikona": w["ikona"],
                "poziom": w["poziom"],
                "rangi": json.loads(w["rangi"]),
                "ileGier": w["ile_gier"],
                "odswiezone": w["odswiezone"],
                "blad": w["blad"],
            }
            for w in b.execute("SELECT * FROM konta ORDER BY id")
        ]
        gry = [list(w) for w in b.execute("SELECT * FROM gry ORDER BY start DESC")]
        czeka = [dict(w) for w in b.execute("SELECT * FROM czeka ORDER BY id")]
    return {"konta": konta, "gry": gry, "czeka": czeka}


def caly_mecz(mecz_id):
    with Baza() as b:
        w = b.execute("SELECT dane FROM mecze WHERE mecz = ?", (mecz_id,)).fetchone()
    return w and w["dane"].encode("utf-8")


def strona_dla_gosci(tryb):
    """index.html bez okna z kluczem i kontami, do wrzucenia do internetu."""
    html = (STRONA / "index.html").read_text("utf-8")
    html, ile = re.subn(r"\s*<!-- tylko lokalnie -->.*?<!-- /tylko lokalnie -->", "", html, flags=re.S)
    html = html.replace('<html lang="pl">', f'<html lang="pl" data-statyczna="{tryb}">')
    html = html.replace('<a class="znak" href="./">Nasze konta</a>', '<span class="znak">Nasze konta</span>')
    zakazane = ("RGAPI", 'href="./"', "tylko lokalnie", 'type="password"')
    if ile != 3 or "data-statyczna" not in html or any(z in html for z in zakazane):
        raise SystemExit("index.html się zmienił i nie umiem wyciąć z niego ustawień.")
    return html


def dodaj_konto(riot, pobieranie, cialo):
    riot_id = str(cialo.get("riotId", "")).strip()
    nazwa, znak, tag = (c.strip() for c in riot_id.rpartition("#"))
    if not (nazwa and znak and tag):
        raise Odmowa("Wpisz pełny Riot ID z tagiem, na przykład Nick#EUNE.")
    serwer = str(cialo.get("serwer") or "")
    if serwer and serwer not in SERWERY:
        raise Odmowa("Nie znam takiego serwera.")
    if riot.stan == "ok":
        try:
            wstaw_konto(riot, nazwa, tag, serwer)
        except BladRiota:
            if riot.stan == "ok":
                raise
    if riot.stan != "ok":
        do_poczekalni(nazwa, tag, serwer)
    pobieranie.zmiana()
    pobieranie.pobudka.set()


def ta_sama_nazwa(wiersz, nazwa, tag):
    return (wiersz["nazwa"].lower(), wiersz["tag"].lower()) == (nazwa.lower(), tag.lower())


def do_poczekalni(nazwa, tag, serwer):
    with Baza() as b:
        for tabela in ("konta", "czeka"):
            for w in b.execute(f"SELECT nazwa, tag FROM {tabela}"):
                if ta_sama_nazwa(w, nazwa, tag):
                    raise Odmowa("To konto jest już na liście.")
        b.execute("INSERT INTO czeka (nazwa, tag, serwer) VALUES (?,?,?)", (nazwa, tag, serwer))


def wstaw_konto(riot, nazwa, tag, serwer):
    klaster = SERWERY[serwer][1] if serwer else "europe"
    try:
        dane = riot.konto_po_nazwie(klaster, nazwa, tag)
    except BladRiota as e:
        if e.kod == 404:
            raise Odmowa(f"Nie ma konta {nazwa}#{tag}. Sprawdź pisownię i tag.") from None
        raise
    puuid = dane["puuid"]
    if not serwer:
        try:
            serwer = riot.serwer_konta(klaster, puuid)
        except BladRiota as e:
            if e.kod not in (400, 404):
                raise
        if serwer not in SERWERY:
            raise Odmowa("Nie udało się wykryć serwera tego konta. Wybierz go z listy.")
    try:
        profil = riot.przywolywacz(serwer, puuid)
    except BladRiota as e:
        if e.kod == 404:
            raise Odmowa("To konto nie gra na tym serwerze. Wybierz inny.") from None
        raise
    nazwa, tag = dane.get("gameName") or nazwa, dane.get("tagLine") or tag
    with Baza() as b:
        for w in b.execute("SELECT nazwa, tag, puuid FROM konta"):
            if w["puuid"] == puuid or ta_sama_nazwa(w, nazwa, tag):
                raise Odmowa("To konto jest już na liście.")
        b.execute(
            "INSERT INTO konta (nazwa, tag, serwer, puuid, ikona, poziom, ile_gier)"
            " VALUES (?,?,?,?,?,?,?)",
            (
                nazwa,
                tag,
                serwer,
                puuid,
                profil.get("profileIconId"),
                profil.get("summonerLevel"),
                GIER_NA_START,
            ),
        )


def usun_konto(riot, pobieranie, cialo):
    tabela = "czeka" if cialo.get("czeka") else "konta"
    with Baza() as b:
        b.execute(f"DELETE FROM {tabela} WHERE id = ?", (int(cialo["id"]),))
        b.execute("DELETE FROM mecze WHERE mecz NOT IN (SELECT mecz FROM gry)")
    pobieranie.zmiana()
    pobieranie.pobudka.set()


def zapisz_klucz(riot, pobieranie, cialo):
    klucz = str(cialo.get("klucz", "")).strip()
    if not klucz.startswith("RGAPI-") or not klucz.isascii() or len(klucz) > 100:
        raise Odmowa("Klucz Riota zaczyna się od RGAPI-. Skopiuj go w całości.")
    riot.ustaw_klucz(klucz)
    pobieranie.pobudka.set()


def odswiez(riot, pobieranie, cialo):
    pobieranie.pobudka.set()


def starsze(riot, pobieranie, cialo):
    with Baza() as b:
        b.execute("UPDATE konta SET ile_gier = ile_gier + ?", (GIER_WIECEJ,))
    pobieranie.zmiana()
    pobieranie.pobudka.set()


AKCJE = {
    "/api/konto": dodaj_konto,
    "/api/usun": usun_konto,
    "/api/klucz": zapisz_klucz,
    "/api/odswiez": odswiez,
    "/api/starsze": starsze,
}
PLIKI = {
    "/": ("index.html", "text/html"),
    "/styl.css": ("styl.css", "text/css"),
    "/app.js": ("app.js", "text/javascript"),
    "/przyklad.js": ("przyklad.js", "text/javascript"),
}


class Obsluga(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    riot = None
    pobieranie = None

    def log_message(self, *_):
        pass

    def wyslij(self, kod, tresc, typ="application/json"):
        if not isinstance(tresc, bytes):
            tresc = json.dumps(tresc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(kod)
        self.send_header("Content-Type", f"{typ}; charset=utf-8")
        self.send_header("Content-Length", str(len(tresc)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(tresc)

    def swoj(self):
        """Tylko ta strona może gadać z serwerem, nie inne otwarte w przeglądarce."""
        hosty = {f"localhost:{PORT}", f"127.0.0.1:{PORT}"}
        if self.headers.get("Host") not in hosty:
            return False
        skad = self.headers.get("Origin")
        return skad is None or skad in {f"http://{h}" for h in hosty}

    def do_GET(self):
        sciezka = urllib.parse.urlsplit(self.path).path
        if not self.swoj():
            self.wyslij(403, {"blad": "Zły adres."})
        elif sciezka in PLIKI:
            nazwa, typ = PLIKI[sciezka]
            self.wyslij(200, (STRONA / nazwa).read_bytes(), typ)
        elif sciezka == "/api/stan":
            p = self.pobieranie
            self.wyslij(
                200,
                {
                    "klucz": self.riot.stan,
                    "pracuje": p.pracuje or p.pobudka.is_set(),
                    "zrobione": p.zrobione,
                    "wszystkie": p.wszystkie,
                    "wersja": p.wersja,
                },
            )
        elif sciezka == "/api/dane":
            self.wyslij(200, dane_strony())
        elif sciezka.startswith("/api/mecz/") and (m := caly_mecz(sciezka[10:])):
            self.wyslij(200, m)
        else:
            self.wyslij(404, {"blad": "Nie ma takiej strony."})

    def do_POST(self):
        dlugosc = int(self.headers.get("Content-Length") or 0)
        if dlugosc > 10_000:
            self.close_connection = True
            return self.wyslij(413, {"blad": "Za duże zapytanie."})
        surowe = self.rfile.read(dlugosc)
        typ = (self.headers.get("Content-Type") or "").split(";")[0]
        akcja = AKCJE.get(self.path)
        if not self.swoj() or typ != "application/json":
            return self.wyslij(403, {"blad": "Zły adres."})
        if not akcja:
            return self.wyslij(404, {"blad": "Nie ma takiej akcji."})
        try:
            akcja(self.riot, self.pobieranie, json.loads(surowe or b"{}"))
            self.wyslij(200, {"ok": True})
        except Odmowa as e:
            self.wyslij(400, {"blad": str(e)})
        except BladRiota as e:
            self.wyslij(502, {"blad": opis_bledu(e)})
        except (ValueError, KeyError, TypeError, AttributeError):
            self.wyslij(400, {"blad": "Nie rozumiem tego zapytania."})


class Serwer(ThreadingHTTPServer):
    daemon_threads = True
    # Na Windowsie domyślne ustawienie pozwala odpalić dwa serwery na jednym porcie.
    allow_reuse_address = os.name != "nt"


def main():
    adres = f"http://localhost:{PORT}"
    otworz = "--bez-przegladarki" not in sys.argv
    try:
        serwer = Serwer(("127.0.0.1", PORT), Obsluga)
    except OSError:
        print(f"Strona chyba już działa: {adres}")
        if otworz:
            webbrowser.open(adres)
        return
    DANE.mkdir(parents=True, exist_ok=True)
    with Baza() as b:
        b.executescript(SCHEMAT)
    Obsluga.riot = Riot()
    Obsluga.pobieranie = Pobieranie(Obsluga.riot)
    Obsluga.pobieranie.start()
    print(f"Strona działa: {adres}\nZostaw to okno otwarte. Zamknięcie okna wyłącza stronę.")
    if otworz:
        webbrowser.open(adres)
    try:
        serwer.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
