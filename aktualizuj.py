"""Dociąga nowe gry kont z konta.json i składa gotową stronę w folderze _site.

Odpala to GitHub Actions co kwadrans (.github/workflows/strona.yml).
Klucz Riot API bierze ze zmiennej RIOT_KLUCZ, czyli z sekretu repozytorium.
"""

import hashlib
import json
import os
import shutil
import tempfile
import time
from pathlib import Path

FOLDER = Path(__file__).resolve().parent
PLIK_DANYCH = FOLDER / "dane.json"
MECZE = FOLDER / "mecze"  # jeden plik na mecz, strona wczytuje go po kliknięciu
SITE = FOLDER / "_site"
DOBA = 24 * 60 * 60 * 1000

# serwer.py trzyma dane w bazie; tutaj baza jest tymczasowa, a trwały jest dane.json.
os.environ["LOL_DANE"] = tempfile.mkdtemp(prefix="lol-")
import serwer  # noqa: E402

# Starsze mecze uzupełniamy partiami, żeby nowe gry nie czekały na koniec.
serwer.ILE_SZCZEGOLOW = 250


def wczytaj():
    if not PLIK_DANYCH.exists():
        return {"odswiezone": None, "pominiete": [], "konta": [], "gry": []}
    return json.loads(PLIK_DANYCH.read_text("utf-8"))


def zapisz(plik, dane):
    """Jedna gra w linii, żeby kolejne zmiany w repozytorium były małe."""

    def lista(wiersze):
        return ",\n".join(
            json.dumps(w, ensure_ascii=False, separators=(",", ":")) for w in wiersze
        )

    plik.write_text(
        f'{{"odswiezone":{json.dumps(dane["odswiezone"])},\n'
        f'"pominiete":{json.dumps(dane["pominiete"])},\n'
        f'"konta":[\n{lista(dane["konta"])}\n],\n"gry":[\n{lista(dane["gry"])}\n]}}\n',
        "utf-8",
    )


def do_bazy(dane, wpisy):
    """Wkłada zapisane konta i gry do bazy, bez kont usuniętych z konta.json."""
    zostaja = [k for k in dane["konta"] if k["wpis"] in wpisy]
    with serwer.Baza() as b:
        b.executescript(serwer.SCHEMAT)
        for k in zostaja:
            b.execute(
                "INSERT INTO konta (id, nazwa, tag, serwer, puuid, ikona, poziom, rangi, ile_gier)"
                " VALUES (?,?,?,?,?,?,?,?,?)",
                (
                    k["id"],
                    k["nazwa"],
                    k["tag"],
                    k["serwer"],
                    k["puuid"],
                    k["ikona"],
                    k["poziom"],
                    json.dumps(k["rangi"]),
                    k["ileGier"],
                ),
            )
        ids = {k["id"] for k in zostaja}
        b.executemany(
            f"INSERT INTO gry VALUES ({','.join('?' * 14)})",
            [g for g in dane["gry"] if g[0] in ids],
        )
        b.executemany("INSERT INTO pominiete VALUES (?)", [(m,) for m in dane["pominiete"]])
        for mecz in {g[1] for g in dane["gry"] if g[0] in ids}:
            plik = MECZE / f"{mecz}.json"
            if plik.exists():
                b.execute("INSERT INTO mecze VALUES (?,?)", (mecz, plik.read_text("utf-8")))
    return {k["id"]: k["wpis"] for k in zostaja}


def pobierz(riot, wpisy, wpis_konta):
    """Zwraca True, jeśli udało się odświeżyć chociaż jedno konto."""
    for wpis in wpisy:
        if wpis in wpis_konta.values():
            continue
        nazwa, _, tag = wpis.rpartition("#")
        try:
            serwer.wstaw_konto(riot, nazwa.strip(), tag.strip(), "")
        except serwer.Odmowa as e:
            print(f"::warning::{wpis}: {e}")
            continue
        except serwer.BladRiota as e:
            print(f"::warning::{wpis}: {serwer.opis_bledu(e)}")
            if riot.stan != "ok":
                return False
            continue
        with serwer.Baza() as b:
            wpis_konta[b.execute("SELECT MAX(id) FROM konta").fetchone()[0]] = wpis

    pobieranie = serwer.Pobieranie(riot)
    pobieranie.runda()
    print(f"Sprawdzone gry: {pobieranie.zrobione} z {pobieranie.wszystkie}")
    with serwer.Baza() as b:
        konta = b.execute("SELECT nazwa, tag, blad FROM konta").fetchall()
    for k in konta:
        if k["blad"]:
            print(f"::warning::{k['nazwa']}#{k['tag']}: {k['blad']}")
    return riot.stan == "ok" and any(not k["blad"] for k in konta)


def z_bazy(wpis_konta):
    dane = serwer.dane_strony()
    with serwer.Baza() as b:
        puuid = dict(tuple(w) for w in b.execute("SELECT id, puuid FROM konta"))
        pominiete = [w[0] for w in b.execute("SELECT mecz FROM pominiete ORDER BY mecz")]
    for k in dane["konta"]:
        del k["odswiezone"], k["blad"]
        k["puuid"] = puuid[k["id"]]
        k["wpis"] = wpis_konta[k["id"]]
    # Stała kolejność (najnowsze, potem mecz i konto), żeby nie robić pustych zmian.
    gry = sorted(dane["gry"], key=lambda g: (-g[3], g[1], g[0]))
    return {"pominiete": pominiete, "konta": dane["konta"], "gry": gry}


def zapisz_mecze():
    """Dopisuje pliki nowych meczów i kasuje te, których gier już nie ma na stronie."""
    MECZE.mkdir(exist_ok=True)
    with serwer.Baza() as b:
        mecze = dict(tuple(w) for w in b.execute("SELECT mecz, dane FROM mecze"))
        ile = b.execute("SELECT COUNT(DISTINCT mecz) FROM gry").fetchone()[0]
    for plik in MECZE.glob("*.json"):
        if plik.stem not in mecze:
            plik.unlink()
    for mecz, dane in mecze.items():
        plik = MECZE / f"{mecz}.json"
        if not plik.exists():
            plik.write_text(dane, "utf-8")
    print(f"Całe mecze: {len(mecze)} z {ile}")


def zbuduj_strone(dane):
    shutil.rmtree(SITE, ignore_errors=True)
    SITE.mkdir()
    html = serwer.strona_dla_gosci("github")
    # Wersja w adresie, żeby przeglądarka nie łączyła starego układu z nowym kodem.
    for plik in ("styl.css", "app.js"):
        shutil.copy(FOLDER / "strona" / plik, SITE)
        wersja = hashlib.sha256((SITE / plik).read_bytes()).hexdigest()[:8]
        if html.count(f'"{plik}"') != 1:
            raise SystemExit(f"index.html nie wczytuje {plik} tak, jak się spodziewam.")
        html = html.replace(f'"{plik}"', f'"{plik}?v={wersja}"')
    html = html.replace("<title>", '<meta name="robots" content="noindex">\n<title>', 1)
    (SITE / "index.html").write_text(html, "utf-8")
    zapisz(SITE / "dane.json", dane)
    shutil.copytree(MECZE, SITE / "mecze")


def main():
    wpisy = json.loads((FOLDER / "konta.json").read_text("utf-8"))
    stare = wczytaj()
    teraz = int(time.time() * 1000)
    riot = serwer.Riot()
    klucz = os.environ.get("RIOT_KLUCZ", "").strip()
    if klucz:
        riot.klucz, riot.stan = klucz, "ok"

    wpis_konta = do_bazy(stare, wpisy)
    if klucz:
        udane = pobierz(riot, wpisy, wpis_konta)
    else:
        udane = False
        print("::warning::Brakuje sekretu RIOT_KLUCZ, strona pokaże ostatnio zapisane gry.")

    nowe = z_bazy(wpis_konta)
    zmiana = any(nowe[k] != stare[k] for k in nowe)
    dawno = teraz - (stare["odswiezone"] or 0) > DOBA
    odswiezone = teraz if udane else stare["odswiezone"]
    if zmiana or (udane and dawno):
        zapisz(PLIK_DANYCH, {"odswiezone": odswiezone, **nowe})
    zapisz_mecze()
    zbuduj_strone({"odswiezone": odswiezone, **nowe})
    print(f"Konta: {len(nowe['konta'])}, gry: {len(nowe['gry'])}, odświeżono: {udane}")


if __name__ == "__main__":
    main()
