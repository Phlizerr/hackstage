// The templates UAN offers when a page is created: what a festival team writes every edition. Pages are blocks (docs-editor.js);
// databases carry their properties and views (docs-db.js). The organization's own templates (pages marked as templates) come
// from the database and are listed next to these.
import { tr } from '../lib.js';

const b = (t, x, more = {}) => ({ t, x, ...more });
const opt = (...names) => names.map((name, i) => ({ id: `o${i + 1}`, name, color: ['sand', 'sun', 'ok', 'sea', 'ink', 'bad'][i % 6] }));

export const TEMPLATES = [
  { key: 'blank', icon: 'doc', title: '', name: tr('Pagină goală'), sub: tr('Începe de la zero'), blocks: [] },
  { key: 'safety', icon: 'shield', cls: 'safety', name: tr('Plan de siguranță'), sub: tr('Capacități, porți, evacuare, cine decide'), title: tr('Plan de siguranță'), blocks: [
    b('p', tr('Planul de siguranță al ediției. Se trimite autorităților înainte de festival.')),
    b('h1', tr('Capacități pe zone')), b('table', '', { rows: [[tr('Zona'), tr('Capacitate'), tr('Responsabil')], ['', '', ''], ['', '', '']] }),
    b('h1', tr('Porți și program')), b('ul', ''), b('h1', tr('Evacuare')), b('ol', tr('Opriți programul de la regia centrală.')), b('ol', tr('Anunț pe ecrane și în sonorizare.')), b('ol', ''),
    b('callout', tr('<b>Vreme:</b> peste ce viteză a vântului se oprește programul și cine decide.')), b('h1', tr('Cine decide')), b('ul', '') ] },
  { key: 'meeting', icon: 'people', name: tr('Ședință de producție'), sub: tr('Prezenți, decizii, sarcini cu responsabil'), title: tr('Ședința din …'), blocks: [
    b('p', tr('Prezenți: ')), b('h2', tr('Decizii')), b('ul', ''), b('h2', tr('De făcut')), b('todo', ''), b('h2', tr('Data viitoare')), b('p', '') ] },
  { key: 'runsheet', icon: 'calendar', name: tr('Program pe ore'), sub: tr('O zi de festival, oră cu oră'), title: tr('Program pe ore · ziua 1'), blocks: [
    b('table', '', { rows: [[tr('Ora'), tr('Ce se întâmplă'), tr('Unde'), tr('Cine răspunde')], ['14:00', tr('Briefing echipe'), tr('Cortul de producție'), ''], ['16:00', tr('Se deschid porțile'), tr('Nord, Sud'), ''], ['', '', '', '']] }),
    b('callout', tr('Orice schimbare de oră se anunță coordonatorilor de porți și regiei.')) ] },
  { key: 'supplier', icon: 'truck', name: tr('Brief furnizor'), sub: tr('Ce livrează, când, la ce dană'), title: tr('Brief furnizor · …'), blocks: [
    b('h2', tr('Ce livrează')), b('p', ''), b('h2', tr('Livrare și montaj')), b('table', '', { rows: [[tr('Ziua'), tr('Ora'), tr('Dana'), tr('Camioane')], ['', '', '', '']] }),
    b('h2', tr('Cerințe pe teren')), b('todo', tr('Asigurare de răspundere civilă primită')), b('todo', tr('Lista oamenilor pentru acreditare')), b('todo', tr('Numerele de înmatriculare pentru permisele de acces')),
    b('h2', tr('Contact pe teren')), b('p', '') ] },
  { key: 'incident', icon: 'medical', cls: 'safety', name: tr('Raport de incident'), sub: tr('Ce, unde, când, ce s-a făcut'), title: tr('Incident · …'), blocks: [
    b('table', '', { rows: [[tr('Când'), tr('Unde'), tr('Raportat de')], ['', '', '']] }), b('h2', tr('Ce s-a întâmplat')), b('p', ''),
    b('h2', tr('Ce s-a făcut')), b('ol', ''), b('h2', tr('Ce urmează')), b('todo', '') ] },
  { key: 'debrief', icon: 'star', name: tr('Raport după ediție'), sub: tr('Cifre, ce a mers, ce schimbăm'), title: tr('Raport după ediție'), blocks: [
    b('h1', tr('Cifrele ediției')), b('table', '', { rows: [[tr('Ce'), tr('Plan'), tr('Realizat')], [tr('Bilete vândute'), '', ''], [tr('Intrări'), '', ''], [tr('Incidente'), '', '']] }),
    b('h1', tr('Ce a mers bine')), b('ul', ''), b('h1', tr('Ce schimbăm la ediția următoare')), b('todo', '') ] },
  { key: 'handbook', icon: 'book', name: tr('Manual pentru echipă'), sub: tr('Ce trebuie să știe oricine vine în tură'), title: tr('Manualul …'), blocks: [
    b('h1', tr('Înainte de festival')), b('todo', ''), b('h1', tr('În ziua turei')), b('ol', ''), b('toggle', tr('Dacă nu poți ajunge la tură')), b('p', '', { i: 1 }) ] },
  { key: 'contracts', icon: 'contract', db: true, cls: 'contracts', name: tr('Contracte furnizori'), sub: tr('Bază de date: stare, valoare, termen, responsabil'), title: tr('Contracte furnizori'),
    schema: [{ id: 'st', name: tr('Stare'), type: 'select', options: opt(tr('Ciornă'), tr('În negociere'), tr('Semnat'), tr('Plătit')) },
      { id: 'val', name: tr('Valoare'), type: 'money' }, { id: 'due', name: tr('Termen'), type: 'date' }, { id: 'own', name: tr('Responsabil'), type: 'person' }, { id: 'sup', name: tr('Furnizor'), type: 'text' }],
    views: [{ id: 'v1', name: tr('Toate'), type: 'table', sort: { prop: 'due', dir: 'asc' } }, { id: 'v2', name: tr('Pe stări'), type: 'board', group: 'st' }, { id: 'v3', name: tr('Termene'), type: 'calendar', date: 'due' }] },
  { key: 'tasks', icon: 'check', db: true, name: tr('Sarcinile departamentului'), sub: tr('Bază de date: tablou pe stări și calendar'), title: tr('Sarcini · …'),
    schema: [{ id: 'st', name: tr('Stare'), type: 'select', options: opt(tr('De făcut'), tr('În lucru'), tr('Blocat'), tr('Gata')) },
      { id: 'own', name: tr('Responsabil'), type: 'person' }, { id: 'due', name: tr('Termen'), type: 'date' }, { id: 'pri', name: tr('Prioritate'), type: 'select', options: opt(tr('Normală'), tr('Mare')) }],
    views: [{ id: 'v1', name: tr('Tablou'), type: 'board', group: 'st' }, { id: 'v2', name: tr('Listă'), type: 'table', sort: { prop: 'due', dir: 'asc' } }, { id: 'v3', name: tr('Calendar'), type: 'calendar', date: 'due' }] },
  { key: 'advancing', icon: 'music', db: true, name: tr('Advancing artiști'), sub: tr('Bază de date: scenă, zi, rider, hotel, transport'), title: tr('Advancing artiști'),
    schema: [{ id: 'stg', name: tr('Scenă'), type: 'select', options: opt('Main Stage', 'Stage B', 'Beach Stage') }, { id: 'day', name: tr('Ziua'), type: 'date' },
      { id: 'rid', name: tr('Rider primit'), type: 'checkbox' }, { id: 'htl', name: tr('Hotel'), type: 'checkbox' }, { id: 'trn', name: tr('Transport'), type: 'checkbox' },
      { id: 'own', name: tr('Responsabil'), type: 'person' }],
    views: [{ id: 'v1', name: tr('Toți'), type: 'table', sort: { prop: 'day', dir: 'asc' } }, { id: 'v2', name: tr('Pe scene'), type: 'board', group: 'stg' }, { id: 'v3', name: tr('Pe zile'), type: 'calendar', date: 'day' }] },
];
