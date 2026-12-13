// Page icons for UAN docs: one line-drawn set in the product's stroke, picked for what a festival team writes about.
import { tr } from '../lib.js';

const P = {
  doc: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>',
  shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
  stage: '<path d="M3 20h18M5 20V9l7-5 7 5v11"/><path d="M9 20v-6h6v6"/>',
  ticket: '<path d="M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4z"/><path d="M14 7v10" stroke-dasharray="2 2"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.5"/><path d="M15.5 14.2c2.9.4 5.5 2.6 5.5 5.8"/>',
  truck: '<path d="M2 6h11v10H2zM13 9h4l4 4v3h-8"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
  contract: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 9h6M9 13h6M9 17l2-1.5 1.5 1.5 2.5-2"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  megaphone: '<path d="M3 10v4h3l8 4V6L6 10z"/><path d="M17 9a4 4 0 0 1 0 6M6 14l1 5h3l-1-4"/>',
  money: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 9v.01M18 15v.01"/>',
  map: '<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
  check: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M8 12l3 3 5-6"/>',
  book: '<path d="M4 4h6a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4z"/><path d="M20 4h-4a3 3 0 0 0-3 3"/><path d="M20 4v14h-5"/>',
  gate: '<path d="M4 21V5l4-2 4 2 4-2 4 2v16"/><path d="M4 10h16M8 21v-7h8v7"/>',
  medical: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16"/>',
  file: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/>',
  live: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
};
export const ICON_NAMES = { doc: tr('Document'), shield: tr('Siguranță'), stage: tr('Scenă'), ticket: tr('Bilete'), people: tr('Oameni'), truck: tr('Logistică'),
  contract: tr('Contract'), calendar: tr('Calendar'), megaphone: tr('Anunțuri'), money: tr('Bani'), map: tr('Hartă'), check: tr('De făcut'), book: tr('Manual'),
  gate: tr('Porți'), medical: tr('Medical'), music: tr('Artiști'), bolt: tr('Energie'), star: tr('Important') };
export const icon = (name, size = 20) => `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.doc}</svg>`;
// covers: the edition's own colour first, then a few calm fields
export const COVERS = { edition: tr('Culoarea ediției'), ink: tr('Noapte'), sun: tr('Răsărit'), sand: tr('Nisip'), sea: tr('Mare'), none: tr('Fără') };
export const coverColor = (key, accent) => ({ edition: accent || '#111214', ink: '#111214', sun: '#ff5a1f', sand: '#e9e3d6', sea: '#1d4e89' }[key] || null);
