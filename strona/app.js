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
const POLA = ['konto', 'mecz', 'kolejka', 'start', 'czas', 'postac', 'wygrana', 'remake', 'k', 'd', 'a', 'cs', 'druzyna', 'pozycja'];
const MIN_GIER_WR = 5;

const S = {
  konta: [], czeka: [], gry: [], stan: { klucz: 'ok' }, wersja: 0, wczytane: false,
  postacie: {}, wersjaGry: '', splashe: null,
  fKonta: new Set(), fKolejka: 'wszystko', fOkres: 0,
  sort: { 't-konta': 'gry', 't-postacie': 'gry' },
  szukaj: '', ilePostaci: 12, ileGier: 20,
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

function pasek(s, skala = 1, duzy = false) {
  if (!s.n) return '';
  const opis = `${s.w} ${odmiana(s.w, 'wygrana', 'wygrane', 'wygranych')}, ${s.l} ${odmiana(s.l, 'przegrana', 'przegrane', 'przegranych')}`;
  const czesc = (klasa, ile, slowo) => {
    if (!ile) return '';
    const u = ile / s.n;
    return `<i class="${klasa}" style="flex:${ile}">${duzy && u > 0.22 ? `${procent(klasa === 'w' ? s.wr : 1 - Math.round(s.wr * 100) / 100)} ${slowo}` : ''}</i>`;
  };
  return `<div class="pasek${duzy ? ' duzy' : ''}" role="img" aria-label="${opis}" title="${opis}" style="width:${Math.max(4, skala * 100)}%">${
    czesc('w', s.w, 'wygranych')}${czesc('p', s.l, 'przegranych')}</div>`;
}
const bilans = (s, max) => `<div class="bilans"><span>${liczba(s.w)} W, ${liczba(s.l)} L</span>${pasek(s, s.n / max)}</div>`;

function kiedy(ms) {
  const d = new Date(ms), dzis = new Date();
  const dni = Math.round((new Date(dzis.toDateString()) - new Date(d.toDateString())) / 864e5);
  const godz = d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
  if (dni <= 0) return `dzisiaj ${godz}`;
  if (dni === 1) return `wczoraj ${godz}`;
  if (dni < 7) return `${dni} dni temu`;
  return d.toLocaleDateString('pl-PL', { day: 'numeric', month: 'short', year: d.getFullYear() === dzis.getFullYear() ? undefined : 'numeric' });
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
  $('#tresc').hidden = !S.konta.length;
  $('#start').hidden = !puste;
  if (!STATYCZNA) {
    const cel = puste ? $('#start') : $('#u-miejsce');
    if ($('#formy').parentNode !== cel) cel.prepend($('#formy'));
    $('#b-ustawienia').hidden = $('#b-odswiez').hidden = puste || PRZYKLAD;
  }

  rysujStan();
  if (!S.wczytane) return;
  if (!STATYCZNA) {
    rysujCzekajace();
    rysujListeKont();
    if (puste) return rysujStart();
  }

  const bezKont = gryBezKont();
  const gry = wybrane(bezKont);
  rysujHero(gry);
  rysujFiltry();
  rysujKonta(bezKont);
  rysujPostacie(gry);
  rysujDuety(bezKont);
  rysujGry(gry);
}

function rysujStan() {
  if (STATYCZNA) {
    $('#stan').textContent = S.odswiezone ? `Ostatnia aktualizacja: ${kiedy(S.odswiezone)}` : '';
    $('#alert').hidden = OBRAZKI_OBOK || !S.odswiezone || Date.now() - S.odswiezone < 6 * 36e5;
    $('#alert').textContent = 'Nowe gry się nie pobierają. Właściciel strony powinien wymienić klucz Riot API.';
    return;
  }
  const { klucz, pracuje, zrobione, wszystkie } = S.stan;
  $('#stan').textContent = PRZYKLAD ? 'Przykładowe dane'
    : S.stan.offline ? '' : klucz !== 'ok' ? ''
    : !pracuje ? '' : wszystkie ? `Pobieram gry: ${liczba(zrobione)} z ${liczba(wszystkie)}` : 'Sprawdzam konta';
  $('#b-odswiez').disabled = Boolean(pracuje) || klucz !== 'ok';
  const alert = $('#alert');
  let tresc = '';
  if (PRZYKLAD) tresc = 'To są zmyślone konta i gry, żeby pokazać, jak wygląda strona. <button data-akcja="wroc">Wróć do swoich kont</button>';
  else if (S.stan.offline) tresc = 'Serwer strony jest wyłączony. Uruchom start.bat jeszcze raz.';
  else if (klucz === 'zly') tresc = `Klucz Riot API wygasł albo jest zły. Wklej nowy, żeby pobierać gry.${S.konta.length ? ' <button data-akcja="ustawienia">Wklej klucz</button>' : ''}`;
  else if (klucz === 'brak' && S.konta.length) tresc = 'Brakuje klucza Riot API. <button data-akcja="ustawienia">Wklej klucz</button>';
  if (alert.dataset.tresc !== tresc) { alert.innerHTML = tresc; alert.dataset.tresc = tresc; }
  alert.hidden = !tresc;
}

function pokazSplash(id) {
  if (S.splashe && !S.splashe.includes(id)) return; // zostaje poprzedni obrazek
  const splash = $('#splash'), adres = obrazek.splash(id);
  if (splash.getAttribute('src') !== adres) splash.src = adres;
  splash.hidden = false;
}

function rysujStart() {
  const maKlucz = S.stan.klucz === 'ok';
  $('#tytul').textContent = !maKlucz ? 'Najpierw klucz od Riota' : S.stan.pracuje && S.czeka.length ? 'Dodaję wasze konta' : 'Dodaj pierwsze konto';
  $('#wynik').hidden = true;
  pokazSplash('Teemo');
  $('#form-klucz').hidden = maKlucz;
  if (!$('#b-przyklad')) {
    $('#start').insertAdjacentHTML('beforeend', '<div><a id="b-przyklad" href="./?przyklad">Zobacz stronę na przykładowych danych</a></div>');
  }
}

function rysujHero(gry) {
  const s = podsumuj(gry);
  if (!STATYCZNA) $('#form-klucz').hidden = false;
  $('#wynik').hidden = !s.n;
  if (!s.n) {
    $('#tytul').textContent = S.stan.pracuje && !S.gry.length ? 'Pobieram wasze gry' : 'Brak gier przy tych filtrach';
    return;
  }
  $('#tytul').textContent = `${liczba(s.w)} ${odmiana(s.w, 'wygrana', 'wygrane', 'wygranych')}, ${liczba(s.l)} ${odmiana(s.l, 'przegrana', 'przegrane', 'przegranych')}`;
  $('#pasek').outerHTML = pasek(s, 1, true).replace('<div', '<div id="pasek"');

  const [top, topGry] = [...grupuj(gry.filter((g) => !g.remake), (g) => g.postac)].sort((a, b) => b[1].length - a[1].length)[0];
  const p = postac(top);
  if (p.id) pokazSplash(p.id);
  const seria = najdluzszaSeria(gry);
  $('#liczby').innerHTML = [
    ['Najczęściej grana', `${esc(p.nazwa)}, ${ileGier(topGry.length)}`],
    ['KDA', liczba(s.kda, 2)],
    ['Czas w grze', `${liczba(Math.round(s.czas / 3600))} h`],
    [`Najdłuższa seria wygranych`, `${seria.ile}, ${esc(konto(seria.konto)?.nazwa || '')}`],
  ].map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('');

  const od = new Date(gry.reduce((m, g) => Math.min(m, g.start), Infinity)).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' });
  $('#zrodlo').innerHTML = `Policzone z pobranych gier (${liczba(s.n)}) od ${od}. Remake'i się nie liczą.${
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
function silaRangi(k) {
  const sila = (r) => (r ? TIERY.indexOf(r.tier) * 1e4 + (TIERY.indexOf(r.tier) < 7 ? DYWIZJE.indexOf(r.dywizja) * 1e3 : 0) + r.lp : -1);
  return sila(ranga(k, 'RANKED_SOLO_5x5')) * 1e6 + sila(ranga(k, 'RANKED_FLEX_SR'));
}
function opisRangi(r) {
  const i = TIERY.indexOf(r.tier);
  return `${TIER_PL[i] || esc(r.tier)}${i < 7 ? ` ${esc(r.dywizja)}` : ''}, ${liczba(r.lp)} LP`;
}
function komorkaRangi(k) {
  const solo = ranga(k, 'RANKED_SOLO_5x5'), flex = ranga(k, 'RANKED_FLEX_SR'), piatki = ranga(k, 'RANKED_PREMADE_5x5');
  if (!solo && !flex && !piatki) return 'Bez rangi';
  const wiersz = (r, n) => (r ? `<div>${n ? `${n}: ` : ''}${opisRangi(r)}<small>${liczba(r.w)} W, ${liczba(r.l)} L w sezonie</small></div>` : '');
  return wiersz(solo, '') + wiersz(flex, 'Flex') + wiersz(piatki, 'Piątki');
}

const PORZADEK = {
  gry: (a, b) => b.s.n - a.s.n,
  wr: (a, b) => (b.s.n >= MIN_GIER_WR) - (a.s.n >= MIN_GIER_WR) || b.s.wr - a.s.wr || b.s.n - a.s.n,
  kda: (a, b) => (b.s.n >= MIN_GIER_WR) - (a.s.n >= MIN_GIER_WR) || b.s.kda - a.s.kda,
  cs: (a, b) => (b.s.n >= MIN_GIER_WR) - (a.s.n >= MIN_GIER_WR) || (b.s.csMin ?? -1) - (a.s.csMin ?? -1),
  ranga: (a, b) => silaRangi(b.k) - silaRangi(a.k),
};
function zaznaczSort(id) {
  for (const b of document.querySelectorAll(`#${id} [data-sort]`)) {
    b.dataset.sort === S.sort[id] ? b.parentNode.setAttribute('aria-sort', 'descending') : b.parentNode.removeAttribute('aria-sort');
  }
}
const znak = (g) => (g.remake ? ['', 'R', 'Remake'] : g.wygrana ? ['w', 'W', 'Wygrana'] : ['p', 'L', 'Przegrana']);

function rysujKonta(gry) {
  const poKoncie = grupuj(gry, (g) => g.konto);
  const lista = S.konta.filter((k) => !S.fKonta.size || S.fKonta.has(k.id))
    .map((k) => { const g = poKoncie.get(k.id) || []; return { k, g, s: podsumuj(g) }; })
    .sort(PORZADEK[S.sort['t-konta']]);
  const max = Math.max(1, ...lista.map((x) => x.s.n));
  zaznaczSort('t-konta');
  $('#t-konta tbody').innerHTML = lista.map(({ k, g, s }) => {
    const liczone = g.filter((x) => !x.remake);
    const top = [...grupuj(liczone, (x) => x.postac)].sort((a, b) => b[1].length - a[1].length).slice(0, 4);
    return `<tr>
      <td class="caly"><div class="kto">${ikonaKonta(k)}<div><b>${esc(k.nazwa)}</b><small>#${esc(k.tag)}, ${SERWER[k.serwer] || esc(k.serwer)}, poziom ${liczba(k.poziom || 0)}</small></div></div></td>
      <td data-l="Ranga">${komorkaRangi(k)}</td>
      <td data-l="Bilans">${s.n ? bilans(s, max) : 'Brak gier'}</td>
      <td class="l mocne" data-l="Winrate">${s.n ? procent(s.wr) : '–'}</td>
      <td class="l" data-l="KDA">${s.n ? liczba(s.kda, 2) : '–'}</td>
      <td data-l="Najczęściej gra"><div class="ikony">${top.map(([id, x]) => ikonaPostaci(id, `${postac(id).nazwa}, ${ileGier(x.length)}`)).join('')}</div></td>
      <td data-l="Ostatnie 10 gier"><div class="seria">${liczone.slice(0, 10).map((x) => { const [c, z, o] = znak(x); return `<span class="w-l ${c}" title="${o}, ${esc(postac(x.postac).nazwa)}">${z}</span>`; }).join('')}</div></td>
    </tr>`;
  }).join('');
}

function rysujPostacie(gry) {
  const szukane = S.szukaj.trim().toLowerCase();
  const wszystkie = [...grupuj(gry.filter((g) => !g.remake), (g) => g.postac)].map(([id, g]) => ({ id, g, s: podsumuj(g) }));
  const max = Math.max(1, ...wszystkie.map((x) => x.s.n));
  const lista = wszystkie.filter((x) => !szukane || postac(x.id).nazwa.toLowerCase().includes(szukane))
    .sort(PORZADEK[S.sort['t-postacie']]);
  zaznaczSort('t-postacie');
  $('#t-postacie tbody').innerHTML = lista.slice(0, S.ilePostaci).map(({ id, g, s }) => {
    const kto = [...grupuj(g, (x) => x.konto)].sort((a, b) => b[1].length - a[1].length);
    const reszta = kto.length - 3;
    return `<tr>
      <td class="caly"><div class="kto">${ikonaPostaci(id)}<div><b>${esc(postac(id).nazwa)}</b><small>${ileGier(s.n)}</small></div></div></td>
      <td data-l="Bilans">${bilans(s, max)}</td>
      <td class="l mocne" data-l="Winrate">${procent(s.wr)}</td>
      <td class="l" data-l="KDA">${liczba(s.kda, 2)}</td>
      <td class="l" data-l="CS/min">${s.csMin == null ? '–' : liczba(s.csMin, 1)}</td>
      <td class="caly" data-l="Kto nią gra">${kto.slice(0, 3).map(([k, x]) => `${esc(konto(k)?.nazwa || '')} ${x.length}`).join(', ')}${reszta > 0 ? ` i jeszcze ${reszta}` : ''}</td>
    </tr>`;
  }).join('') || `<tr><td class="caly pusto" colspan="6">${szukane ? 'Nikt nie grał taką postacią przy tych filtrach.' : 'Brak gier przy tych filtrach.'}</td></tr>`;
  $('#postacie-uwaga').textContent = S.sort['t-postacie'] === 'gry' ? '' : `Postacie z mniej niż ${MIN_GIER_WR} grami są na końcu.`;
  const b = $('#b-postacie');
  b.hidden = lista.length <= 12;
  b.textContent = S.ilePostaci > 12 ? 'Pokaż mniej' : `Pokaż wszystkie postacie (${lista.length})`;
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
  const lista = [...pary.values()].map((p) => ({ ...p, s: podsumuj(p.g) })).sort(PORZADEK.gry).slice(0, 15);
  $('#s-duety').hidden = !lista.length;
  const max = Math.max(1, ...lista.map((x) => x.s.n));
  $('#t-duety tbody').innerHTML = lista.map(({ ids, s }) => `<tr>
    <td class="caly"><div class="kto"><span class="ikony">${ids.map((id) => ikonaKonta(konto(id))).join('')}</span><div><b>${ids.map((id) => esc(konto(id).nazwa)).join(' i ')}</b><small>${ileGier(s.n)} w jednej drużynie</small></div></div></td>
    <td data-l="Bilans">${bilans(s, max)}</td>
    <td class="l mocne" data-l="Winrate">${procent(s.wr)}</td>
  </tr>`).join('');
}

function rysujGry(gry) {
  $('#t-gry tbody').innerHTML = gry.slice(0, S.ileGier).map((g) => {
    const [c, z, o] = znak(g);
    return `<tr>
      <td><span class="w-l ${c}" title="${o}" role="img" aria-label="${o}">${z}</span></td>
      <td><div class="kto">${ikonaPostaci(g.postac)}<b>${esc(postac(g.postac).nazwa)}</b></div></td>
      <td>${esc(konto(g.konto)?.nazwa || '')}</td>
      <td data-l="Tryb" style="grid-column-start:2">${NAZWA_KOLEJKI[g.kolejka] || 'Inny tryb'}</td>
      <td class="l" data-l="K / D / A">${g.k} / ${g.d} / ${g.a}</td>
      <td class="l" data-l="CS">${g.cs}</td>
      <td class="l" data-l="Czas" style="grid-column-start:2">${Math.floor(g.czas / 60)}:${String(g.czas % 60).padStart(2, '0')}</td>
      <td class="l" data-l="Kiedy">${kiedy(g.start)}</td>
    </tr>`;
  }).join('') || '<tr><td class="caly pusto" colspan="8">Brak gier przy tych filtrach.</td></tr>';
  $('#b-gry').hidden = gry.length <= S.ileGier;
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

async function wczytajPlik() {
  try {
    const d = await (await fetch('dane.json', { cache: 'no-cache' })).json();
    if (OBRAZKI_OBOK) Object.assign(S, { postacie: d.postacie, splashe: d.splashe, wersjaGry: d.wersjaGry });
    ustawDane(d);
    rysuj();
  } catch (e) {
    console.error(e);
    if (!S.wczytane) $('#tytul').textContent = 'Nie udało się wczytać gier. Odśwież stronę.';
  }
  if (!OBRAZKI_OBOK) setTimeout(wczytajPlik, 10 * 6e4);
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
$('#b-postacie').addEventListener('click', () => { S.ilePostaci = S.ilePostaci > 12 ? 12 : Infinity; rysuj(); });
$('#b-gry').addEventListener('click', () => { S.ileGier += 30; rysuj(); });
for (const id of Object.keys(S.sort)) {
  $(`#${id} thead`).addEventListener('click', (e) => {
    const s = e.target.dataset.sort;
    if (s) { S.sort[id] = s; rysuj(); }
  });
}

if (!STATYCZNA) {
  const okno = $('#ustawienia');
  $('#b-ustawienia').addEventListener('click', () => okno.showModal());
  $('#b-zamknij').addEventListener('click', () => okno.close());
  okno.addEventListener('click', (e) => { if (e.target === okno) okno.close(); });
  $('#b-odswiez').addEventListener('click', () => wyslij('/api/odswiez').catch(odpytuj));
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
} else {
  odpytuj();
}
