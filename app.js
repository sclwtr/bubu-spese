'use strict';
/* Bubu Spese — web app per le spese di casa di Walter e Chiara.
   I dati stanno sul dispositivo e vengono copiati sul foglio Google appena c'è la rete. */

/* ================= costanti ================= */

const TIPI = [
  { k: 'WP', nome: 'Walter paga', desc: 'Spesa di casa pagata da Walter', breve: 'Casa · Walter' },
  { k: 'CP', nome: 'Chiara paga', desc: 'Spesa di casa pagata da Chiara', breve: 'Casa · Chiara' },
  { k: 'WC', nome: 'Walter → Chiara', desc: 'Walter paga per Chiara o le presta', breve: 'Walter → Chiara' },
  { k: 'CW', nome: 'Chiara → Walter', desc: 'Chiara paga per Walter', breve: 'Chiara → Walter' },
  { k: 'PE', nome: 'Personale', desc: 'Spesa solo di Walter', breve: 'Personale' },
  { k: 'RC', nome: 'Rimborso da Chiara', desc: 'Bonifico che abbassa il debito', breve: 'Rimborso' }
];
const TIPO = Object.fromEntries(TIPI.map(t => [t.k, t]));
const MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto',
  'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
const VOCE_RESIDUO = 'Residuo mese precedente';
const SUGGERIMENTI_BASE = {
  WP: ['Spesa', 'Frutta e verdura', 'Pranzo fuori', 'Cena fuori', 'Bollette', 'Casa'],
  CP: ['Spesa', 'Frutta e verdura', 'Pranzo fuori', 'Cena fuori'],
  WC: ['Prestito', 'Pagato per Chiara'],
  CW: ['Pagato per Walter'],
  PE: ['Caffè', 'Pranzo', 'Benzina', 'Abbonamenti'],
  RC: ['Bonifico']
};
const CHIAVE = 'bubu-spese.v1';

/* ================= utilità ================= */

const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtEuro = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', useGrouping: 'always' });
const euro = x => fmtEuro.format(x || 0);
const arrot = x => Math.round(x * 100) / 100;
const oggi = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const meseOggi = () => oggi().slice(0, 7);
const nomeMese = m => { const [y, n] = m.split('-'); return `${MESI[+n - 1]} ${y}`; };
const nomeMeseBreve = m => MESI[+m.split('-')[1] - 1];
const meseSucc = m => { let [y, n] = m.split('-').map(Number); n++; if (n > 12) { n = 1; y++; } return `${y}-${String(n).padStart(2, '0')}`; };
const mesePrec = m => { let [y, n] = m.split('-').map(Number); n--; if (n < 1) { n = 12; y--; } return `${y}-${String(n).padStart(2, '0')}`; };
const nuovoId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)).slice(0, 13);
const dataBreve = s => { if (!s) return ''; const [y, m, d] = s.split('-'); return new Date(+y, +m - 1, +d).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' }); };
const inizioMese = r => r.id.startsWith('residuo-') || r.id.startsWith('fissa-');

function leggiImporto(s) {
  s = String(s || '').replace(/[\s€]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(s);
  return isFinite(n) ? arrot(n) : NaN;
}

/* stessi calcoli del foglio Google */
function totali(righe) {
  const s = { WP: 0, CP: 0, WC: 0, CW: 0, PE: 0, RC: 0 };
  righe.forEach(r => { s[r.tipo] += r.importo; });
  const casa = s.WP + s.CP;
  return {
    somme: s,
    casa: arrot(casa),
    walter: arrot(casa / 2 + s.PE + s.CW),
    dovuto: arrot(s.WC + s.WP / 2 - s.CP / 2 - s.CW - s.RC)
  };
}

/* ================= archivio sul dispositivo ================= */

const archivio = (() => {
  let d;
  try { d = JSON.parse(localStorage.getItem(CHIAVE)); } catch (e) { d = null; }
  return Object.assign({
    conf: { url: '', codice: '' },
    server: { mesi: {}, fisse: [] }, // ultimo stato ricevuto dal foglio (o locale)
    coda: [],                         // operazioni non ancora inviate
    meseSel: null,
    ultimaSync: null
  }, d || {});
})();
const salva = () => localStorage.setItem(CHIAVE, JSON.stringify(archivio));
const collegato = () => !!(archivio.conf.url && archivio.conf.codice);

/* ================= operazioni (identiche a quelle dello script) ================= */

function clona(x) { return JSON.parse(JSON.stringify(x)); }

function residuoPer(st, mese) {
  const prec = st.mesi[mesePrec(mese)];
  if (!prec) return { importo: 0, voce: VOCE_RESIDUO };
  if (prec.stato !== 'chiuso') return { importo: 0, voce: `${VOCE_RESIDUO} (in attesa della chiusura di ${nomeMese(prec.mese)})` };
  return { importo: totali(prec.righe).dovuto, voce: VOCE_RESIDUO };
}

function apriLocale(st, mese) {
  if (st.mesi[mese]) return st.mesi[mese];
  const primo = mese + '-01', res = residuoPer(st, mese);
  const righe = [{ id: 'residuo-' + mese, data: primo, tipo: 'WC', importo: res.importo, voce: res.voce }]
    .concat(st.fisse.map((v, i) => ({ id: `fissa-${mese}-${i}`, data: primo, tipo: v.tipo, importo: v.importo, voce: v.voce })));
  return (st.mesi[mese] = { mese, stato: 'aperto', chiusoIl: '', righe });
}

function applica(st, op) {
  const m = st.mesi[op.mese];
  const riga = o => ({ id: o.id, data: o.data, tipo: o.tipo, importo: o.importo, voce: o.voce });
  switch (op.op) {
    case 'aggiungi': {
      const mm = apriLocale(st, op.mese);
      if (mm.stato === 'chiuso') throw new Error(nomeMese(op.mese) + ' è chiuso');
      if (!mm.righe.some(r => r.id === op.id)) mm.righe.push(riga(op));
      break;
    }
    case 'modifica': {
      if (!m) throw new Error('Mese inesistente');
      if (m.stato === 'chiuso') throw new Error(nomeMese(op.mese) + ' è chiuso');
      const i = m.righe.findIndex(r => r.id === op.id);
      if (i < 0) m.righe.push(riga(op)); else m.righe[i] = riga(op);
      break;
    }
    case 'elimina':
      if (!m) return;
      if (m.stato === 'chiuso') throw new Error(nomeMese(op.mese) + ' è chiuso');
      m.righe = m.righe.filter(r => r.id !== op.id);
      break;
    case 'apri': apriLocale(st, op.mese); break;
    case 'chiudi': {
      if (!m) throw new Error('Mese inesistente');
      m.stato = 'chiuso'; m.chiusoIl = oggi();
      const succ = meseSucc(op.mese);
      if (!st.mesi[succ]) { apriLocale(st, succ); break; }
      const res = residuoPer(st, succ), ms = st.mesi[succ];
      const r = ms.righe.find(x => x.id === 'residuo-' + succ);
      if (r) Object.assign(r, { importo: res.importo, voce: res.voce });
      else ms.righe.unshift({ id: 'residuo-' + succ, data: succ + '-01', tipo: 'WC', importo: res.importo, voce: res.voce });
      break;
    }
    case 'riapri': if (m) { m.stato = 'aperto'; m.chiusoIl = ''; } break;
    case 'fisse': st.fisse = (op.voci || []).filter(v => v.voce && TIPO[v.tipo]).map(v => ({ voce: v.voce, tipo: v.tipo, importo: arrot(+v.importo || 0) })); break;
  }
}

/** Lo stato che si vede: quello del foglio + le operazioni ancora in coda. */
let cacheStato = null;
function stato() {
  if (cacheStato) return cacheStato;
  const st = clona(archivio.server);
  for (const op of archivio.coda) { try { applica(st, op); } catch (e) { /* lo segnala il foglio */ } }
  return (cacheStato = st);
}

function esegui(ops) {
  ops = [].concat(ops);
  const prova = clona(stato());
  try { ops.forEach(op => applica(prova, op)); }
  catch (e) { avviso(e.message, 'errore'); return false; }
  if (collegato()) archivio.coda.push(...ops);
  else ops.forEach(op => applica(archivio.server, op)); // modalità locale: niente coda
  cacheStato = null;
  salva();
  disegna();
  sincronizzaPresto();
  return true;
}

/* ================= sincronizzazione con il foglio Google ================= */

const sync = { inCorso: false, errore: '', timer: null };

function sincronizzaPresto() { clearTimeout(sync.timer); sync.timer = setTimeout(sincronizza, 400); }

async function sincronizza() {
  if (!collegato() || sync.inCorso) return;
  if (!navigator.onLine) { sync.errore = 'Senza rete'; disegnaSync(); return; }
  sync.inCorso = true; disegnaSync();
  const ops = archivio.coda.slice();
  try {
    const risp = await fetch(archivio.conf.url, {
      method: 'POST',
      body: JSON.stringify({ codice: archivio.conf.codice, ops })
    });
    const j = await risp.json();
    if (!j.ok) throw new Error(j.errore || 'Errore del foglio');
    archivio.coda.splice(0, ops.length);
    (j.esiti || []).forEach((e, i) => { if (!e.ok) avviso(`Non registrato: ${e.errore}`, 'errore'); });
    archivio.server = { mesi: Object.fromEntries(j.stato.mesi.map(m => [m.mese, m])), fisse: j.stato.fisse };
    archivio.ultimaSync = new Date().toISOString();
    sync.errore = '';
    cacheStato = null;
    salva();
  } catch (e) {
    sync.errore = /fetch|network|Load failed/i.test(e.message) ? 'Foglio non raggiungibile' : e.message;
  } finally {
    sync.inCorso = false;
  }
  disegna();
  if (archivio.coda.length && !sync.errore) sincronizzaPresto();
}

function testoSync() {
  if (!collegato()) return { cls: 'locale', testo: 'Solo su questo dispositivo' };
  const n = archivio.coda.length;
  if (sync.inCorso) return { cls: 'attesa', testo: 'Sincronizzo…' };
  if (sync.errore) return { cls: 'errore', testo: n ? `${sync.errore} · ${n} da inviare` : sync.errore };
  if (n) return { cls: 'attesa', testo: `${n} da inviare` };
  const t = archivio.ultimaSync ? new Date(archivio.ultimaSync).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) : '';
  return { cls: 'ok', testo: t ? `Salvato sul foglio · ${t}` : 'Collegato al foglio' };
}

/* ================= riconoscimento del dispositivo ================= */

function rilevaDispositivo() {
  const w = window.innerWidth;
  const tocco = matchMedia('(pointer: coarse)').matches;
  const tipo = w < 640 ? 'telefono' : w < 1040 ? 'tablet' : 'computer';
  const html = document.documentElement;
  const cambiato = html.dataset.dispositivo !== tipo;
  html.dataset.dispositivo = tipo;
  html.dataset.tocco = tocco ? 'si' : 'no';
  html.dataset.installata = matchMedia('(display-mode: standalone)').matches ? 'si' : 'no';
  return cambiato;
}

/* ================= navigazione ================= */

let vistaPrincipale = 'home';

function rotta() {
  const p = location.hash.replace(/^#\/?/, '').split('/');
  return { vista: p[0] || 'home', a: p[1], b: p[2] };
}

function vai(hash) { location.hash = hash; }

function chiudiFoglio() {
  if (history.state && history.state.foglio) history.back();
  else vai('#/' + (vistaPrincipale === 'home' ? '' : vistaPrincipale));
}

/* mese mostrato: quello scelto, altrimenti quello di oggi, altrimenti il più recente */
function meseMostrato() {
  const st = stato();
  if (archivio.meseSel && st.mesi[archivio.meseSel]) return archivio.meseSel;
  if (st.mesi[meseOggi()]) return meseOggi();
  return Object.keys(st.mesi).sort().pop() || meseOggi();
}
function mesiAperti() { return Object.values(stato().mesi).filter(m => m.stato === 'aperto').map(m => m.mese).sort(); }

/* ================= disegno ================= */

function disegna() {
  const { vista, a, b } = rotta();
  const principali = ['home', 'rendiconto', 'mesi', 'impostazioni'];
  if (principali.includes(vista)) vistaPrincipale = vista;
  document.querySelectorAll('.nav a').forEach(el => el.classList.toggle('attiva', el.dataset.vista === vistaPrincipale));
  const v = $('#vista');
  if (vistaPrincipale === 'home') v.innerHTML = vistaHome();
  if (vistaPrincipale === 'rendiconto') v.innerHTML = vistaRendiconto();
  if (vistaPrincipale === 'mesi') v.innerHTML = vistaMesi();
  if (vistaPrincipale === 'impostazioni' && !v.querySelector('.impostazioni')) v.innerHTML = vistaImpostazioni();
  if (vistaPrincipale === 'impostazioni') aggiornaImpostazioni();

  const f = $('#foglio');
  let contenuto = '';
  if (vista === 'nuovo' && TIPO[a]) contenuto = foglioMovimento({ tipo: a });
  if (vista === 'modifica') contenuto = foglioMovimento({ mese: a, id: b });
  if (vista === 'chiudi') contenuto = foglioChiudi(a);
  if (contenuto) {
    if (f.hidden || f.dataset.chiave !== location.hash) {
      f.innerHTML = contenuto; f.dataset.chiave = location.hash; f.hidden = false;
      requestAnimationFrame(() => f.classList.add('aperto'));
      const campo = f.querySelector('[autofocus]');
      if (campo && document.documentElement.dataset.tocco === 'no') campo.focus();
    }
  } else if (!f.hidden) {
    f.classList.remove('aperto'); f.dataset.chiave = '';
    setTimeout(() => { if (!f.classList.contains('aperto')) { f.hidden = true; f.innerHTML = ''; } }, 220);
  }
  disegnaSync();
}

function disegnaSync() {
  const s = testoSync();
  const html = `<span class="punto ${s.cls}"></span>${esc(s.testo)}`;
  document.querySelectorAll('.sync').forEach(el => { el.innerHTML = html; });
  $('#sync-nav').innerHTML = `<span class="sync">${html}</span>`;
}

function selettoreMesi(sel) {
  const st = stato();
  const lista = new Set(mesiAperti());
  lista.add(sel);
  const mesi = [...lista].sort();
  return `<div class="mesi-scelta" role="tablist">${mesi.map(m => {
    const chiuso = st.mesi[m] && st.mesi[m].stato === 'chiuso';
    return `<button role="tab" data-azione="scegli-mese" data-mese="${m}" aria-selected="${m === sel}" class="${m === sel ? 'sel' : ''}">
      ${chiuso ? '<svg class="ic-mini"><use href="#i-lucchetto"/></svg>' : ''}${esc(nomeMese(m))}</button>`;
  }).join('')}</div>`;
}

function vistaHome() {
  const mese = meseMostrato(), m = stato().mesi[mese];
  const righe = m ? m.righe : [];
  const t = totali(righe);
  const chiuso = m && m.stato === 'chiuso';
  const residuo = righe.find(r => r.id === 'residuo-' + mese);
  const debitoWalter = t.dovuto < 0;
  return `
  <header class="testata">
    <div>
      <h1>Plancia</h1>
      <p class="sync"></p>
    </div>
    ${selettoreMesi(mese)}
  </header>
  ${chiuso ? `<div class="fascia"><svg><use href="#i-lucchetto"/></svg>${esc(nomeMese(mese))} è chiuso: puoi solo consultarlo.</div>` : ''}
  <div class="home-griglia">
    <section class="colonna-sx">
      <div class="kpi">
        <article class="kpi-card kpi-forte ${debitoWalter ? 'negativo' : ''}">
          <h2>${debitoWalter ? 'Walter deve a Chiara' : 'Chiara deve a Walter'}</h2>
          <p class="cifra">${euro(Math.abs(t.dovuto))}</p>
          <p class="nota">${residuo ? (residuo.voce.includes('attesa') ? `Il residuo di ${esc(nomeMeseBreve(mesePrec(mese)))} arriva quando lo chiudi` : `Compreso il residuo di ${esc(nomeMeseBreve(mesePrec(mese)))}: ${euro(residuo.importo)}`) : '&nbsp;'}</p>
        </article>
        <article class="kpi-card">
          <h2>Spese di casa</h2>
          <p class="cifra">${euro(t.casa)}</p>
          <p class="nota">Walter ${euro(t.somme.WP)} · Chiara ${euro(t.somme.CP)}</p>
        </article>
        <article class="kpi-card">
          <h2>Spese di Walter</h2>
          <p class="cifra">${euro(t.walter)}</p>
          <p class="nota">Metà casa ${euro(t.casa / 2)} · personali ${euro(t.somme.PE + t.somme.CW)}</p>
        </article>
      </div>
      <h2 class="sezione">Registra</h2>
      <div class="pulsanti">
        ${TIPI.map(tp => `<a class="pulsante t-${tp.k} ${chiuso && mesiAperti().length === 0 ? 'spento' : ''}" href="#/nuovo/${tp.k}">
          <span class="ic"><svg><use href="#i-${tp.k}"/></svg></span>
          <span class="testo"><strong>${tp.nome}</strong><small>${tp.desc}</small></span>
        </a>`).join('')}
      </div>
    </section>
    <section class="colonna-dx">
      <div class="testa-pannello"><h2 class="sezione">Movimenti di ${esc(nomeMeseBreve(mese))}</h2><a href="#/rendiconto" class="link">Rendiconto completo</a></div>
      ${elencoMovimenti(m, { limite: document.documentElement.dataset.dispositivo === 'computer' ? 0 : 6 })}
    </section>
  </div>`;
}

let filtroTipo = '';

function elencoMovimenti(m, { limite = 0, filtro = '' } = {}) {
  if (!m) return `<p class="vuoto">Nessun movimento.</p>`;
  let righe = m.righe.filter(r => !filtro || r.tipo === filtro);
  const fisse = righe.filter(inizioMese);
  let altre = righe.filter(r => !inizioMese(r)).map((r, i) => ({ r, i }))
    .sort((x, y) => (y.r.data || '').localeCompare(x.r.data || '') || y.i - x.i).map(x => x.r);
  if (limite) { altre = altre.slice(0, limite); }
  if (!altre.length && (limite || !fisse.length)) return `<p class="vuoto">${limite ? 'Ancora nessuna spesa questo mese.' : 'Nessun movimento.'}</p>`;
  const modificabile = m.stato === 'aperto';
  const voce = r => `
    <li><a class="mov t-${r.tipo}" ${modificabile ? `href="#/modifica/${m.mese}/${encodeURIComponent(r.id)}"` : ''}>
      <span class="ic"><svg><use href="#i-${r.tipo}"/></svg></span>
      <span class="mov-testo"><strong>${esc(r.voce || TIPO[r.tipo].nome)}</strong><small>${esc(TIPO[r.tipo].breve)}</small></span>
      <span class="mov-importo">${euro(r.importo)}</span>
    </a></li>`;
  const gruppi = [];
  if (!limite && fisse.length) gruppi.push(`<h3 class="giorno">Inizio mese</h3><ul class="movimenti">${fisse.map(voce).join('')}</ul>`);
  let giorno = null, buf = [];
  const chiudiGruppo = () => { if (buf.length) gruppi.push(`<h3 class="giorno">${esc(dataBreve(giorno))}</h3><ul class="movimenti">${buf.join('')}</ul>`); buf = []; };
  altre.forEach(r => { if (r.data !== giorno) { chiudiGruppo(); giorno = r.data; } buf.push(voce(r)); });
  chiudiGruppo();
  return gruppi.join('');
}

function vistaRendiconto() {
  const mese = meseMostrato(), m = stato().mesi[mese];
  const t = totali(m ? m.righe : []);
  return `
  <header class="testata">
    <div><h1>Rendiconto</h1><p class="sync"></p></div>
    ${selettoreMesi(mese)}
  </header>
  <div class="filtri">
    <button data-azione="filtro" data-tipo="" class="${filtroTipo ? '' : 'sel'}">Tutti</button>
    ${TIPI.map(tp => `<button data-azione="filtro" data-tipo="${tp.k}" class="t-${tp.k} ${filtroTipo === tp.k ? 'sel' : ''}">${tp.nome}</button>`).join('')}
  </div>
  <div class="rendiconto">
    <div class="lista">${elencoMovimenti(m, { filtro: filtroTipo })}</div>
    <aside class="somme">
      <h2 class="sezione">Totali per colonna</h2>
      <table>
        ${TIPI.map(tp => `<tr><th><span class="pallino t-${tp.k}"></span>${tp.nome}</th><td>${euro(t.somme[tp.k])}</td></tr>`).join('')}
        <tr class="riga-tot"><th>Spese di casa</th><td>${euro(t.casa)}</td></tr>
        <tr class="riga-tot"><th>Spese di Walter</th><td>${euro(t.walter)}</td></tr>
        <tr class="riga-tot"><th>${t.dovuto < 0 ? 'Walter deve a Chiara' : 'Chiara deve a Walter'}</th><td>${euro(Math.abs(t.dovuto))}</td></tr>
      </table>
    </aside>
  </div>`;
}

function vistaMesi() {
  const st = stato();
  const mesi = Object.values(st.mesi).sort((a, b) => b.mese.localeCompare(a.mese));
  const ultimo = mesi[0] ? mesi[0].mese : null;
  const prossimo = ultimo ? meseSucc(ultimo) : meseOggi();
  return `
  <header class="testata">
    <div><h1>Mesi</h1><p class="sync"></p></div>
    <button class="btn secondario" data-azione="apri-mese" data-mese="${prossimo}">Apri ${esc(nomeMese(prossimo))}</button>
  </header>
  <p class="spiega">Chiudi un mese solo quando hai inserito tutto: il debito di Chiara passa al mese dopo come residuo. Intanto puoi già segnare le spese del mese nuovo.</p>
  <div class="schede-mesi">
  ${mesi.length ? mesi.map(m => {
    const t = totali(m.righe);
    return `<article class="scheda-mese ${m.stato}">
      <button class="scheda-testa" data-azione="vedi-mese" data-mese="${m.mese}">
        <h2>${esc(nomeMese(m.mese))}</h2>
        <span class="stato-mese">${m.stato === 'chiuso' ? '<svg class="ic-mini"><use href="#i-lucchetto"/></svg>Chiuso' : 'Aperto'}</span>
      </button>
      <dl>
        <div><dt>Casa</dt><dd>${euro(t.casa)}</dd></div>
        <div><dt>Walter</dt><dd>${euro(t.walter)}</dd></div>
        <div><dt>${t.dovuto < 0 ? 'Walter deve' : 'Chiara deve'}</dt><dd>${euro(Math.abs(t.dovuto))}</dd></div>
      </dl>
      <div class="azioni">
        ${m.stato === 'aperto'
          ? `<a class="btn primario" href="#/chiudi/${m.mese}">Chiudi il mese</a>`
          : `<button class="btn secondario" data-azione="riapri" data-mese="${m.mese}">Riapri</button>`}
      </div>
    </article>`;
  }).join('') : '<p class="vuoto">Nessun mese ancora.</p>'}
  </div>`;
}

function foglioChiudi(mese) {
  const st = stato(), m = st.mesi[mese];
  if (!m) return '';
  const t = totali(m.righe), succ = meseSucc(mese);
  return `<div class="velo" data-azione="chiudi-foglio"></div>
  <div class="pannello" role="dialog" aria-modal="true" aria-labelledby="tit-chiudi">
    <header class="pannello-testa"><h2 id="tit-chiudi">Chiudere ${esc(nomeMese(mese))}?</h2>
      <button class="icona" data-azione="chiudi-foglio" aria-label="Annulla"><svg><use href="#i-chiudi"/></svg></button></header>
    <div class="pannello-corpo">
      <dl class="riassunto">
        <div><dt>Spese di casa</dt><dd>${euro(t.casa)}</dd></div>
        <div><dt>Spese di Walter</dt><dd>${euro(t.walter)}</dd></div>
        <div class="forte"><dt>${t.dovuto < 0 ? 'Walter deve a Chiara' : 'Chiara deve a Walter'}</dt><dd>${euro(Math.abs(t.dovuto))}</dd></div>
      </dl>
      <p>Questa cifra diventa il <strong>residuo di ${esc(nomeMese(succ))}</strong>. Dopo la chiusura il mese non si modifica più, ma puoi sempre riaprirlo dalla pagina Mesi.</p>
    </div>
    <footer class="pannello-piede">
      <button class="btn secondario" data-azione="chiudi-foglio">Annulla</button>
      <button class="btn primario" data-azione="conferma-chiudi" data-mese="${mese}">Chiudi il mese</button>
    </footer>
  </div>`;
}

function suggerimenti(tipo) {
  const conta = new Map();
  Object.values(stato().mesi).forEach(m => m.righe.forEach(r => {
    if (r.tipo !== tipo || inizioMese(r) || !r.voce) return;
    const v = r.voce.trim(); conta.set(v, (conta.get(v) || 0) + 1);
  }));
  const usati = [...conta.entries()].sort((a, b) => b[1] - a[1]).map(x => x[0]);
  const tutti = [...new Set(usati.concat(SUGGERIMENTI_BASE[tipo] || []))];
  return tutti.slice(0, 8);
}

function foglioMovimento({ tipo, mese, id }) {
  const st = stato();
  let r = null, nuovo = true;
  if (id) {
    const m = st.mesi[mese];
    r = m && m.righe.find(x => x.id === decodeURIComponent(id));
    if (!r || m.stato === 'chiuso') return '';
    tipo = r.tipo; nuovo = false;
  }
  const aperti = mesiAperti();
  if (nuovo) {
    const sel = meseMostrato();
    mese = aperti.includes(sel) ? sel : (aperti.includes(meseOggi()) ? meseOggi() : aperti[aperti.length - 1] || meseOggi());
  }
  const residuo = r && r.id.startsWith('residuo-');
  const tp = TIPO[tipo];
  const scegliMese = aperti.length > 1 && !residuo && !(r && inizioMese(r));
  return `<div class="velo" data-azione="chiudi-foglio"></div>
  <form class="pannello t-${tipo}" id="modulo" role="dialog" aria-modal="true" aria-labelledby="tit-mov" autocomplete="off"
        data-nuovo="${nuovo}" data-id="${r ? esc(r.id) : ''}" data-mese-orig="${esc(mese)}">
    <header class="pannello-testa colorata">
      <span class="ic"><svg><use href="#i-${tipo}"/></svg></span>
      <div><h2 id="tit-mov">${residuo ? 'Residuo mese precedente' : esc(tp.nome)}</h2><p>${residuo ? 'Quanto Chiara doveva a fine mese scorso' : esc(tp.desc)}</p></div>
      <button type="button" class="icona" data-azione="chiudi-foglio" aria-label="Chiudi"><svg><use href="#i-chiudi"/></svg></button>
    </header>
    <div class="pannello-corpo">
      <label class="campo-importo">
        <span>Importo</span>
        <div><span class="valuta">€</span><input name="importo" inputmode="decimal" enterkeyhint="done" placeholder="0,00" autofocus required
          value="${r ? String(r.importo).replace('.', ',') : ''}"></div>
      </label>
      ${residuo ? '' : `
      <label class="campo">
        <span>Causale</span>
        <input name="voce" placeholder="Es. spesa, pranzo fuori…" value="${r ? esc(r.voce) : ''}" maxlength="80">
      </label>
      <div class="chips">${suggerimenti(tipo).map(s => `<button type="button" data-azione="suggerito" data-voce="${esc(s)}">${esc(s)}</button>`).join('')}</div>
      ${!nuovo ? `<fieldset class="campo"><legend>Tipo</legend><div class="tipi-scelta">${TIPI.map(t => `
        <label class="t-${t.k}"><input type="radio" name="tipo" value="${t.k}" ${t.k === tipo ? 'checked' : ''}><span>${t.nome}</span></label>`).join('')}</div></fieldset>`
        : `<input type="hidden" name="tipo" value="${tipo}">`}
      <div class="riga-campi">
        ${scegliMese ? `<fieldset class="campo"><legend>Mese</legend><div class="segmenti">${aperti.map(a => `
          <label><input type="radio" name="mese" value="${a}" ${a === mese ? 'checked' : ''}><span>${esc(nomeMese(a))}</span></label>`).join('')}</div></fieldset>`
          : `<input type="hidden" name="mese" value="${mese}"><p class="mese-fisso">Mese: <strong>${esc(nomeMese(mese))}</strong></p>`}
        <label class="campo campo-data"><span>Data</span><input type="date" name="data" value="${r ? r.data : oggi()}"></label>
      </div>`}
      ${residuo ? `<input type="hidden" name="tipo" value="WC"><input type="hidden" name="mese" value="${mese}"><input type="hidden" name="voce" value="${esc(r.voce)}"><input type="hidden" name="data" value="${r.data}">` : ''}
      <p class="errore-campo" id="errore-modulo" hidden></p>
    </div>
    <footer class="pannello-piede">
      ${!nuovo && !residuo ? `<button type="button" class="btn pericolo" data-azione="elimina">Elimina</button>` : '<span></span>'}
      <button type="submit" class="btn primario grande">${nuovo ? 'Registra' : 'Salva'}</button>
    </footer>
  </form>`;
}

function inviaModulo(form) {
  const d = new FormData(form);
  const importo = leggiImporto(d.get('importo'));
  const err = $('#errore-modulo');
  if (!isFinite(importo) || importo === 0) { err.textContent = 'Scrivi un importo, per esempio 12,50'; err.hidden = false; form.importo.focus(); return; }
  const tipo = d.get('tipo'), mese = d.get('mese'), voce = String(d.get('voce') || '').trim();
  const data = d.get('data') || oggi();
  const nuovo = form.dataset.nuovo === 'true';
  const meseOrig = form.dataset.meseOrig;
  let ops;
  if (nuovo) ops = [{ op: 'aggiungi', id: nuovoId(), mese, tipo, importo, voce, data }];
  else if (mese !== meseOrig) {
    ops = [{ op: 'elimina', id: form.dataset.id, mese: meseOrig }, { op: 'aggiungi', id: nuovoId(), mese, tipo, importo, voce, data }];
  } else ops = [{ op: 'modifica', id: form.dataset.id, mese, tipo, importo, voce, data }];
  if (esegui(ops)) {
    if (nuovo && mese !== meseMostrato()) archivio.meseSel = mese;
    avviso(`${nuovo ? 'Registrato' : 'Salvato'}: ${euro(importo)}${voce ? ' · ' + voce : ''}${mesiAperti().length > 1 ? ' · ' + nomeMese(mese) : ''}`);
    chiudiFoglio();
  }
}

/* ================= impostazioni ================= */

function vistaImpostazioni() {
  return `<div class="impostazioni">
  <header class="testata"><div><h1>Impostazioni</h1><p class="sync"></p></div></header>
  <section class="riquadro">
    <h2>Foglio Google</h2>
    <p class="spiega" id="stato-collegamento"></p>
    <form id="modulo-collega" class="colonna-campi" autocomplete="off">
      <label class="campo"><span>Indirizzo dello script</span><input name="url" placeholder="https://script.google.com/macros/s/…/exec" inputmode="url"></label>
      <label class="campo"><span>Codice di accesso</span><input name="codice" placeholder="Lo mostra il foglio, menu Bubu Spese"></label>
      <div class="azioni"><button class="btn primario" type="submit">Collega e prova</button>
      <button class="btn secondario" type="button" data-azione="sincronizza">Sincronizza ora</button></div>
    </form>
    <div class="link-collega" id="link-collega" hidden>
      <h3>Link di collegamento</h3>
      <p class="spiega">Salvalo nei <strong>preferiti</strong> del browser: i preferiti non si cancellano insieme ai dati di navigazione. Aprendolo, l'app si ricollega da sola al foglio. Funziona anche su un altro dispositivo.</p>
      <div class="azioni">
        <a class="btn primario" id="link-preferito" title="Trascinalo nella barra dei preferiti">★ Bubu Spese</a>
        <button class="btn secondario" type="button" data-azione="copia-link">Copia il link</button>
      </div>
      <p class="spiega piccolo">Computer: trascina il pulsante «★ Bubu Spese» nella barra dei preferiti, oppure clic destro sul pulsante → «Aggiungi link ai segnalibri» (Firefox). Telefono: «Copia il link» e salvalo in una nota. Contiene il codice di accesso: non condividerlo.</p>
    </div>
  </section>
  <section class="riquadro">
    <h2>Voci fisse</h2>
    <p class="spiega">Le spese che si ripetono ogni mese. Vengono inserite da sole quando si apre un mese nuovo; le cifre poi si possono cambiare.</p>
    <div id="elenco-fisse"></div>
    <div class="azioni">
      <button class="btn secondario" data-azione="aggiungi-fissa">Aggiungi voce</button>
      <button class="btn primario" data-azione="salva-fisse">Salva voci fisse</button>
    </div>
  </section>
  <section class="riquadro">
    <h2>Questo dispositivo</h2>
    <p class="spiega" id="info-dispositivo"></p>
    <div class="azioni"><button class="btn secondario" data-azione="esporta">Scarica una copia dei dati</button></div>
  </section>
  </div>`;
}

function rigaFissa(v) {
  return `<div class="riga-fissa">
    <input class="f-voce" value="${esc(v.voce)}" placeholder="Voce (es. Affitto)" aria-label="Voce">
    <select class="f-tipo" aria-label="Tipo">${TIPI.map(t => `<option value="${t.k}" ${t.k === v.tipo ? 'selected' : ''}>${t.nome}</option>`).join('')}</select>
    <input class="f-importo" inputmode="decimal" value="${v.importo ? String(v.importo).replace('.', ',') : ''}" placeholder="0,00" aria-label="Importo">
    <button class="icona" data-azione="togli-fissa" aria-label="Togli"><svg><use href="#i-chiudi"/></svg></button>
  </div>`;
}

function aggiornaImpostazioni() {
  const f = $('#modulo-collega');
  if (f && document.activeElement && !f.contains(document.activeElement)) {
    f.url.value = archivio.conf.url; f.codice.value = archivio.conf.codice;
  }
  const s = testoSync();
  $('#stato-collegamento').textContent = collegato()
    ? `Collegato. ${s.testo}.`
    : 'Non collegato: per ora i dati restano solo su questo dispositivo. Collega il foglio per averli al sicuro e vederli anche dal computer.';
  const lc = $('#link-collega');
  lc.hidden = !collegato();
  if (collegato()) $('#link-preferito').href = linkCollegamento();
  const el = $('#elenco-fisse');
  if (el && !el.contains(document.activeElement)) el.innerHTML = stato().fisse.map(rigaFissa).join('') || '<p class="vuoto">Nessuna voce fissa.</p>';
  const d = document.documentElement.dataset;
  $('#info-dispositivo').textContent = `Riconosciuto come ${d.dispositivo} (${innerWidth}×${innerHeight}, ${d.tocco === 'si' ? 'schermo touch' : 'mouse e tastiera'})${d.installata === 'si' ? ', app installata' : ''}. La grafica si adatta da sola.`;
}

/** Link che contiene indirizzo e codice (dopo il #, quindi non arriva mai a GitHub). */
function linkCollegamento() {
  const dati = btoa(unescape(encodeURIComponent(JSON.stringify({ u: archivio.conf.url, c: archivio.conf.codice }))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return location.origin + location.pathname + '#collega=' + dati;
}

/** All'apertura: se l'indirizzo contiene #collega=…, mi collego da solo. */
function leggiLinkCollegamento() {
  const m = location.hash.match(/^#collega=([\w-]+)/);
  if (!m) return false;
  history.replaceState(null, '', location.pathname + '#/');
  try {
    const b = m[1].replace(/-/g, '+').replace(/_/g, '/');
    const { u, c } = JSON.parse(decodeURIComponent(escape(atob(b + '==='.slice((b.length + 3) % 4)))));
    if (u === archivio.conf.url && c === archivio.conf.codice) { salva(); return false; } // già collegato
    collega(u, c);
    return true;
  } catch (e) { avviso('Link di collegamento non valido', 'errore'); return false; }
}

async function collega(url, codice) {
  url = String(url || '').trim(); codice = String(codice || '').trim();
  if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) { avviso('L\'indirizzo deve iniziare con https://script.google.com/', 'errore'); return; }
  if (!codice) { avviso('Manca il codice di accesso', 'errore'); return; }
  const locali = Object.values(archivio.server.mesi).reduce((n, m) => n + m.righe.filter(r => !inizioMese(r)).length, 0);
  // stesso foglio: tengo le spese non ancora inviate
  let daInviare = collegato() && url === archivio.conf.url ? archivio.coda.slice() : [];
  if (!collegato() && locali) {
    const invia = confirm(`Su questo dispositivo ci sono ${locali} movimenti registrati prima del collegamento.\n\nOK = copiali nel foglio Google\nAnnulla = lasciali perdere`);
    if (invia) daInviare = ricostruisciOps(archivio.server);
  }
  archivio.conf = { url, codice };
  archivio.server = { mesi: {}, fisse: [] };
  archivio.coda = daInviare;
  cacheStato = null; salva();
  avviso('Provo il collegamento…');
  await sincronizza();
  if (sync.errore) avviso('Collegamento non riuscito: ' + sync.errore, 'errore');
  else { avviso('Collegato al foglio Google'); controllaMeseCorrente(); }
}

/** Trasforma i dati locali in operazioni da mandare al foglio. */
function ricostruisciOps(st) {
  const ops = [{ op: 'fisse', voci: st.fisse }];
  Object.values(st.mesi).sort((a, b) => a.mese.localeCompare(b.mese)).forEach(m => {
    ops.push({ op: 'apri', mese: m.mese });
    m.righe.forEach(r => ops.push({ op: inizioMese(r) ? 'modifica' : 'aggiungi', mese: m.mese, ...r }));
    if (m.stato === 'chiuso') ops.push({ op: 'chiudi', mese: m.mese });
  });
  return ops;
}

function esporta() {
  const blob = new Blob([JSON.stringify(stato(), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `bubu-spese-${oggi()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ================= avvisi ================= */

let timerAvviso;
function avviso(testo, tipo = '') {
  const el = $('#avviso');
  el.textContent = testo; el.className = 'avviso visibile ' + tipo;
  clearTimeout(timerAvviso);
  timerAvviso = setTimeout(() => { el.className = 'avviso ' + tipo; }, tipo === 'errore' ? 5000 : 2600);
}

/* ================= eventi ================= */

document.addEventListener('click', e => {
  const el = e.target.closest('[data-azione]');
  if (!el) return;
  const az = el.dataset.azione;
  switch (az) {
    case 'scegli-mese': archivio.meseSel = el.dataset.mese; salva(); disegna(); break;
    case 'vedi-mese': archivio.meseSel = el.dataset.mese; salva(); vai('#/'); break;
    case 'filtro': filtroTipo = el.dataset.tipo; disegna(); break;
    case 'chiudi-foglio': chiudiFoglio(); break;
    case 'suggerito': { const f = $('#modulo'); f.voce.value = el.dataset.voce; if (!f.importo.value) f.importo.focus(); break; }
    case 'elimina': {
      const f = $('#modulo');
      if (confirm('Eliminare questo movimento?')) {
        if (esegui({ op: 'elimina', id: f.dataset.id, mese: f.dataset.meseOrig })) { avviso('Movimento eliminato'); chiudiFoglio(); }
      }
      break;
    }
    case 'conferma-chiudi': {
      const mese = el.dataset.mese;
      if (esegui({ op: 'chiudi', mese })) {
        archivio.meseSel = meseSucc(mese); salva();
        avviso(`${nomeMese(mese)} chiuso`);
        vistaPrincipale = 'home'; history.replaceState(null, '', '#/'); disegna();
      }
      break;
    }
    case 'riapri':
      if (confirm(`Riaprire ${nomeMese(el.dataset.mese)}? Quando lo richiudi, il residuo del mese dopo si aggiorna.`)) esegui({ op: 'riapri', mese: el.dataset.mese });
      break;
    case 'apri-mese': esegui({ op: 'apri', mese: el.dataset.mese }); avviso(`${nomeMese(el.dataset.mese)} aperto`); break;
    case 'sincronizza': if (collegato()) sincronizza(); else avviso('Prima collega il foglio Google'); break;
    case 'aggiungi-fissa': {
      const elenco = $('#elenco-fisse'); const vuoto = elenco.querySelector('.vuoto'); if (vuoto) vuoto.remove();
      elenco.insertAdjacentHTML('beforeend', rigaFissa({ voce: '', tipo: 'WP', importo: 0 }));
      elenco.lastElementChild.querySelector('.f-voce').focus();
      break;
    }
    case 'togli-fissa': el.closest('.riga-fissa').remove(); break;
    case 'salva-fisse': {
      const voci = [...document.querySelectorAll('.riga-fissa')].map(r => ({
        voce: r.querySelector('.f-voce').value.trim(), tipo: r.querySelector('.f-tipo').value,
        importo: leggiImporto(r.querySelector('.f-importo').value) || 0
      })).filter(v => v.voce);
      const ops = [{ op: 'fisse', voci }];
      const mc = stato().mesi[meseOggi()];
      if (mc && mc.stato === 'aperto' && !mc.righe.some(r => r.id.startsWith('fissa-')) && voci.length &&
        confirm(`Aggiungere queste voci fisse anche a ${nomeMese(meseOggi())}?`)) {
        voci.forEach((v, i) => ops.push({ op: 'aggiungi', id: `fissa-${meseOggi()}-${i}`, mese: meseOggi(), data: meseOggi() + '-01', ...v }));
      }
      document.activeElement && document.activeElement.blur();
      if (esegui(ops)) avviso('Voci fisse salvate');
      break;
    }
    case 'esporta': esporta(); break;
    case 'copia-link':
      navigator.clipboard.writeText(linkCollegamento())
        .then(() => avviso('Link copiato: incollalo nei preferiti o mandalo all\'altro dispositivo'))
        .catch(() => prompt('Copia questo link:', linkCollegamento()));
      break;
  }
});

document.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.id === 'modulo') inviaModulo(e.target);
  if (e.target.id === 'modulo-collega') collega(e.target.url.value, e.target.codice.value);
});

document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#foglio').hidden) chiudiFoglio(); });

let hashPrecedente = location.hash;
window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#collega=')) { leggiLinkCollegamento(); disegna(); return; }
  const { vista } = rotta();
  // i pannelli (nuovo, modifica, chiudi) si chiudono con il tasto Indietro del telefono
  if (['nuovo', 'modifica', 'chiudi'].includes(vista) && !(history.state && history.state.foglio)) {
    history.replaceState({ foglio: true }, '', location.hash);
  }
  hashPrecedente = location.hash;
  disegna();
  if (!['nuovo', 'modifica', 'chiudi'].includes(vista)) $('#vista').focus({ preventScroll: true });
});

window.addEventListener('resize', () => { if (rilevaDispositivo()) disegna(); });
window.addEventListener('online', () => { sync.errore = ''; sincronizza(); });
window.addEventListener('offline', () => { sync.errore = 'Senza rete'; disegnaSync(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { controllaMeseCorrente(); sincronizza(); }
});
setInterval(() => { if (document.visibilityState === 'visible') sincronizza(); }, 60000);

/** Il mese di oggi deve esistere: se manca lo apro (con voci fisse e residuo). */
function controllaMeseCorrente() {
  if (collegato() && !archivio.ultimaSync) return; // aspetto di aver letto il foglio
  if (!stato().mesi[meseOggi()]) esegui({ op: 'apri', mese: meseOggi() });
}

/* ================= avvio ================= */

rilevaDispositivo();
const daLink = leggiLinkCollegamento();
if (['nuovo', 'modifica', 'chiudi'].includes(rotta().vista)) history.replaceState(null, '', '#/');
disegna();
if (!daLink) { controllaMeseCorrente(); sincronizza().then(controllaMeseCorrente); }

// chiede al browser di non cancellare mai i dati dell'app (indirizzo, codice, spese non ancora inviate)
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
