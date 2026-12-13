// Admission rules (spec ADM-1…ADM-5): may this ticket or credential enter here, now? One pure function, so the gate
// phone gives the same answer online and offline. Used by the gate simulator on the ADM page and in the console.
//   item: { kind: 'ticket' | 'credential', name, days: null (every day) | [day numbers], areas: [area keys],
//           entries: max entries a day (null = no limit), exits: max exits a day (null = no limit), status }
//   at:   { gate: { name, area, kind: 'fans' | 'staff' | 'vip' | 'vehicles' }, day, dir: 'in' | 'out',
//           history: [{ day, dir, ok }] for this ticket or credential }
// Returns { ok, verdict, why, todo, left } in plain Romanian for the scanner.
import { tr } from './i18n.js';

export function decide(item, at, site = SAMPLE) {
  const dayName = (n) => (site.days.find((d) => d.no === n) || { label: `ziua ${n}` }).label;
  const areaName = (k) => (site.areas.find((a) => a.key === k) || { name: k }).name;
  const today = (at.history || []).filter((h) => h.day === at.day && h.ok);
  const ins = today.filter((h) => h.dir === 'in').length, outs = today.filter((h) => h.dir === 'out').length;
  const inside = ins > outs;
  const no = (verdict, why, todo) => ({ ok: false, verdict, why, todo });
  if (item.status === 'revoked') return no(tr('Revocat'), item.kind === 'credential' ? tr('Acreditarea a fost retrasă (persoana a plecat din echipă sau evenimentul s-a încheiat).') : tr('Biletul a fost revândut: codul vechi nu mai e valabil.'), tr('Nu lăsa persoana să intre. Trimite-o la punctul de acreditare / casa de bilete.'));
  if (item.status === 'listed') return no(tr('Pus la revânzare'), tr('Biletul e scos la vânzare de proprietar, deci nu intră.'), tr('Proprietarul își retrage anunțul din telefon, apoi scanezi din nou.'));
  if (item.days && !item.days.includes(at.day)) {
    return no(tr('Nu e valabil azi'), tr`${item.name} e valabil ${item.days.length === 1 ? tr`doar în ${dayName(item.days[0])}` : tr`în ${item.days.map(dayName).join(', ')}`}. Azi e ${dayName(at.day)}.`, tr('Explică pe scurt și trimite persoana la casa de bilete pentru un bilet de azi.'));
  }
  const staffGate = at.gate.kind === 'staff' || at.gate.kind === 'vehicles';
  if (item.kind === 'credential' && at.gate.kind === 'fans') return no(tr('Poarta greșită'), tr('Acreditările intră pe porțile de staff, nu pe cele de public.'), tr`Trimite persoana la ${site.staffGate || tr('poarta de staff')}.`);
  if (item.kind === 'ticket' && staffGate) return no(tr('Poarta greșită'), tr('Pe această poartă intră doar echipa și furnizorii.'), tr('Trimite fanul la cea mai apropiată poartă de public.'));
  if (!item.areas.includes(at.gate.area)) {
    return no(tr('Fără acces în zonă'), tr`Poarta duce în ${areaName(at.gate.area)}; ${item.name} dă acces în ${item.areas.map(areaName).join(', ')}.`, tr('Arată-i drumul spre zona lui. Nu e o fraudă: e doar poarta greșită.'));
  }
  if (at.dir === 'in') {
    if (inside) return no(tr('Deja înăuntru'), tr('Ultima scanare de azi a fost o intrare, fără ieșire după ea.'), tr('Poate fi o captură de ecran: cere actul de identitate și cheamă coordonatorul dacă numele nu se potrivește.'));
    if (item.entries != null && ins >= item.entries) return no(tr('Limita de intrări'), tr`${item.name} are ${item.entries} intrări pe zi; le-a folosit pe toate azi.`, tr('Explică regula; mâine limita pornește de la zero.'));
    return { ok: true, verdict: tr('Valid · intrare'), why: `${item.name} · ${dayName(at.day)} · ${areaName(at.gate.area)}`, todo: tr('Lasă persoana să intre.'), left: item.entries != null ? item.entries - ins - 1 : null };
  }
  if (!inside) return no(tr('Nu e înăuntru'), tr('Nu există o intrare azi înaintea acestei ieșiri.'), tr('Probabil a intrat pe o poartă fără semnal; scanările se împacă la sincronizare. Las-o să iasă.'));
  if (item.exits != null && outs >= item.exits) return no(tr('Limita de ieșiri'), tr`${item.name} are ${item.exits} ieșiri pe zi; după ea nu mai poate reintra azi.`, tr('Spune-i că, dacă iese acum, nu mai intră azi.'));
  return { ok: true, verdict: tr('Valid · ieșire'), why: tr`Mai poate ieși de ${item.exits != null ? item.exits - outs - 1 : '∞'} ori azi.`, todo: tr('Lasă persoana să iasă.'), left: null };
}

// Beach, Please! 2027 as the platform would hold it (SITE): days, areas, gates, what each ticket and credential grants.
export const SAMPLE = {
  staffGate: tr('Poarta Staff (Sud)'),
  days: [1, 2, 3, 4, 5].map((no) => ({ no, label: `ziua ${no} (${6 + no} iul.)` })),
  areas: [
    { key: 'festival', name: tr('zona festivalului') }, { key: 'golden', name: 'Golden Circle' }, { key: 'vip', name: 'zona VIP' },
    { key: 'camping', name: 'camping' }, { key: 'backstage', name: 'backstage' }, { key: 'productie', name: tr('zona de producție') },
  ],
  gates: [
    { key: 'n1', name: 'Nord 1', area: 'festival', kind: 'fans' }, { key: 'n3', name: 'Nord 3', area: 'festival', kind: 'fans' },
    { key: 'gc', name: 'Golden Circle', area: 'golden', kind: 'fans' }, { key: 'vip', name: 'Intrarea VIP', area: 'vip', kind: 'vip' },
    { key: 'camp', name: 'Camping', area: 'camping', kind: 'fans' }, { key: 'staff', name: 'Staff (Sud)', area: 'backstage', kind: 'staff' },
    { key: 'prod', name: tr('Producție (vehicule)'), area: 'productie', kind: 'vehicles' },
  ],
  items: [
    { key: 'ga', kind: 'ticket', name: 'General Access', days: null, areas: ['festival'], entries: 3, exits: 2 },
    { key: 'day2', kind: 'ticket', name: tr('Bilet de o zi (ziua 2)'), days: [2], areas: ['festival'], entries: 3, exits: 2 },
    { key: 'gc', kind: 'ticket', name: 'Golden Circle', days: null, areas: ['festival', 'golden'], entries: 3, exits: 2 },
    { key: 'vip', kind: 'ticket', name: 'VIP', days: null, areas: ['festival', 'vip'], entries: null, exits: null },
    { key: 'camp', kind: 'ticket', name: 'Camping Pass', days: null, areas: ['camping'], entries: null, exits: null },
    { key: 'crew', kind: 'credential', name: tr('Acreditare Crew producție'), days: null, areas: ['backstage', 'productie', 'festival'], entries: null, exits: null },
    { key: 'press', kind: 'credential', name: tr('Acreditare Presă (zilele 1–2)'), days: [1, 2], areas: ['festival', 'backstage'], entries: null, exits: null },
    { key: 'revoked', kind: 'credential', name: tr('Acreditare retrasă'), days: null, areas: ['backstage'], entries: null, exits: null, status: 'revoked' },
  ],
};
