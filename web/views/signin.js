// Fan sign-in: email code (no password), then an optional passkey for next time.
import { frontDoor, humanToken, deviceToken, setSession, passkeysSupported, addPasskey, passkeySignIn, toast, errText, esc, $, tr } from '../lib.js';

export function signInForm(box, { title = tr('Intră în cont'), lead = tr('Primești un cod pe email. Fără parolă.'), onDone }) {
  const token = deviceToken();
  let email = '';

  const askEmail = () => {
    box.innerHTML = `
      <h3>${esc(title)}</h3>
      <p class="small" style="margin-top:0">${esc(lead)}</p>
      <label for="si-email">Email</label>
      <input id="si-email" type="email" inputmode="email" autocomplete="email" placeholder="${tr`andrei@exemplu.ro`}" value="${esc(email)}" />
      <button class="btn primary block mt" id="si-send">${tr`Trimite codul`}</button>
      ${passkeysSupported() ? `<button class="btn ghost block" id="si-pk" style="margin-top:6px">${tr`Intră cu passkey`}</button>` : ''}`;
    const input = $('#si-email', box);
    input.onkeydown = (e) => { if (e.key === 'Enter') $('#si-send', box).click(); };
    $('#si-send', box).onclick = async (e) => {
      email = input.value.trim();
      if (!email) { toast(errText({ error: 'email_invalid' }), 'bad'); input.focus(); return; }
      e.target.disabled = true; e.target.textContent = tr('Se trimite…');
      const turnstile = await humanToken('signin');
      const r = await frontDoor('email_start', { email, token, turnstile });
      e.target.disabled = false; e.target.textContent = tr('Trimite codul');
      if (!r.ok) { toast(errText(r), 'bad'); return; }
      askCode(r.simulated ? r : null);
    };
    const pk = $('#si-pk', box);
    if (pk) pk.onclick = async () => {
      const r = await passkeySignIn();
      if (!r.ok) { if (r.error !== 'passkey_cancelled') toast(errText(r), 'bad'); return; }
      toast(tr('Ai intrat în cont.'), 'ok');
      onDone && onDone();
    };
  };

  const askCode = (sim) => {
    box.innerHTML = `
      <h3>${tr`Verifică emailul`}</h3>
      <p class="small" style="margin-top:0">${sim
        ? tr`Codul pentru <b style="color:var(--ink)">${esc(email)}</b> e în emailul simulat de mai jos.`
        : tr`Am trimis un cod de 6 cifre la <b style="color:var(--ink)">${esc(email)}</b>. Expiră în 10 minute.`}</p>
      ${sim ? `<div class="mailsim" aria-label="${tr`Email simulat`}">
        <div class="mailsim-tag">${tr`Prototip · email simulat`}</div>
        <div class="tiny">${tr`De la New Horizon · către ${esc(sim.to)}`}</div>
        <div class="mailsim-sub">${tr`${esc(sim.code)} este codul tău New Horizon`}</div>
        <div class="small">${tr`Codul tău este <b class="mono" style="color:var(--ink);letter-spacing:2px">${esc(sim.code)}</b>. Expiră în 10 minute.`}</div>
      </div>` : ''}
      <label for="si-code">${tr`Cod`}</label>
      <input id="si-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" class="mono" style="font-size:22px;letter-spacing:6px" value="${esc(sim ? sim.code : '')}" />
      <button class="btn primary block mt" id="si-verify">${tr`Intră`}</button>
      <button class="btn ghost block" id="si-back" style="margin-top:6px">${tr`Folosește alt email`}</button>`;
    const input = $('#si-code', box);
    input.focus();
    input.onkeydown = (e) => { if (e.key === 'Enter') $('#si-verify', box).click(); };
    $('#si-back', box).onclick = askEmail;
    $('#si-verify', box).onclick = async (e) => {
      e.target.disabled = true;
      const r = await frontDoor('email_verify', { email, code: input.value.trim(), token });
      e.target.disabled = false;
      if (!r.ok) { toast(errText(r), 'bad'); if (r.error === 'code_expired') askEmail(); return; }
      setSession(r.session);
      if (passkeysSupported()) offerPasskey(); else onDone && onDone();
    };
  };

  const offerPasskey = () => {
    box.innerHTML = `
      <h3>${tr`Data viitoare, mai repede`}</h3>
      <p class="small" style="margin-top:0">${tr`Adaugă un passkey și intri în cont cu Face ID, amprenta sau codul telefonului. Nu există parolă care să poată fi furată.`}</p>
      <button class="btn primary block mt" id="si-add">${tr`Adaugă un passkey`}</button>
      <button class="btn ghost block" id="si-skip" style="margin-top:6px">${tr`Nu acum`}</button>`;
    $('#si-skip', box).onclick = () => onDone && onDone();
    $('#si-add', box).onclick = async () => {
      const r = await addPasskey();
      if (r.ok) toast(tr('Passkey adăugat.'), 'ok');
      else if (r.error !== 'passkey_cancelled') toast(errText(r), 'bad');
      onDone && onDone();
    };
  };

  askEmail();
}

export function signOut() { setSession(null); }
