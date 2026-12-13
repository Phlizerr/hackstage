// "Contul meu": sign in, passkeys, registrations.
import { rpc, getSession, setSession, passkeysSupported, addPasskey, toast, errText, esc, ICON, $, tr } from '../lib.js';
import { signInForm } from './signin.js';

const REG_RO = { registered: tr('Înscris · aștepți tragerea la sorți'), invited: tr('Invitat · poți cumpăra'), not_selected: tr('Neselectat de data asta') };

export async function render(root) {
  root.innerHTML = `<div class="wrap page"><div class="narrow"><a class="back" href="#/wallet">${ICON.back} ${tr`Biletele mele`}</a><h1>${tr`Contul meu`}</h1><div id="acc" class="mt"></div></div></div>`;
  const box = $('#acc', root);
  const draw = async () => {
    const me = getSession() ? await rpc('account_me', { p_session: getSession() }) : { ok: false };
    if (!me.ok) {
      if (getSession()) setSession(null);
      box.className = 'card mt';
      signInForm(box, { title: tr('Intră în cont'), lead: tr('Pentru evenimentele mari cumperi cu un cont verificat. Primești un cod pe email, fără parolă.'), onDone: draw });
      return;
    }
    box.className = 'mt';
    box.innerHTML = `
      <div class="card"><div class="small">${tr`Conectat ca`}</div><h3 style="margin:2px 0 0">${esc(me.email)}</h3></div>
      <div class="card"><div class="row between"><div><h3 style="margin:0">Passkey</h3>
        <div class="small">${me.passkeys ? tr`${me.passkeys === 1 ? tr('Un passkey activ') : `${me.passkeys} passkey-uri active`}: intri cu Face ID sau amprenta.` : tr('Intri cu Face ID sau amprenta, fără cod pe email.')}</div></div></div>
        ${passkeysSupported() ? `<button class="btn ${me.passkeys ? '' : 'primary'} block mt" id="acc-pk">${me.passkeys ? tr('Adaugă încă un passkey') : tr('Adaugă un passkey')}</button>` : `<p class="tiny">${tr`Browserul acesta nu suportă passkey-uri.`}</p>`}</div>
      <div class="card"><h3>${tr`Înscrieri`}</h3>
        ${me.registrations.length ? me.registrations.map((r) => `<a class="row between" href="#/e/${esc(r.slug)}" style="text-decoration:none;padding:8px 0;border-top:1px solid var(--line)">
          <span><b>${esc(r.name)}</b><div class="tiny">${esc(REG_RO[r.status] || r.status)}</div></span>${ICON.arrow}</a>`).join('')
          : `<p class="small" style="margin:0">${tr`Nicio înscriere încă. La evenimentele mari te înscrii de pe pagina evenimentului.`}</p>`}</div>
      <button class="btn ghost block mt" id="acc-out">${tr`Ieși din cont`}</button>`;
    const pk = $('#acc-pk', box);
    if (pk) pk.onclick = async () => {
      const r = await addPasskey();
      if (r.ok) toast(tr('Passkey adăugat.'), 'ok'); else if (r.error !== 'passkey_cancelled') toast(errText(r), 'bad');
      draw();
    };
    $('#acc-out', box).onclick = async () => {
      await rpc('account_logout', { p_session: getSession() });
      setSession(null); toast(tr('Ai ieșit din cont.'), 'ok'); draw();
    };
  };
  await draw();
}
