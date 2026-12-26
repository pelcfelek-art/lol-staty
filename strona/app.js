const $ = (s) => document.querySelector(s);
// Wersja dla gości: dane z pliku dane.json, bez serwera i bez ustawień.
const STATYCZNA = document.documentElement.hasAttribute('data-statyczna');
// Na claude.ai (publikuj.py) obrazki też leżą obok, bo nie wolno tam wczytywać ich z serwerów Riota.
// Na GitHubie (aktualizuj.py) obrazki idą od Riota, a dane.json zmienia się co godzinę.
const OBRAZKI_OBOK = document.documentElement.dataset.statyczna === 'obrazki';
const PRZYKLAD = new URLSearchParams(location.search).has('przyklad');

const KOLEJKI = {
  solo: { nazwa: 'Solo/Duo', id: [420] },
  flex: { nazwa: 'Flex', id: [440] },
  normal: { nazwa: 'Normale', id: [400, 430, 480, 490] },
  clash: { nazwa: 'Clash', id: [700, 720] },
  aram: { nazwa: 'ARAM', id: [450, 2400] },
  arena: { nazwa: 'Arena', id: [1700, 1710, 1750] },
};
const NAZWA_KOLEJKI = {
  400: 'Draft', 420: 'Solo/Duo', 430: 'Blind', 440: 'Flex', 450: 'ARAM', 480: 'Swiftplay', 490: 'Quickplay',
  700: 'Clash', 720: 'ARAM Clash', 900: 'ARURF', 1700: 'Arena', 1710: 'Arena', 1750: 'Arena', 1900: 'URF',
  2300: 'Brawl', 2400: 'ARAM: Mayhem',
};
const SERWER = {
  eun1: 'EUNE', euw1: 'EUW', na1: 'NA', tr1: 'TR', ru: 'RU', me1: 'ME', kr: 'KR', jp1: 'JP',
  br1: 'BR', la1: 'LAN', la2: 'LAS', oc1: 'OCE', sg2: 'SEA', tw2: 'TW', vn2: 'VN',
};
const TIERY = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
const TIER_PL = ['Żelazo', 'Brąz', 'Srebro', 'Złoto', 'Platyna', 'Szmaragd', 'Diament', 'Mistrz', 'Arcymistrz', 'Pretendent'];
const DYWIZJE = ['IV', 'III', 'II', 'I'];
const POLA = ['konto', 'mecz', 'kolejka', 'start', 'czas', 'postac', 'wygrana', 'remake', 'k', 'd', 'a', 'cs', 'druzyna', 'pozycja', 'caly'];
const MIN_GIER_WR = 5;
/** Podgląd całego meczu działa tam, gdzie są pobrane mecze i obrazki Riota. */
const MECZE = !PRZYKLAD && !OBRAZKI_OBOK;
const ODLAMKI = {
  5001: ['Zdrowie na poziom', 'HealthScaling'], 5005: ['Prędkość ataku', 'AttackSpeed'],
  5007: ['Przyspieszenie umiejętności', 'CDRScaling'], 5008: ['Siła adaptacyjna', 'AdaptiveForce'],
  5010: ['Prędkość ruchu', 'MovementSpeed'], 5011: ['Zdrowie', 'HealthPlus'], 5013: ['Nieustępliwość', 'Tenacity'],
};
const ILE_POSTACI = 12;

const S = {
  konta: [], czeka: [], gry: [], stan: { klucz: 'ok' }, wersja: 0, wczytane: false,
  postacie: {}, wersjaGry: '', splashe: null,
  fKonta: new Set(), fKolejka: 'wszystko', fOkres: 0,
  sort: 'gry', szukaj: '', ilePostaci: ILE_POSTACI, ileGier: 20, nowina: '',
};

/* ---------- drobne funkcje ---------- */

const esc = (t) => String(t).replace(/[&<>"']/g, (z) => `&#${z.charCodeAt(0)};`);
const liczba = (x, m = 0) => x.toLocaleString('pl-PL', { minimumFractionDigits: m, maximumFractionDigits: m });
const procent = (x) => `${Math.round(x * 100)}%`;
function odmiana(n, jedna, dwie, piec) {
  if (n === 1) return jedna;
  const j = n % 10, d = n % 100;
  return j >= 2 && j <= 4 && (d < 12 || d > 14) ? dwie : piec;
}
const ileGier = (n) => `${liczba(n)} ${odmiana(n, 'gra', 'gry', 'gier')}`;

function podsumuj(gry) {
  const s = { n: 0, w: 0, l: 0, k: 0, d: 0, a: 0, czas: 0, cs: 0, csCzas: 0 };
  for (const g of gry) {
    if (g.remake) continue;
    s.n++;
    g.wygrana ? s.w++ : s.l++;
    s.k += g.k; s.d += g.d; s.a += g.a; s.czas += g.czas;
    if (g.pozycja) { s.cs += g.cs; s.csCzas += g.czas; } // CS ma sens tylko na Rifcie
  }
  s.wr = s.n ? s.w / s.n : 0;
  s.kda = (s.k + s.a) / Math.max(1, s.d);
  s.csMin = s.csCzas ? s.cs / (s.csCzas / 60) : null;
  return s;
}

function grupuj(lista, klucz) {
  const m = new Map();
  for (const x of lista) {
    const k = klucz(x);
    m.has(k) ? m.get(k).push(x) : m.set(k, [x]);
  }
  return m;
}

const konto = (id) => S.konta.find((k) => k.id === id);
const postac = (id) => S.postacie[id] || { id: '', nazwa: `Postać ${id}` };
const cdn = 'https://ddragon.leagueoflegends.com/cdn/';
const obrazek = {
  postac: (id) => (OBRAZKI_OBOK ? `img/postac/${id}.png` : `${cdn}${S.wersjaGry}/img/champion/${id}.png`),
  ikona: (nr) => (OBRAZKI_OBOK ? `img/ikona/${nr}.png` : `${cdn}${S.wersjaGry}/img/profileicon/${nr}.png`),
  karta: (id) => (OBRAZKI_OBOK ? `img/karta/${id}.jpg` : `${cdn}img/champion/loading/${id}_0.jpg`),
  ranga: (tier) => (OBRAZKI_OBOK ? `img/ranga/${tier}.svg`
    : `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/${tier}.svg`),
  splash: (id) => (OBRAZKI_OBOK ? `img/splash/${id}.jpg` : `${cdn}img/champion/centered/${id}_0.jpg`),
};
function ikonaPostaci(id, opis = '') {
  const p = postac(id);
  return p.id ? `<img src="${obrazek.postac(p.id)}" alt="${esc(opis)}" title="${esc(opis)}" loading="lazy">` : '';
}
function ikonaKonta(k) {
  return S.wersjaGry && k.ikona != null
    ? `<img src="${obrazek.ikona(Number(k.ikona))}" alt="" loading="lazy">` : '';
}

function pasek(s, duzy = false) {
  if (!s.n) return '';
  const opis = `${s.w} ${odmiana(s.w, 'wygrana', 'wygrane', 'wygranych')}, ${s.l} ${odmiana(s.l, 'przegrana', 'przegrane', 'przegranych')}`;
  const czesc = (klasa, ile, slowo) => {
    if (!ile) return '';
    const u = ile / s.n;
    return `<i class="${klasa}" style="flex:${ile}">${duzy && u > 0.24 ? `${procent(klasa === 'w' ? s.wr : 1 - Math.round(s.wr * 100) / 100)} ${slowo}` : ''}</i>`;
  };
  return `<div class="pasek${duzy ? ' duzy' : ''}" role="img" aria-label="${opis}" title="${opis}">${
    czesc('w', s.w, 'wygranych')}${czesc('p', s.l, 'przegranych')}</div>`;
}
/** Kółko winrate z zaokrąglonymi końcami. Długości w procentach obwodu. */
function kolo(wr) {
  const luk = (klasa, kreska) => `<circle class="${klasa}" cx="50" cy="50" r="42" pathLength="100"${kreska}/>`;
  if (wr === 0 || wr === 1) return `<svg viewBox="0 0 100 100">${luk(wr ? 'w' : 'p', '')}</svg>`;
  const koniec = 2.1, przerwa = 1.8, w = Math.min(94, Math.max(6, wr * 100));
  const kreska = (od, ile) => ` stroke-dasharray="${(ile - przerwa - 2 * koniec).toFixed(2)} 100" stroke-dashoffset="${(-od - przerwa / 2 - koniec).toFixed(2)}"`;
  return `<svg viewBox="0 0 100 100">${luk('w', kreska(0, w))}${luk('p', kreska(w, 100 - w))}</svg>`;
}
const wl = (s) => `${liczba(s.w)} W, ${liczba(s.l)} L`;

const godzina = (ms) => new Date(ms).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
const dniTemu = (ms) => Math.round((new Date(new Date().toDateString()) - new Date(new Date(ms).toDateString())) / 864e5);
function dzien(ms) {
  const dni = dniTemu(ms), d = new Date(ms);
  if (dni <= 0) return 'Dzisiaj';
  if (dni === 1) return 'Wczoraj';
  const t = d.toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  return t[0].toUpperCase() + t.slice(1);
}
function temu(ms) {
  const min = Math.floor((Date.now() - ms) / 6e4);
  if (min < 1) return 'przed chwilą';
  if (min < 60) return `${min} min temu`;
  return `${dzien(ms).toLowerCase()} o ${godzina(ms)}`;
}

/* ---------- filtry ---------- */

function pasujeKolejka(g) {
  if (S.fKolejka === 'wszystko') return true;
  if (S.fKolejka === 'inne') return !Object.values(KOLEJKI).some((k) => k.id.includes(g.kolejka));
  return KOLEJKI[S.fKolejka].id.includes(g.kolejka);
}
function gryBezKont() {
  const od = S.fOkres ? Date.now() - S.fOkres * 864e5 : 0;
  return S.gry.filter((g) => g.start >= od && pasujeKolejka(g));
}
const wybrane = (gry) => (S.fKonta.size ? gry.filter((g) => S.fKonta.has(g.konto)) : gry);

/* ---------- rysowanie ---------- */

function rysuj() {
  const puste = S.wczytane && !S.konta.length;
  $('#tresc').hidden = puste;
  $('#start').hidden = !puste;
  $('#b-odswiez').hidden = puste || PRZYKLAD || OBRAZKI_OBOK;
  if (!STATYCZNA) {
    const cel = puste ? $('#start-formy') : $('#u-miejsce');
    if ($('#formy').parentNode !== cel) cel.prepend($('#formy'));
    $('#b-ustawienia').hidden = puste || PRZYKLAD;
  }

  rysujStan();
  if (!S.wczytane) return;
  if (!STATYCZNA) {
    rysujCzekajace();
    rysujListeKont();
    $('#form-klucz').hidden = puste && S.stan.klucz === 'ok';
  }
  if (puste) return rysujStart();

  const bezKont = gryBezKont();
  const gry = wybrane(bezKont);
  $('#reszta').hidden = !S.gry.length;
  rysujRazem(gry);
  rysujFiltry();
  rysujKonta(bezKont);
  rysujPostacie(gry);
  rysujDuety(bezKont);
  rysujGry(gry);
  if (!S.linkSprawdzony) { // ktoś mógł wejść z linku do konkretnego meczu
    S.linkSprawdzony = true;
    if (location.hash) pokazMecz();
  }
}

function rysujStan() {
  $('#stan').classList.toggle('nowina', Boolean(S.nowina));
  if (STATYCZNA) {
    $('#stan').textContent = S.nowina || (S.odswiezone ? `Zaktualizowano ${temu(S.odswiezone)}` : '');
    $('#alert').hidden = OBRAZKI_OBOK || !S.odswiezone || Date.now() - S.odswiezone < 4 * 36e5;
    $('#alert').textContent = 'Nowe gry się nie pobierają. Właściciel strony powinien wymienić klucz Riot API.';
    return;
  }
  const { klucz, pracuje, zrobione, wszystkie } = S.stan;
  $('#stan').textContent = PRZYKLAD ? 'Przykładowe dane'
    : S.stan.offline ? '' : klucz !== 'ok' ? ''
    : !pracuje ? '' : wszystkie ? `Pobieram gry: ${liczba(zrobione)} z ${liczba(wszystkie)}` : 'Sprawdzam konta';
  $('#b-odswiez').disabled = Boolean(pracuje) || klucz !== 'ok';
  $('#b-odswiez').classList.toggle('pracuje', Boolean(pracuje));
  const alert = $('#alert');
  let tresc = '';
  if (PRZYKLAD) tresc = 'To są zmyślone konta i gry, żeby pokazać, jak wygląda strona. <button data-akcja="wroc">Wróć do swoich kont</button>';
  else if (S.stan.offline) tresc = 'Serwer strony jest wyłączony. Uruchom start.bat jeszcze raz.';
  else if (klucz === 'zly') tresc = `Klucz Riot API wygasł albo jest zły. Wklej nowy, żeby pobierać gry.${S.konta.length ? ' <button data-akcja="ustawienia">Wklej klucz</button>' : ''}`;
  else if (klucz === 'brak' && S.konta.length) tresc = 'Brakuje klucza Riot API. <button data-akcja="ustawienia">Wklej klucz</button>';
  if (alert.dataset.tresc !== tresc) { alert.innerHTML = tresc; alert.dataset.tresc = tresc; }
  alert.hidden = !tresc;
}

function rysujStart() {
  if (STATYCZNA) {
    $('#start-tytul').textContent = 'Nie ma tu jeszcze żadnych kont';
    return;
  }
  const maKlucz = S.stan.klucz === 'ok';
  $('#start-tytul').textContent = !maKlucz ? 'Najpierw klucz od Riota'
    : S.stan.pracuje && S.czeka.length ? 'Dodaję wasze konta' : 'Dodaj pierwsze konto';
}

function rysujRazem(gry) {
  const s = podsumuj(gry);
  $('#pasek').innerHTML = pasek(s, true);
  $('#liczby').hidden = !s.n;
  if (!s.n) {
    $('#tytul').textContent = S.stan.pracuje && !S.gry.length ? 'Pobieram wasze gry' : 'Brak gier przy tych filtrach';
    $('#zrodlo').textContent = '';
    return;
  }
  $('#tytul').textContent = `${liczba(s.w)} ${odmiana(s.w, 'wygrana', 'wygrane', 'wygranych')}, ${liczba(s.l)} ${odmiana(s.l, 'przegrana', 'przegrane', 'przegranych')}`;
  const seria = najdluzszaSeria(gry);
  $('#liczby').innerHTML = [
    ['KDA', liczba(s.kda, 2), 'zabójstwa i asysty na śmierć'],
    ['Czas w grze', `${liczba(Math.round(s.czas / 3600))} h`, ileGier(s.n)],
    ['Seria wygranych', `${seria.ile} z rzędu`, esc(konto(seria.konto)?.nazwa || '')],
  ].map(([a, b, c]) => `<div><dt>${a}</dt><dd>${b}<small>${c}</small></dd></div>`).join('');

  const od = new Date(gry.reduce((m, g) => Math.min(m, g.start), Infinity)).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' });
  $('#zrodlo').innerHTML = `Policzone z pobranych gier od ${od}. Remake'i się nie liczą.${
    S.konta.length > 1 && S.fKonta.size !== 1 ? ' Wspólna gra liczy się każdemu z was osobno.' : ''}${
    PRZYKLAD || STATYCZNA || S.stan.pracuje || S.stan.klucz !== 'ok' ? '' : ' <button data-akcja="starsze">Pobierz starsze gry</button>'}`;
}

function najdluzszaSeria(gry) {
  let naj = { ile: 0, konto: 0 };
  for (const [id, lista] of grupuj(gry.filter((g) => !g.remake), (g) => g.konto)) {
    let ile = 0;
    for (const g of lista) {
      ile = g.wygrana ? ile + 1 : 0;
      if (ile > naj.ile) naj = { ile, konto: id };
    }
  }
  return naj;
}

function rysujFiltry() {
  $('#f-konta').innerHTML = `<button data-konto="" aria-pressed="${!S.fKonta.size}">Wszyscy</button>${
    S.konta.map((k) => `<button data-konto="${k.id}" aria-pressed="${S.fKonta.has(k.id)}">${ikonaKonta(k)}${esc(k.nazwa)}</button>`).join('')}`;
  const sa = new Set(S.gry.map((g) => Object.keys(KOLEJKI).find((n) => KOLEJKI[n].id.includes(g.kolejka)) || 'inne'));
  if (S.fKolejka !== 'wszystko') sa.add(S.fKolejka);
  const opcje = [['wszystko', 'Wszystkie'], ...Object.entries(KOLEJKI).map(([k, v]) => [k, v.nazwa]), ['inne', 'Inne']]
    .filter(([k]) => k === 'wszystko' || sa.has(k));
  const html = opcje.map(([k, n]) => `<option value="${k}">${n}</option>`).join('');
  const sel = $('#f-kolejka');
  if (sel.dataset.html !== html) { sel.innerHTML = html; sel.dataset.html = html; }
  sel.value = S.fKolejka;
  $('#f-okres').value = String(S.fOkres);
}

const ranga = (k, kolejka) => k.rangi.find((r) => r.kolejka === kolejka);
function opisRangi(r) {
  const i = TIERY.indexOf(r.tier);
  return `${TIER_PL[i] || esc(r.tier)}${i < 7 ? ` ${esc(r.dywizja)}` : ''}, ${liczba(r.lp)} LP`;
}
function herbRangi(k) {
  const solo = ranga(k, 'RANKED_SOLO_5x5'), flex = ranga(k, 'RANKED_FLEX_SR'), piatki = ranga(k, 'RANKED_PREMADE_5x5');
  const [r, tryb] = solo ? [solo, 'Solo/Duo'] : flex ? [flex, 'Flex'] : piatki ? [piatki, 'Piątki'] : [];
  if (!r) return '<div class="ranga"><p>Bez rangi</p></div>';
  const inne = [[flex, 'Flex'], [piatki, 'Piątki']].filter(([x]) => x && x !== r).map(([x, n]) => `${n}: ${opisRangi(x)}`).join('<br>');
  const herb = TIERY.includes(r.tier) ? `<img src="${obrazek.ranga(r.tier.toLowerCase())}" alt="">` : '';
  return `<div class="ranga">${herb}<div><b>${opisRangi(r)}</b><p>${tryb}, ${wl({ w: r.w, l: r.l })} w sezonie</p></div>${inne ? `<p class="inne">${inne}</p>` : ''}</div>`;
}

const PORZADEK = {
  gry: (a, b) => b.s.n - a.s.n,
  wr: (a, b) => (b.s.n >= MIN_GIER_WR) - (a.s.n >= MIN_GIER_WR) || b.s.wr - a.s.wr || b.s.n - a.s.n,
  kda: (a, b) => (b.s.n >= MIN_GIER_WR) - (a.s.n >= MIN_GIER_WR) || b.s.kda - a.s.kda,
  cs: (a, b) => (b.s.n >= MIN_GIER_WR) - (a.s.n >= MIN_GIER_WR) || (b.s.csMin ?? -1) - (a.s.csMin ?? -1),
};
const znak = (g) => (g.remake ? ['', 'R', 'Remake'] : g.wygrana ? ['w', 'W', 'Wygrana'] : ['p', 'L', 'Przegrana']);
const poPostaci = (gry) => [...grupuj(gry.filter((g) => !g.remake), (g) => g.postac)]
  .map(([id, g]) => ({ id, g, s: podsumuj(g) })).sort(PORZADEK.gry);

function rysujKonta(gry) {
  const poKoncie = grupuj(gry, (g) => g.konto);
  $('#konta').innerHTML = S.konta.map((k) => {
    const g = poKoncie.get(k.id) || [], s = podsumuj(g), top = poPostaci(g).slice(0, 3);
    const tlo = top.length && postac(top[0].id).id;
    const cien = S.fKonta.size && !S.fKonta.has(k.id) ? ' cien' : '';
    return `<article class="gracz${cien}">
      ${tlo && (!S.splashe || S.splashe.includes(tlo)) ? `<img class="tlo" src="${obrazek.splash(tlo)}" alt="">` : ''}
      <header>
        <div class="kto">${ikonaKonta(k)}<div><h2>${esc(k.nazwa)}</h2><p>#${esc(k.tag)}, ${SERWER[k.serwer] || esc(k.serwer)}, poziom ${liczba(k.poziom || 0)}</p></div></div>
        ${herbRangi(k)}
      </header>
      ${!s.n ? '<p>Brak gier przy tych filtrach.</p>' : `<div class="srodek">
        <div class="kolo" role="img" aria-label="Winrate ${procent(s.wr)}">${kolo(s.wr)}<div><span class="duza">${procent(s.wr)}</span><small>winrate</small></div></div>
        <div class="bilans">
          <div><i class="w"></i><span><b>${liczba(s.w)}</b> ${odmiana(s.w, 'wygrana', 'wygrane', 'wygranych')}</span></div>
          <div><i class="p"></i><span><b>${liczba(s.l)}</b> ${odmiana(s.l, 'przegrana', 'przegrane', 'przegranych')}</span></div>
          <div><i></i><span><b>${liczba(s.kda, 2)}</b> KDA</span></div>
        </div>
        <ul class="ulubione">${top.map((p) => `<li>${ikonaPostaci(p.id)}<span><b>${esc(postac(p.id).nazwa)}</b><small>${ileGier(p.s.n)}</small></span><span class="duza">${procent(p.s.wr)}</span></li>`).join('')}</ul>
      </div>
      <div class="seria"><span>Ostatnie gry</span>${g.filter((x) => !x.remake).slice(0, 10).map((x) => {
        const [c, z, o] = znak(x);
        return `<span class="w-l ${c}" title="${o}, ${esc(postac(x.postac).nazwa)}">${z}</span>`;
      }).join('')}</div>`}
    </article>`;
  }).join('');
}

function rysujPostacie(gry) {
  const szukane = S.szukaj.trim().toLowerCase();
  const lista = poPostaci(gry).filter((x) => !szukane || postac(x.id).nazwa.toLowerCase().includes(szukane)).sort(PORZADEK[S.sort]);
  for (const b of document.querySelectorAll('#sortuj button')) b.setAttribute('aria-pressed', b.dataset.sort === S.sort);
  $('#postacie').innerHTML = lista.slice(0, S.ilePostaci).map(({ id, g, s }) => {
    const p = postac(id);
    const kto = S.konta.length > 1 ? [...grupuj(g, (x) => x.konto)].sort((a, b) => b[1].length - a[1].length).slice(0, 3) : [];
    return `<li class="postac">
      ${p.id ? `<img src="${obrazek.karta(p.id)}" alt="" loading="lazy">` : ''}
      <div class="czyje">${kto.map(([k, x]) => `<span title="${esc(konto(k)?.nazwa || '')}: ${ileGier(x.length)}">${konto(k) ? ikonaKonta(konto(k)) : ''}${x.length}</span>`).join('')}</div>
      <div>
        <h3>${esc(p.nazwa)}</h3>
        <span class="duza">${procent(s.wr)} <small>winrate</small></span>
        ${pasek(s)}
        <p>${wl(s)}<br>KDA ${liczba(s.kda, 2)}${s.csMin == null ? '' : `, ${liczba(s.csMin, 1)} CS/min`}</p>
      </div>
    </li>`;
  }).join('') || `<li class="pusto">${szukane ? 'Nikt nie grał taką postacią przy tych filtrach.' : 'Brak gier przy tych filtrach.'}</li>`;
  $('#postacie-uwaga').textContent = S.sort === 'gry' ? '' : `Postacie z mniej niż ${MIN_GIER_WR} grami są na końcu.`;
  const b = $('#b-postacie');
  b.hidden = lista.length <= ILE_POSTACI;
  b.textContent = S.ilePostaci > ILE_POSTACI ? 'Pokaż mniej' : `Pokaż wszystkie postacie (${lista.length})`;
}

function rysujDuety(gry) {
  const pary = new Map();
  for (const sklad of grupuj(gry.filter((g) => !g.remake), (g) => `${g.mecz}/${g.druzyna}`).values()) {
    for (let i = 0; i < sklad.length; i++) {
      for (let j = i + 1; j < sklad.length; j++) {
        const ids = [sklad[i].konto, sklad[j].konto].sort((a, b) => a - b);
        if (S.fKonta.size && !ids.some((id) => S.fKonta.has(id))) continue;
        const k = ids.join();
        if (!pary.has(k)) pary.set(k, { ids, g: [] });
        pary.get(k).g.push(sklad[i]);
      }
    }
  }
  const lista = [...pary.values()].map((p) => ({ ...p, s: podsumuj(p.g) })).sort(PORZADEK.gry).slice(0, 12);
  $('#s-duety').hidden = !lista.length;
  $('#duety').innerHTML = lista.map(({ ids, s }) => `<li>
    <span>${ids.map((id) => ikonaKonta(konto(id))).join('')}</span>
    <span><b>${ids.map((id) => esc(konto(id).nazwa)).join(' i ')}</b><small>${ileGier(s.n)} razem, ${wl(s)}</small></span>
    <span class="duza">${procent(s.wr)}</span>${pasek(s)}</li>`).join('');
}

/** Gry podzielone na dni, najwyżej `ile` sztuk. */
function dniGier(gry, ile, wiersz) {
  let zostalo = ile, html = '';
  for (const [nazwa, zDnia] of grupuj(gry, (g) => dzien(g.start))) {
    if (zostalo <= 0) break;
    html += `<div class="dzien"><h3>${nazwa}</h3><span>${wl(podsumuj(zDnia))}</span></div>${zDnia.slice(0, zostalo).map(wiersz).join('')}`;
    zostalo -= zDnia.length;
  }
  return html || '<p class="pusto">Brak gier przy tych filtrach.</p>';
}

function wierszGry(g, zNazwaKonta) {
  const [c, , o] = znak(g), tryb = NAZWA_KOLEJKI[g.kolejka] || 'Inny tryb', nazwa = esc(postac(g.postac).nazwa);
  const [znacznik, koniec] = MECZE && g.caly ? [`a href="#mecz/${esc(g.mecz)}/${g.konto}"`, 'a'] : ['article', 'article'];
  return `<${znacznik} class="gra ${c}">
    ${ikonaPostaci(g.postac)}
    ${zNazwaKonta
      ? `<div class="wynik"><b>${o}</b><small>${tryb}</small></div><div class="gdzie"><b>${nazwa}</b><small>${esc(konto(g.konto)?.nazwa || '')}</small></div>`
      : `<div class="wynik"><b>${nazwa}</b><small>${o}<span class="tryb">, ${tryb}</span></small></div>`}
    <div class="ile"><span class="kda">${g.k} / ${g.d} / ${g.a}</span><small>KDA ${kda(g)}</small></div>
    <div class="cs r"><b>${g.cs}</b><small>CS</small></div>
    <div class="czas r"><b>${minuty(g.czas)}</b><small>czas</small></div>
    <div class="godz r">${godzina(g.start)}</div>
  </${koniec}>`;
}

/** Przy kilku osobach każda ma własną kolumnę, w tej samej kolejności co karty graczy. */
function rysujGry(gry) {
  const osoby = S.konta.filter((k) => !S.fKonta.size || S.fKonta.has(k.id));
  const kolumny = osoby.length > 1;
  $('#gry').classList.toggle('kolumny', kolumny);
  if (!kolumny) {
    $('#gry').innerHTML = dniGier(gry, S.ileGier, (g) => wierszGry(g, true));
    $('#b-gry').hidden = gry.length <= S.ileGier;
    return;
  }
  const poKoncie = grupuj(gry, (g) => g.konto), ile = Math.ceil(S.ileGier / 2);
  $('#gry').innerHTML = osoby.map((k) => `<div class="kolumna">
    <div class="osoba">${ikonaKonta(k)}<h3>${esc(k.nazwa)}</h3></div>
    ${dniGier(poKoncie.get(k.id) || [], ile, (g) => wierszGry(g, false))}
  </div>`).join('');
  $('#b-gry').hidden = osoby.every((k) => (poKoncie.get(k.id) || []).length <= ile);
}

/* ---------- cały mecz ---------- */

const minuty = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const kda = (p) => liczba((p.k + p.a) / Math.max(1, p.d), 2);

let obietnicaSlownikow;
/** Nazwy i obrazki run, czarów i przedmiotów. Pobierane raz, przy pierwszym otwartym meczu. */
function slowniki() {
  obietnicaSlownikow ??= (async () => {
    const json = async (adres) => {
      const odp = await fetch(adres);
      if (!odp.ok) throw new Error(`${adres}: ${odp.status}`);
      return odp.json();
    };
    const wersje = await json('https://ddragon.leagueoflegends.com/api/versions.json');
    const [style, czary, przedmioty] = await Promise.all(['runesReforged', 'summoner', 'item']
      .map((p) => json(`${cdn}${wersje[0]}/data/pl_PL/${p}.json`)));
    const runy = new Map(style.flatMap((s) => [s, ...s.slots.flatMap((rzad) => rzad.runes)]).map((r) => [r.id, r]));
    return { wersje, runy, czary: new Map(Object.values(czary.data).map((c) => [Number(c.key), c])), przedmioty: przedmioty.data };
  })().catch((e) => { obietnicaSlownikow = null; throw e; });
  return obietnicaSlownikow;
}

function calyMecz(d, sl, g) {
  // Obrazki z wersji gry, w której był mecz, bo przedmioty z czasem znikają.
  const wersja = sl.wersje.find((w) => w.startsWith(`${d.wersja}.`)) || sl.wersje[0];
  const img = (adres, nazwa, klasa = '') => `<img class="${klasa}" src="${adres}" alt="${esc(nazwa)}" title="${esc(nazwa)}">`;
  const runa = (id) => (ODLAMKI[id]
    ? { nazwa: ODLAMKI[id][0], adres: `${cdn}img/perk-images/StatMods/StatMods${ODLAMKI[id][1]}Icon.png` }
    : { nazwa: sl.runy.get(id)?.name || `Runa ${id}`, adres: `${cdn}img/${sl.runy.get(id)?.icon || 'brak.png'}` });
  const ikonaRuny = (id, klasa) => { const r = runa(id); return img(r.adres, r.nazwa, klasa); };
  const czar = (id) => { const c = sl.czary.get(id); return c ? img(`${cdn}${wersja}/img/spell/${c.id}.png`, c.name) : '<i></i>'; };
  const przedmiot = (id) => (id ? img(`${cdn}${wersja}/img/item/${id}.png`, sl.przedmioty[id]?.name || `Przedmiot ${id}`) : '<i></i>');
  const nagrodaZaRole = (id) => id >= 1200 && id < 1230; // znacznik wykonanego zadania, nie przedmiot
  const najwiecej = Math.max(1, ...d.gracze.map((p) => p.obrazenia));
  const nasze = S.gry.filter((x) => x.mecz === g.mecz);

  const opisRun = (p) => `<div class="m-opis">${p.runy.map(([styl, ...ids]) => `<div>
      <h4>${ikonaRuny(styl)}${esc(runa(styl).nazwa)}</h4>
      <ul>${ids.map((id, i) => `<li>${ikonaRuny(id, i || styl !== p.runy[0][0] ? '' : 'klucz')}${esc(runa(id).nazwa)}</li>`).join('')}</ul>
    </div>`).join('')}<div>
      <h4>Odłamki</h4>
      <ul>${p.odlamki.filter(Boolean).map((id) => `<li>${ikonaRuny(id)}${esc(runa(id).nazwa)}</li>`).join('')}</ul>
    </div></div>`;

  const gracz = (p) => {
    const nasz = nasze.find((x) => x.postac === p.postac && x.druzyna === p.druzyna);
    const otwarty = nasz?.konto === g.konto;
    const nick = nasz ? konto(nasz.konto)?.nazwa : p.nazwa;
    const wiersz = `
      <span class="m-postac">${ikonaPostaci(p.postac)}<i title="Poziom">${p.poziom}</i></span>
      <span class="m-czary">${p.czary.map(czar).join('')}</span>
      <span class="m-kto"><b>${esc(nick || postac(p.postac).nazwa)}</b><small>${esc(postac(p.postac).nazwa)}</small></span>
      <span class="m-runy">${p.runy.map(([, ...ids], i) => `<span>${ids.map((id, j) => ikonaRuny(id, i || j ? '' : 'klucz')).join('')}</span>`).join('')}</span>
      <span class="m-kda"><b class="kda">${p.k} / ${p.d} / ${p.a}</b><small>KDA ${kda(p)}</small></span>
      <span class="m-obr"><b>${liczba(p.obrazenia)}</b><i style="width:${(p.obrazenia / najwiecej * 100).toFixed(1)}%"></i><small>obrażeń</small></span>
      <span class="m-liczby"><span><b>${p.cs}</b><small>CS</small></span><span><b>${liczba(p.zloto / 1000, 1)}k</b><small>złota</small></span></span>
      <span class="m-przedmioty">${[...p.przedmioty, ...(p.zRoli && !nagrodaZaRole(p.zRoli) ? [p.zRoli] : []), p.totem].map(przedmiot).join('')}</span>`;
    return `<li class="${nasz ? 'nasz' : ''}">${p.runy.length
      ? `<button class="m-wiersz" aria-expanded="${otwarty}">${wiersz}</button>${opisRun(p).replace('<div', otwarty ? '<div' : '<div hidden')}`
      : `<div class="m-wiersz">${wiersz}</div>`}</li>`;
  };

  const druzyny = [...grupuj(d.gracze, (p) => p.druzyna)].sort(([a, x], [b, y]) => (d.arena
    ? x[0].miejsce - y[0].miejsce : (b === g.druzyna) - (a === g.druzyna)));
  return `${d.arena ? '<p class="drobne">W Arenie nie ma run.</p>' : '<p class="drobne">Kliknij gracza, żeby zobaczyć nazwy jego run.</p>'}${
    druzyny.map(([id, sklad]) => {
      const wygrana = sklad[0].wygrana, zabojstwa = sklad.reduce((s, p) => s + p.k, 0);
      const [, wieze, smoki, barony] = d.druzyny.find(([x]) => x === id) || [];
      const tytul = d.arena ? `Miejsce ${sklad[0].miejsce}`
        : g.remake ? (id === 100 ? 'Niebiescy' : 'Czerwoni') : `${wygrana ? 'Wygrana' : 'Przegrana'} drużyna`;
      const cele = [`${zabojstwa} ${odmiana(zabojstwa, 'zabójstwo', 'zabójstwa', 'zabójstw')}`, ...(d.arena ? [] : [
        `${wieze} ${odmiana(wieze, 'wieża', 'wieże', 'wież')}`, `${smoki} ${odmiana(smoki, 'smok', 'smoki', 'smoków')}`,
        `${barony} ${odmiana(barony, 'baron', 'barony', 'baronów')}`])];
      return `<section class="druzyna ${g.remake ? '' : wygrana ? 'w' : 'p'}">
        <header><h3>${tytul}</h3><span>${cele.join(', ')}</span></header>
        <ul>${sklad.map(gracz).join('')}</ul>
      </section>`;
    }).join('')}`;
}

let meczKlikniety = false, meczNr = 0, meczOtwarty = 0;
/** Adres #mecz/<id>/<konto> otwiera okno, dzięki temu działa przycisk Wstecz i da się wysłać link do meczu. */
async function pokazMecz() {
  const okno = $('#mecz');
  const [, id, nrKonta] = location.hash.match(/^#mecz\/(\w+)\/(\d+)$/) || [];
  const g = MECZE && S.gry.find((x) => x.mecz === id && x.konto === Number(nrKonta));
  if (!g) {
    meczKlikniety = false;
    if (okno.open) okno.close();
    return;
  }
  const nr = ++meczNr;
  $('#mecz-tytul').textContent = `${znak(g)[2]}, ${konto(g.konto)?.nazwa || ''}`;
  $('#mecz-opis').textContent = `${NAZWA_KOLEJKI[g.kolejka] || 'Inny tryb'}, ${dzien(g.start).toLowerCase()} o ${godzina(g.start)}, gra trwała ${minuty(g.czas)}`;
  $('#mecz-tresc').innerHTML = '<p class="pusto">Wczytuję mecz</p>';
  if (!okno.open) { okno.showModal(); meczOtwarty = Date.now(); }
  $('#mecz-tresc').scrollTop = 0;
  let html;
  try {
    const [sl, odp] = await Promise.all([slowniki(), fetch(STATYCZNA ? `mecze/${id}.json` : `/api/mecz/${id}`)]);
    if (odp.status === 404) html = '<p class="pusto">Ten mecz nie ma szczegółów. Są tylko przy nowszych grach.</p>';
    else if (!odp.ok) throw new Error(`mecz ${id}: ${odp.status}`);
    else html = calyMecz(await odp.json(), sl, g);
  } catch (e) {
    console.error(e);
    html = '<p class="pusto">Nie udało się wczytać meczu. Zamknij okno i spróbuj jeszcze raz.</p>';
  }
  if (nr === meczNr) $('#mecz-tresc').innerHTML = html;
}

function rysujListeKont() {
  $('#lista-kont').innerHTML = S.konta.map((k) => `<li>
    <div><b>${esc(k.nazwa)}#${esc(k.tag)}</b> ${SERWER[k.serwer] || esc(k.serwer)}${k.blad ? `<div class="drobne zle">${esc(k.blad)}</div>` : ''}</div>
    <button class="cichy" data-usun="${k.id}">Usuń</button></li>`).join('');
}

function rysujCzekajace() {
  $('#czekajace').hidden = !S.czeka.length;
  $('#lista-czeka').innerHTML = S.czeka.map((k) => `<li>
    <div><b>${esc(k.nazwa)}#${esc(k.tag)}</b>${k.blad ? `<div class="drobne zle">${esc(k.blad)}</div>` : ''}</div>
    <button type="button" class="cichy" data-usun="${k.id}">Usuń</button></li>`).join('');
}

/* ---------- rozmowa z serwerem ---------- */

async function wyslij(adres, cialo = {}) {
  let odp;
  try {
    odp = await fetch(adres, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cialo) });
  } catch {
    throw new Error('Serwer strony jest wyłączony. Uruchom start.bat jeszcze raz.');
  }
  const dane = await odp.json();
  if (!odp.ok) throw new Error(dane.blad);
  odpytuj();
}

let zegar, trwa = false, jeszczeRaz = false;
async function odpytuj() {
  if (trwa) { jeszczeRaz = true; return; }
  trwa = true;
  clearTimeout(zegar);
  try {
    S.stan = await (await fetch('/api/stan')).json();
    if (S.stan.wersja !== S.wersja || !S.wczytane) {
      const wersja = S.stan.wersja;
      ustawDane(await (await fetch('/api/dane')).json());
      S.wersja = wersja;
    }
    rysuj();
  } catch (e) {
    if (!(e instanceof TypeError)) console.error(e);
    S.stan = { ...S.stan, pracuje: false, offline: true };
    rysujStan();
  }
  trwa = false;
  if (jeszczeRaz) { jeszczeRaz = false; return odpytuj(); }
  zegar = setTimeout(odpytuj, S.stan.pracuje ? 2500 : 10000);
}

function ustawDane(d) {
  S.konta = d.konta;
  S.czeka = d.czeka || [];
  S.odswiezone = d.odswiezone;
  S.gry = d.gry.map((w) => Object.fromEntries(POLA.map((p, i) => [p, w[i]])));
  for (const id of S.fKonta) if (!konto(id)) S.fKonta.delete(id);
  S.wczytane = true;
}

/** Wczytuje dane.json. Zwraca liczbę nowych gier albo null, gdy się nie udało. */
async function wczytajPlik() {
  try {
    const odp = await fetch(OBRAZKI_OBOK ? 'dane.json' : `dane.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!odp.ok) throw new Error(`dane.json: ${odp.status}`);
    const d = await odp.json();
    if (S.wczytane && d.odswiezone === S.odswiezone) return 0;
    const znane = new Set(S.gry.map((g) => `${g.konto}/${g.mecz}`));
    if (OBRAZKI_OBOK) Object.assign(S, { postacie: d.postacie, splashe: d.splashe, wersjaGry: d.wersjaGry });
    ustawDane(d);
    rysuj();
    return S.gry.filter((g) => !znane.has(`${g.konto}/${g.mecz}`)).length;
  } catch (e) {
    console.error(e);
    if (!S.wczytane) $('#tytul').textContent = 'Nie udało się wczytać gier. Odśwież stronę.';
    return null;
  }
}

let zegarNowiny;
function powiedz(tekst) {
  S.nowina = tekst;
  rysujStan();
  clearTimeout(zegarNowiny);
  zegarNowiny = setTimeout(() => { S.nowina = ''; rysujStan(); }, 7000);
}

/** Przycisk gościa: bierze najświeższe dane, jakie zebrał GitHub. Riota pyta tylko GitHub, bo klucz nie może być na stronie. */
async function odswiezJakoGosc() {
  const b = $('#b-odswiez');
  b.disabled = true;
  b.classList.add('pracuje');
  const [nowe] = await Promise.all([wczytajPlik(), new Promise((r) => setTimeout(r, 600))]);
  b.disabled = false;
  b.classList.remove('pracuje');
  powiedz(nowe == null ? 'Nie udało się odświeżyć. Spróbuj za chwilę.'
    : nowe ? `Doszło: ${ileGier(nowe)}`
    : `Nie ma nowych gier, sprawdzone ${temu(S.odswiezone)}`);
}

async function wczytajPostacie() {
  const wersje = await (await fetch('https://ddragon.leagueoflegends.com/api/versions.json')).json();
  const { data } = await (await fetch(`${cdn}${wersje[0]}/data/pl_PL/champion.json`)).json();
  S.postacie = Object.fromEntries(Object.values(data).map((p) => [p.key, { id: p.id, nazwa: p.name }]));
  S.wersjaGry = wersje[0];
  rysuj();
}

/* ---------- zdarzenia ---------- */

function zapamietaj() {
  if (PRZYKLAD) return;
  try {
    localStorage.setItem('filtry', JSON.stringify({ konta: [...S.fKonta], kolejka: S.fKolejka, okres: S.fOkres }));
  } catch { /* przeglądarka nie pozwala zapisywać, filtry działają do zamknięcia strony */ }
}
function przywroc() {
  if (PRZYKLAD) return;
  try {
    const f = JSON.parse(localStorage.getItem('filtry')) || {};
    S.fKonta = new Set(f.konta);
    if (KOLEJKI[f.kolejka] || f.kolejka === 'inne') S.fKolejka = f.kolejka;
    if ([7, 30, 90].includes(f.okres)) S.fOkres = f.okres;
  } catch { /* zepsuty zapis, zostają domyślne filtry */ }
}
function zmienFiltr() { S.ileGier = 20; zapamietaj(); rysuj(); }

$('#f-konta').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const id = Number(b.dataset.konto);
  if (!id) S.fKonta.clear();
  else S.fKonta.has(id) ? S.fKonta.delete(id) : S.fKonta.add(id);
  zmienFiltr();
  $(`#f-konta [data-konto="${id || ''}"]`).focus();
});
$('#f-kolejka').addEventListener('change', (e) => { S.fKolejka = e.target.value; zmienFiltr(); });
$('#f-okres').addEventListener('change', (e) => { S.fOkres = Number(e.target.value); zmienFiltr(); });
$('#szukaj').addEventListener('input', (e) => { S.szukaj = e.target.value; rysuj(); });
$('#b-postacie').addEventListener('click', () => { S.ilePostaci = S.ilePostaci > ILE_POSTACI ? ILE_POSTACI : Infinity; rysuj(); });
$('#b-gry').addEventListener('click', () => { S.ileGier += 30; rysuj(); });
$('#gry-uwaga').hidden = !MECZE;
addEventListener('hashchange', pokazMecz);
$('#gry').addEventListener('click', (e) => {
  const a = e.target.closest('a.gra');
  if (!a) return;
  meczKlikniety = true;
  if (a.hash === location.hash) pokazMecz(); // ten sam adres nie wywołuje hashchange
});
$('#mecz').addEventListener('close', () => {
  if (!location.hash.startsWith('#mecz/')) return;
  if (meczKlikniety) history.back();
  else history.replaceState(null, '', location.pathname + location.search);
  meczKlikniety = false;
});
$('#mecz').addEventListener('click', (e) => {
  if (Date.now() - meczOtwarty < 500) return; // drugie kliknięcie z dwukliku nie może zamknąć okna
  if (e.target === $('#mecz') || e.target.closest('.m-gora button')) return $('#mecz').close();
  const wiersz = e.target.closest('button.m-wiersz');
  if (!wiersz) return;
  const opis = wiersz.nextElementSibling;
  opis.hidden = !opis.hidden;
  wiersz.setAttribute('aria-expanded', !opis.hidden);
});
$('#mecz').addEventListener('error', (e) => e.target.classList?.add('brak'), true);
$('#sortuj').addEventListener('click', (e) => {
  const s = e.target.dataset.sort;
  if (s) { S.sort = s; rysuj(); }
});
$('#b-odswiez').addEventListener('click', () => (STATYCZNA ? odswiezJakoGosc() : wyslij('/api/odswiez').catch(odpytuj)));

if (!STATYCZNA) {
  const okno = $('#ustawienia');
  $('#b-ustawienia').addEventListener('click', () => okno.showModal());
  $('#b-zamknij').addEventListener('click', () => okno.close());
  okno.addEventListener('click', (e) => { if (e.target === okno) okno.close(); });
  document.addEventListener('click', (e) => {
    const akcja = e.target.dataset?.akcja;
    if (akcja === 'ustawienia') okno.showModal();
    if (akcja === 'wroc') location.href = './';
    if (akcja === 'starsze') { e.target.disabled = true; wyslij('/api/starsze').catch(odpytuj); }
  });
  $('#lista-kont').addEventListener('click', (e) => {
    const id = Number(e.target.dataset.usun);
    if (!id) return;
    const k = konto(id);
    if (confirm(`Usunąć ${k.nazwa}#${k.tag} razem z pobranymi grami?`)) wyslij('/api/usun', { id }).catch((b) => alert(b.message));
  });

  $('#lista-czeka').addEventListener('click', (e) => {
    const id = Number(e.target.dataset.usun);
    if (id) wyslij('/api/usun', { id, czeka: true }).catch((b) => alert(b.message));
  });

  function formularz(id, adres, cialo, gotowe) {
    const f = $(id), odp = f.querySelector('.odp'), guzik = f.querySelector('button');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      odp.textContent = '';
      odp.classList.remove('ok');
      guzik.disabled = true;
      try {
        const wyslane = cialo();
        await wyslij(adres, wyslane);
        f.reset();
        odp.classList.add('ok');
        odp.textContent = gotowe(wyslane);
      } catch (b) {
        odp.textContent = b.message;
      }
      guzik.disabled = false;
    });
  }
  formularz('#form-klucz', '/api/klucz', () => ({ klucz: $('#i-klucz').value }), () => 'Klucz zapisany.');
  formularz('#form-konto', '/api/konto', () => ({ riotId: $('#i-konto').value, serwer: $('#i-serwer').value }), (c) => `Dodano ${c.riotId}. Gry pobiorą się w tle${S.stan.klucz === 'ok' ? '' : ' po wklejeniu klucza'}.`);
}

/* ---------- start ---------- */

przywroc();
if (!OBRAZKI_OBOK) wczytajPostacie().catch(() => console.warn('Nie udało się pobrać nazw postaci z Data Dragona.'));
if (PRZYKLAD) {
  const { przyklad } = await import('./przyklad.js');
  ustawDane(przyklad());
  rysuj();
} else if (STATYCZNA) {
  wczytajPlik();
  if (!OBRAZKI_OBOK) setInterval(wczytajPlik, 5 * 6e4);
  setInterval(rysujStan, 6e4);
} else {
  odpytuj();
}
