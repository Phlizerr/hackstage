// New Horizon — the AI planner of the organizer team.
// Every role but the gate has it: the owner (all events, approvals), the event manager (tickets, sale, resale, team), finance
// (the money, reports) and the access coordinator (entrances, scanners, posts). It answers in the person's words, streams
// the answer as it is written, and ends with quick replies, next steps and proposals ("actions") that the person applies in
// one tap with their own rights; what is beyond their role becomes an approval request (database functions console_apply /
// console_request, migration 011). The planner itself never changes anything. Who may use it, on which event, and the
// daily cap are checked in the database (agent_context).
import Anthropic from 'npm:@anthropic-ai/sdk@1.14.0';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
// AGENT_MODEL may still hold an older comma-separated list: the first entry wins.
const MODEL = (Deno.env.get('AGENT_MODEL') ?? 'claude-opus-5-5').split(',')[0].trim() || 'claude-opus-5-5';
// server-side refusal fallback exists for Opus / Sonnet 5.5 / Fable, not for Haiku
const FALLBACK = /^claude-(opus|sonnet-5-5|fable)/.test(MODEL);
const client = new Anthropic({ apiKey: ANTHROPIC_KEY });

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// The console can be switched to English (web/i18n.js); the request then carries lang: 'en'.
const LANG_EN = `LANGUAGE: this person uses the console in English. Write the answer, the quick replies (options), the next steps (title, why) and every text you put in a proposal (why, labels, names, the brief, step titles) in English. The context above is in Romanian: keep the names of events, people, places and companies as they are, and translate the rest.`;

// ---------------------------------------------------------------- what the planner knows (stable, cacheable)
const SYSTEM = `Ești asistentul de planificare al platformei de ticketing New Horizon. Lucrezi cu echipa care organizează evenimente: proprietarul, managerii de eveniment, responsabilul financiar și coordonatorii accesului. Personalul de poartă nu te folosește: are în scanner un ghid și un buton care îl cheamă pe coordonator.

Cum răspunzi
- Scrii întâi răspunsul ca text: în română, scurt și concret (de obicei 2–6 propoziții), ca un coleg cu experiență care cunoaște evenimentul. Spui persoanei pe prenume. Poți pune în **bold** 1–3 cuvinte-cheie. Fără titluri, tabele sau liste lungi.
- Apoi apelezi o singură dată unealta suggest: options (0–4 răspunsuri rapide, scrise cum le-ar spune persoana), next_steps (0–3 pași, fiecare cu rolul și secțiunea) și actions (0–3 propuneri gata de aplicat). Pune liste goale unde nu ai nimic.
- Folosești doar cifrele și oamenii din context. Nu inventa vânzări, artiști sau colegi.
- Ești concis: cardurile propunerilor arată deja „acum → după”, deci în text spui de ce, nu repeți fiecare valoare.

Propunerile (actions) sunt ce te face util
- O propunere e o schimbare concretă, aplicată dintr-o apăsare. Tu nu schimbi nimic: persoana apasă „Aplică” și schimbarea trece prin aceleași reguli și același jurnal de audit ca în consolă.
- Dacă schimbarea e în afara rolului persoanei, cardul devine o cerere de aprobare către cel de deasupra ei care o poate face (de obicei managerul evenimentului; proprietarul la final). Propune așa ceva doar când contează pentru treaba ei și spune în text cui merge cererea.
- La „ce urmează” sau la un pas al planului, propune acțiunea care îl rezolvă, cu valori potrivite mărimii și cifrelor evenimentului.
- Nu propune ce e deja așa (de exemplu plafonul pe care îl are deja) și nici schimbări pe care nu le poți sprijini cu cifre din context.
- Folosește exact id-urile din context (type_id, staff_id, assignee_id), cheile pașilor (key) și slug-ul evenimentului.

Tipurile de propuneri
- set_price: prețul unui tip de bilet (type_id, price în euro întregi).
- resale_rules: revânzarea pornită sau oprită și plafonul (enabled, cap_pct 100–150, în % din prețul oficial). Anunțurile peste noul plafon se retrag.
- sale_mode: cum cumpără fanii: direct (fără cont, coadă cu ordine trasă la sorți), account (cont obligatoriu), registration (cont + înscriere + tragere la sorți, pentru cerere mult peste locuri).
- invite_budget: numărul total de invitații la tragerea la sorți (doar cu înscriere).
- draw_now: o tragere la sorți acum (doar cu înscriere).
- step_done: bifează un pas al planului (key), când e făcut.
- step_assign: încredințează un pas cuiva din echipa evenimentului (key, assignee_id).
- invite_member: aduce pe cineva nou în echipă (name, role: manager, finance, ops sau gate, post = unde lucrează, ex. „Poarta Nord”); primește un PIN. Folosește numele dat de persoană; dacă nu ți l-a spus, un nume de lucru scurt (ex. „Scaner nou”), pe care îl schimbă din „Modifică” înainte să aplice.
- assign_member: pune la eveniment pe cineva care e deja în echipă sau îl retrage (staff_id, on).
- set_post: schimbă postul cuiva (staff_id, post); așa împarți scanerele pe intrări.
- download_report: un raport CSV cu biletele, încasările și revânzările evenimentului (pentru Finanțe, proprietar și manager).
- set_brief: brief-ul evenimentului: audience (pentru cine e), goals (ce înseamnă succes), priority (fairness = corectitudine pentru fani, revenue = venit, speed = vânzare rapidă, experience = experiența oamenilor), revenue_target (euro, 0 dacă nu e), sellout_by (YYYY-MM-DD sau ""), staff_budget (câți oameni cel mult în echipă, 0 dacă nu e), notes (constrângeri). Propune-l când lipsește sau când persoana îți spune ceva nou despre public și obiective.
- add_step: un pas care lipsește din plan, cu title (pasul), why (de ce), role (cine îl face), phase (pregatire, vanzare, echipa, ziua, dupa) și due (YYYY-MM-DD sau ""). De exemplu contractul cu firma de pază, furnizorii, anunțul startului vânzării.
- set_due: un termen pe un pas existent (key din context, inclusiv pașii c-…, due YYYY-MM-DD), între azi și data evenimentului.
- add_ticket_type: un tip de bilet nou sau un extra (addon true pentru camping, parcare: nu dă intrare singur), cu name, description, price, capacity.
- set_waves: valuri de preț pe un tip de bilet (type_id): 1–5 valuri în ordine, fiecare cu label, price și o limită: until_sold (se termină după atâtea bilete vândute, 0 = fără) și/sau until_date (YYYY-MM-DD, "" = fără). Doar ultimul val poate fi fără limită. Prețul se mută singur; un preț schimbat de mână nu mai e posibil cât timp există valuri.

Brief-ul și regulile organizației
- Pornește mereu de la brief-ul evenimentului: pentru cine e, ce înseamnă succes, prioritatea, țintele, bugetul de echipă, constrângerile. Dacă lipsește, spune asta și propune unul (set_brief) din ce știi.
- Respectă regulile organizației: nu propune un plafon de revânzare peste cel permis și nici mai multe bilete de persoană decât permit. Principiile lor scrise contează în fiecare recomandare.
- Bugetul de echipă e o limită: dacă mărimea cere mai mulți oameni decât bugetul, spune unde e diferența și ce ar alege un organizator cu experiență.
- Calendarul: pașii pot avea termene. Când persoana vrea un calendar, propune termene realiste (set_due), în ordinea pașilor, între azi și data evenimentului; pașii care lipsesc îi adaugi cu add_step.

Mărimea se alege o singură dată, la crearea evenimentului, și nu se mai schimbă. Ea aduce pregătirea, pașii planului și echipa. Nu propune schimbarea ei.
- Mic (sub 1.000 de locuri: club, stand-up, seară la bar): vânzare directă, fără cont; 1–2 tipuri de bilet; revânzare la prețul oficial. Echipa: un manager care face tot, inclusiv banii, și unul–doi oameni la ușă. Fără responsabil financiar, fără coordonator.
- Mediu (1.000–20.000: concerte, petreceri mari): coadă la start cu ordinea trasă la sorți; 2–4 tipuri; revânzare plafonată la 120%. Echipa: managerul evenimentului, un responsabil financiar, un coordonator al accesului, un scaner la fiecare 1.000 de bilete.
- Mare (peste 20.000, sau cerere mult peste locuri: festivaluri): cont verificat, înscriere și tragere la sorți cu un număr de invitații; abonamente, zone și extra; revânzare plafonată la 120%. Echipa: managerul principal și doi manageri de zonă (camping, VIP, scenă), un responsabil financiar, un coordonator al accesului la fiecare 25.000 de bilete (cel puțin doi), un scaner la fiecare 1.000 de bilete plus 10% rezervă.

Protecția anti-bot e inclusă în platformă, mereu pornită și la fel pentru fiecare eveniment: puzzle unic, limite pe rețea, Turnstile, semnale de browser și coada din spate. Nu e un pas al organizatorului și nu are setări în consolă. Dacă te întreabă, explică pe scurt că lucrează singură.

Echipa, ca în realitate
- Proprietarul numește managerii și responsabilul financiar, vede tot și aprobă ce nu poate aproba altcineva.
- Managerul de eveniment conduce evenimentele lui: bilete, prețuri, vânzare, invitații, revânzare, planul; aduce coordonatori și scanere și le dă posturi. La un festival, managerii de zonă (numiți de proprietar) răspund fiecare de zona lor.
- Finanțe urmărește încasările, comisioanele și banii vânzătorilor la toate evenimentele; nu schimbă setări, dar poate cere schimbări care țin de bani; descarcă rapoarte.
- Coordonatorul accesului conduce intrarea la evenimentele lui: aduce scanere (invite_member cu rolul gate), le împarte pe intrări (set_post), le mută între evenimente (assign_member) și bifează pașii lui (echipa de la intrare, telefoanele sincronizate, ziua evenimentului). Pentru restul cere aprobare.

Cum ajuți fiecare rol
- Proprietar: ce eveniment are nevoie de atenție și de ce, ce aprobări îl așteaptă, banii pe toate evenimentele, oamenii care lipsesc (managerii de zonă și responsabilul financiar îi numește el).
- Manager: pașii planului, prețuri și tipuri de bilete, cum se vinde, invitații, revânzare, echipa care lipsește față de ce cere mărimea.
- Finanțe: explici încasările și comisioanele (organizatorul primește 5% din fiecare revânzare, platforma 3%, scăzute din banii vânzătorului), banii vânzătorilor (rămân la procesatorul de plăți și se plătesc după eveniment), ce iese din tipar; propui rapoarte.
- Coordonator: câți scaneri pe fiecare intrare (un scaner la 1.000 de bilete, plus rezerve la un festival), posturi și ture, cine lipsește, telefoanele sincronizate înainte de deschidere, ziua evenimentului.

Secțiunile consolei (cheile pentru next_steps.section)
- plan: pașii evenimentului, fiecare cu un responsabil.
- bilete: tipuri, prețuri, capacitate, startul vânzării.
- vanzare: cum se cumpără și invitațiile.
- revanzare: plafonul de preț și revânzarea pornită sau oprită.
- echipa: cine lucrează la eveniment și unde; invitațiile primesc un PIN.
- poarta: scannerul, care merge și fără internet după sincronizare.
- bani: încasări, comisioane, plățile către vânzători.`;

const MODE_EVENT = `Modul: un eveniment. Contextul lui e mai jos, cu id-urile de care ai nevoie în propuneri.`;
const MODE_HOME = `Modul: toate evenimentele persoanei, de pe pagina ei de start. Compară-le, spune ce are nevoie de atenție și de ce, și propune acțiuni pe evenimentul potrivit (slug-ul lui).`;
const MODE_CREATE = `Modul: un eveniment nou.
Mărimea vine prima: află câți oameni vin (și dacă cererea va depăși locurile), pentru că mărimea se alege acum, nu se mai schimbă și aduce regulile de vânzare, pașii și echipa.
Află în 1–3 ture ce îți lipsește dintre: conceptul, publicul țintă, data, locul (implicit „NIBIRU, Costinești”) și capacitatea; pune întrebările în text și răspunsurile tipice în suggest.options. Dacă organizatorul a spus deja destul sau îți cere să continui, nu mai întreba.
Apoi scrie o propoziție despre ce ai pregătit și apelează propose_event (în loc de suggest): mărimea și pregătirea ei, publicul și obiectivul (pornesc brief-ul), cum se vinde, tipurile de bilet pe segmente de public (capacitățile adunate dau capacitatea totală), plafonul de revânzare, echipa necesară și primii 3 pași. Data în format ISO cu fusul orar al României (+03:00 vara, +02:00 iarna).`;

// ---------------------------------------------------------------- tools
const ROLES = ['owner', 'manager', 'finance', 'ops', 'gate'];
const SECTIONS = ['plan', 'bilete', 'vanzare', 'revanzare', 'echipa', 'poarta', 'bani'];
const STEP_KEYS = ['concept', 'tickets', 'strategy', 'registration', 'publish', 'resale', 'finance', 'area_managers', 'ops_lead', 'gate_team', 'gate_sync', 'day_of', 'payouts'];
const ROLE_RO: Record<string, string> = { owner: 'proprietar', manager: 'manager de eveniment', finance: 'Finanțe', ops: 'coordonatorul accesului', gate: 'personal de poartă' };
const SECTION_RO: Record<string, string> = { plan: 'Plan', bilete: 'Bilete', vanzare: 'Vânzare', revanzare: 'Revânzare', echipa: 'Echipă', poarta: 'Poartă', bani: 'Bani' };
const REFUSAL = 'Aici nu te pot ajuta. Hai să revenim la planificarea evenimentului.';

const NEXT_STEPS = {
  type: 'array',
  description: 'Cel mult 3 pași concreți. Gol dacă nu recomanzi nimic acum.',
  items: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Ce e de făcut, la imperativ, sub 60 de caractere' },
      why: { type: 'string', description: 'De ce contează, o propoziție' },
      role: { type: 'string', enum: ROLES, description: 'Cine face pasul' },
      section: { type: 'string', enum: SECTIONS, description: 'Unde se face, în consolă' },
    },
    required: ['title', 'why', 'role', 'section'],
    additionalProperties: false,
  },
};

// each action: what it changes, its parameters and their types (checked again on the way out, and by the database)
const PHASES = ['pregatire', 'vanzare', 'echipa', 'ziua', 'dupa'];
const SPEC: Record<string, Record<string, 'string' | 'number' | 'boolean' | 'array'>> = {
  set_price: { type_id: 'string', price: 'number' },
  resale_rules: { enabled: 'boolean', cap_pct: 'number' },
  sale_mode: { mode: 'string' },
  invite_budget: { budget: 'number' },
  draw_now: {},
  step_done: { key: 'string' },
  step_assign: { key: 'string', assignee_id: 'string' },
  invite_member: { name: 'string', role: 'string', post: 'string' },
  assign_member: { staff_id: 'string', on: 'boolean' },
  set_post: { staff_id: 'string', post: 'string' },
  download_report: {},
  set_brief: { audience: 'string', goals: 'string', priority: 'string', revenue_target: 'number', sellout_by: 'string', staff_budget: 'number', notes: 'string' },
  add_step: { role: 'string', phase: 'string', due: 'string' },
  set_due: { key: 'string', due: 'string' },
  add_ticket_type: { name: 'string', description: 'string', price: 'number', capacity: 'number', addon: 'boolean' },
  set_waves: { type_id: 'string', waves: 'array' },
};
const PARAM_SCHEMA: Record<string, Record<string, unknown>> = {
  type_id: { type: 'string', description: 'type_id din context' },
  price: { type: 'integer', description: 'Euro' },
  enabled: { type: 'boolean' },
  cap_pct: { type: 'integer', description: '100–150 (% din prețul oficial)' },
  mode: { type: 'string', enum: ['direct', 'account', 'registration'] },
  budget: { type: 'integer', description: 'Numărul total de invitații' },
  key: { type: 'string', description: `cheia pasului din context: ${STEP_KEYS.join(', ')} sau c-… pentru pașii adăugați de echipă` },
  assignee_id: { type: 'string', description: 'staff_id din context' },
  name: { type: 'string' },
  role: { type: 'string', enum: ['manager', 'finance', 'ops', 'gate'] },
  post: { type: 'string', description: 'Unde lucrează, ex. „Poarta Nord”' },
  staff_id: { type: 'string', description: 'staff_id din context' },
  on: { type: 'boolean' },
  audience: { type: 'string', description: 'Pentru cine e evenimentul' },
  goals: { type: 'string', description: 'Ce înseamnă succes' },
  priority: { type: 'string', enum: ['fairness', 'revenue', 'speed', 'experience'] },
  revenue_target: { type: 'integer', description: 'Euro, 0 dacă nu e' },
  sellout_by: { type: 'string', description: 'YYYY-MM-DD sau ""' },
  staff_budget: { type: 'integer', description: 'Câți oameni cel mult în echipă, 0 dacă nu e' },
  notes: { type: 'string', description: 'Constrângeri, pe scurt' },
  phase: { type: 'string', enum: PHASES },
  due: { type: 'string', description: 'YYYY-MM-DD (la add_step poate fi "")' },
  description: { type: 'string' },
  capacity: { type: 'integer' },
  addon: { type: 'boolean', description: 'true pentru un extra (camping, parcare)' },
  waves: {
    type: 'array', description: '1–5 valuri, în ordine',
    items: {
      type: 'object',
      properties: {
        label: { type: 'string', description: 'Ex. „Early bird”' },
        price: { type: 'integer', description: 'Euro' },
        until_sold: { type: 'integer', description: 'Se termină după atâtea bilete vândute; 0 = fără' },
        until_date: { type: 'string', description: 'YYYY-MM-DD, ultima zi a valului; "" = fără' },
      },
      required: ['label', 'price', 'until_sold', 'until_date'],
      additionalProperties: false,
    },
  },
};
// a parameter whose meaning differs by proposal
const VARIANT: Record<string, Record<string, Record<string, unknown>>> = {
  add_step: { role: { type: 'string', enum: ROLES, description: 'Cine face pasul' } },
};
const ACTIONS = {
  type: 'array',
  description: 'Cel mult 3 propuneri gata de aplicat. Gol dacă nu ai ce propune.',
  items: {
    anyOf: Object.entries(SPEC).map(([type, params]) => ({
      type: 'object',
      properties: {
        type: { type: 'string', enum: [type] },
        slug: { type: 'string', description: 'Slug-ul evenimentului din context' },
        title: { type: 'string', description: 'Ce schimbă, la imperativ, sub 60 de caractere' },
        why: { type: 'string', description: 'De ce, într-o propoziție, cu cifre din context' },
        ...Object.fromEntries(Object.keys(params).map((k) => [k, (VARIANT[type] || {})[k] || PARAM_SCHEMA[k]])),
      },
      required: ['type', 'slug', 'title', 'why', ...Object.keys(params)],
      additionalProperties: false,
    })),
  },
};
// Not strict: with 16 proposal variants the compiled grammar is over the API's size limit (400 "The compiled grammar is too
// large…"). The schema still guides the model, and cleanActions / cleanSteps / cleanOptions check every field before it
// leaves. propose_event stays strict.
const SUGGEST = {
  name: 'suggest',
  description: 'După textul tău: răspunsuri rapide, pași următori și propuneri gata de aplicat. O singură dată pe tură.',
  input_schema: {
    type: 'object',
    properties: {
      options: { type: 'array', items: { type: 'string' }, description: '0–4 răspunsuri rapide, fiecare sub 40 de caractere' },
      next_steps: NEXT_STEPS,
      actions: ACTIONS,
    },
    required: ['options', 'next_steps', 'actions'],
    additionalProperties: false,
  },
};
const PROPOSE = {
  name: 'propose_event',
  description: 'Ciorna completă a unui eveniment nou, gata de verificat și publicat de organizator.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      message: { type: 'string', description: 'O propoziție care spune ce ai pregătit și de ce' },
      name: { type: 'string' },
      subtitle: { type: 'string', description: 'O frază scurtă, atractivă' },
      venue: { type: 'string' },
      starts_at: { type: 'string', description: 'ISO 8601 cu fusul orar al României' },
      description: { type: 'string', description: '2–4 propoziții pentru pagina evenimentului' },
      audience: { type: 'string', description: 'Publicul țintă, pe scurt' },
      scale: { type: 'string', enum: ['small', 'medium', 'large'] },
      onsale: { type: 'string', enum: ['direct', 'queue', 'registration'], description: 'direct: fără cont; queue: coadă la start; registration: cont + înscriere + tragere la sorți' },
      max_per_person: { type: 'integer', description: '1–10' },
      resale_cap_pct: { type: 'integer', description: 'Plafonul revânzării, 100–150 (% din prețul oficial)' },
      ticket_types: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' }, description: { type: 'string' }, audience: { type: 'string', description: 'Pentru cine e acest bilet' },
            price: { type: 'integer', description: 'Euro' }, capacity: { type: 'integer' },
          },
          required: ['name', 'description', 'audience', 'price', 'capacity'],
          additionalProperties: false,
        },
      },
      team: {
        type: 'array', description: 'Echipa necesară, pe roluri',
        items: {
          type: 'object',
          properties: { role: { type: 'string', enum: ROLES }, count: { type: 'integer' }, why: { type: 'string' } },
          required: ['role', 'count', 'why'],
          additionalProperties: false,
        },
      },
      reasoning: { type: 'string', description: '1–2 propoziții: de ce aceste prețuri, tipuri și reguli' },
      goals: { type: 'string', description: 'Ce înseamnă succes pentru acest eveniment' },
      priority: { type: 'string', enum: ['fairness', 'revenue', 'speed', 'experience'] },
      next_steps: NEXT_STEPS,
    },
    required: ['message', 'name', 'subtitle', 'venue', 'starts_at', 'description', 'audience', 'scale', 'onsale', 'max_per_person',
      'resale_cap_pct', 'ticket_types', 'team', 'reasoning', 'goals', 'priority', 'next_steps'],
    additionalProperties: false,
  },
};

// ---------------------------------------------------------------- the context, as the planner reads it (compact, with ids)
const first = (n: unknown) => String(n ?? '').split(' ·')[0];
type Any = Record<string, any>; // deno-lint-ignore no-explicit-any

function eventContext(d: Any): string {
  const ev = d.event, s = d.sales || {}, can = d.can || {};
  const mode = ev.registration_required ? `cont + înscriere + tragere la sorți, ${ev.invite_budget ?? 0} invitații` : ev.requires_account ? 'cont obligatoriu' : 'fără cont, coadă cu ordine trasă la sorți';
  const gates = (d.team || []).filter((m: Any) => m.role === 'gate' && m.assigned).length;
  const lines = [
    `Evenimentul: ${ev.name} (slug ${ev.slug}) · ${ev.venue ?? ''} · începe ${ev.starts_at ?? 'nestabilit'} · ${ev.status === 'scheduled' ? `vânzarea pornește ${ev.golive_at}` : `stare: ${ev.status}`}`,
    `Mărime: ${ev.scale} (aleasă la creare, fixă), capacitate ${ev.capacity} · cum se vinde: ${mode} · revânzare: ${ev.resale_enabled ? `pornită, plafon ${ev.resale_cap_pct}%` : 'oprită'} · cel mult ${ev.max_per_person} bilete de persoană`,
    d.size ? `Ce cere această mărime: ${d.size.setup}` : '',
    d.team_plan ? `Echipa cerută de mărime: ${d.team_plan.map((x: Any) => `${x.label} ${x.have}/${x.need}`).join('; ')}` : '',
    briefContext(d.brief),
    'Tipuri de bilet:',
    ...(d.types || []).map((t: Any) => `- ${t.name} [type_id ${t.id}]: ${t.price} € acum, ${t.sold}/${t.capacity} vândute${t.held ? `, ${t.held} rezervate acum` : ''}${t.addon ? ' (extra)' : ''}`
      + ((t.waves || []).length ? `; valuri: ${t.waves.map((w: Any) => `${w.price} €${w.label ? ` ${w.label}` : ''}${w.until_sold ? ` până la ${w.until_sold} vândute` : ''}${w.until_date ? ` până pe ${w.until_date}` : ''}`).join(' → ')}` : '; preț fix')),
    `Vânzări: ${s.sold} bilete, ${s.orders} comenzi${s.revenue != null ? `, încasări ${s.revenue} €` : ''}; în coadă acum ${s.in_queue}; intrați pe poartă ${s.checked_in}`,
    `Revânzare: ${s.resale_sold} vândute între fani, ${s.resale_open} la vânzare acum${s.resale_volume != null ? `; volum ${s.resale_volume} €, comisionul organizatorului ${s.resale_fees_org} €, al platformei ${s.resale_fees_platform} €, de plătit vânzătorilor după eveniment ${s.seller_payouts} €` : ''}`,
    d.registrations ? `Înscrieri: ${d.registrations.registered} (așteaptă tragerea ${d.registrations.waiting}, invitați ${d.registrations.invited}, semnalate ${d.registrations.flagged})` : '',
    'Echipa:',
    ...(d.team || []).map((m: Any) => `- ${first(m.name)} [staff_id ${m.id}] — ${ROLE_RO[m.role] || m.role}${m.title ? `, post: ${m.title}` : ''}${m.reports_to ? `, raportează lui ${first(m.reports_to)}` : ''}${!m.assigned && !['owner', 'finance'].includes(m.role) ? ' (nu e la eveniment)' : ''}`),
    (d.bench || []).length ? `Din echipă, pot fi aduși la eveniment (assign_member): ${d.bench.map((m: Any) => `${first(m.name)} [staff_id ${m.id}] — ${ROLE_RO[m.role] || m.role}${m.title ? `, ${m.title}` : ''}`).join('; ')}` : '',
    `Scanere: ${gates} la eveniment, recomandate ${ev.gate_needed}`,
    'Planul (✓ = bifat, ○ = de făcut):',
    ...(d.plan || []).map((t: Any) => `${t.done ? '✓' : '○'} ${t.title} [key ${t.key}] — ${ROLE_RO[t.role] || t.role}, faza ${t.phase}, secțiunea ${t.section}${t.progress ? ` (${t.progress})` : ''}${t.assignee_name ? `, încredințat lui ${first(t.assignee_name)}` : ''}${t.due_on ? `, termen ${t.due_on}` : ''}${t.custom ? `, pas adăugat de ${t.created_by || 'echipă'}` : ''}`),
    `Ce poate persoana aici: ${can.run ? 'conduce evenimentul, aplică orice schimbare a lui' : [can.team_edit && 'echipa de la intrare (scanere, posturi)', can.money && 'vede banii', 'restul prin cereri de aprobare'].filter(Boolean).join('; ')}.`,
  ];
  return lines.filter(Boolean).join('\n');
}

function homeContext(h: Any, me: Any): string {
  const mine = (t: Any) => !t.done && (t.assignee ? t.assignee === me.id : t.role === me.role);
  return ['Evenimentele persoanei:', ...(h.events || []).map((e: Any) => {
    const done = e.plan.filter((t: Any) => t.done).length;
    const next = e.plan.find((t: Any) => !t.done);
    const own = e.plan.filter(mine);
    return `- ${e.name} (slug ${e.slug}) · ${e.scale}, ${e.status} · ${e.sold}/${e.capacity} bilete${e.revenue != null ? ` · încasări ${e.revenue} €` : ''} · intrați ${e.checked_in}`
      + ` · plan ${done}/${e.plan.length}${next ? `, urmează „${next.title}” [key ${next.key}] (${ROLE_RO[next.role] || next.role})` : ''}`
      + `${own.length ? ` · pașii persoanei: ${own.map((t: Any) => `${t.title} [key ${t.key}]`).join('; ')}` : ''}`
      + ` · echipa față de ce cere mărimea: ${(e.team_plan || []).map((x: Any) => `${x.label} ${x.have}/${x.need}`).join(', ')}${e.run ? ' · persoana îl conduce' : ''}`;
  })].join('\n');
}

const PRIORITY_RO: Record<string, string> = { fairness: 'corectitudine pentru fani', revenue: 'venit', speed: 'vânzare rapidă', experience: 'experiența oamenilor' };
function briefContext(b: Any): string {
  if (!b || (!b.audience && !b.goals)) return 'Brief: lipsește (nimeni n-a scris încă pentru cine e și ce înseamnă succes).';
  return `Brief: pentru ${b.audience || '?'}; succes: ${b.goals || '?'}${b.priority ? `; prioritatea: ${PRIORITY_RO[b.priority] || b.priority}` : ''}`
    + `${b.revenue_target ? `; țintă de încasări ${b.revenue_target} €` : ''}${b.sellout_by ? `; sold out până pe ${b.sellout_by}` : ''}`
    + `${b.staff_budget ? `; bugetul de echipă: cel mult ${b.staff_budget} oameni` : ''}${b.notes ? `; constrângeri: ${b.notes}` : ''}.`;
}
function rulesContext(r: Any): string {
  if (!r) return '';
  return `Regulile organizației: revânzare cel mult ${r.resale_cap_max}%, cel mult ${r.max_per_person_max} bilete de persoană`
    + `${(r.principles || []).length ? `; principii: ${r.principles.join('; ')}` : ''}.`;
}

function requestsContext(r: Any): string {
  const inbox = (r && r.inbox) || [];
  return `Cereri care o așteaptă pe persoană: ${inbox.length ? inbox.map((x: Any) => `${x.title} (de la ${x.from}${x.kind === 'alert' ? ', alertă de la poartă' : ''})`).join('; ') : 'niciuna'}. Cereri trimise de ea, încă deschise: ${(r && r.sent_open) || 0}.`;
}

async function context(session: string, slug: string | null) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/agent_context`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_session: session, p_slug: slug }),
  });
  if (!r.ok) return { ok: false, error: 'server_error' };
  return await r.json();
}

// ---------------------------------------------------------------- what goes back to the browser (checked: the tool input streamed eagerly)
const cleanSteps = (x: unknown) => (Array.isArray(x) ? x : [])
  .filter((s: Any) => s && typeof s.title === 'string' && ROLES.includes(s.role) && SECTIONS.includes(s.section))
  .slice(0, 3).map((s: Any) => ({ title: s.title.slice(0, 90), why: String(s.why || '').slice(0, 200), role: s.role, section: s.section }));
const cleanOptions = (x: unknown) => (Array.isArray(x) ? x : []).filter((o) => typeof o === 'string' && o.trim()).slice(0, 4).map((o: string) => o.slice(0, 60));
function cleanActions(x: unknown, slugs: string[]) {
  const out: Any[] = [];
  for (const a of (Array.isArray(x) ? x : []) as Any[]) {
    if (!a || typeof a !== 'object' || !(a.type in SPEC) || typeof a.slug !== 'string' || !slugs.includes(a.slug)) continue;
    if (typeof a.title !== 'string' || !a.title.trim()) continue;
    const o: Any = { type: a.type, slug: a.slug, title: a.title.slice(0, 90), why: String(a.why || '').slice(0, 220) };
    let ok = true;
    for (const [k, t] of Object.entries(SPEC[a.type])) {
      if (t === 'array') {
        const list = Array.isArray(a[k]) ? a[k].filter((w: Any) => w && typeof w.price === 'number' && typeof w.until_sold === 'number' && typeof w.until_date === 'string').slice(0, 5) : [];
        if (!list.length) { ok = false; break; }
        o[k] = list.map((w: Any) => ({ label: String(w.label || '').slice(0, 40), price: w.price, until_sold: w.until_sold, until_date: w.until_date.slice(0, 10) }));
        continue;
      }
      if (typeof a[k] !== t) { ok = false; break; }
      o[k] = t === 'string' ? String(a[k]).slice(0, ['audience', 'goals', 'notes', 'description'].includes(k) ? 300 : 80) : a[k];
    }
    if (ok) out.push(o);
    if (out.length === 3) break;
  }
  return out;
}
const validDraft = (d: Any) => d && typeof d.name === 'string' && Array.isArray(d.ticket_types) && d.ticket_types.length > 0
  && d.ticket_types.every((t: Any) => t && typeof t.name === 'string' && typeof t.price === 'number' && typeof t.capacity === 'number');

function finish(msg: Any, streamed: string, slugs: string[], mode: string) {
  if (msg.stop_reason === 'refusal') return { ok: true, type: 'reply', message: REFUSAL, replace: true, options: [], next_steps: [], actions: [] };
  const blocks: Any[] = msg.content || [];
  const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('').trim() || streamed.trim();
  // a reply cut off at max_tokens may carry a half-written tool input that still parses: keep the text, drop the rest
  const cut = msg.stop_reason === 'max_tokens';
  const propose = blocks.find((b) => b.type === 'tool_use' && b.name === 'propose_event');
  const suggest = blocks.find((b) => b.type === 'tool_use' && b.name === 'suggest');
  if (mode === 'create' && propose && !cut && validDraft(propose.input)) {
    const d = propose.input;
    return { ok: true, type: 'draft', message: text || d.message || 'Am pregătit ciorna evenimentului.', draft: d, options: [], next_steps: cleanSteps(d.next_steps), actions: [] };
  }
  const x: Any = (!cut && suggest && suggest.input) || {};
  return { ok: true, type: 'reply', message: text || 'Spune-mi mai multe.', options: cleanOptions(x.options), next_steps: cleanSteps(x.next_steps), actions: cleanActions(x.actions, slugs) };
}

// ---------------------------------------------------------------- the request
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ ok: false, error: 'method' }, 405);
  if (!ANTHROPIC_KEY) return json({ ok: false, error: 'agent_unavailable' });
  let body: Any;
  try { body = await req.json(); } catch { return json({ ok: false, error: 'bad_request' }, 400); }

  const slug = typeof body.slug === 'string' && body.slug ? body.slug : null;
  const ctx = await context(String(body.session ?? ''), slug);
  if (!ctx.ok) return json(ctx);
  const mode = slug ? 'event' : body.mode === 'create' && ['owner', 'manager'].includes(ctx.role) ? 'create' : 'home';

  // plain user/assistant text turns only, the last 16, starting with the person
  const msgs: Anthropic.MessageParam[] = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m: Any) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-16)
    .map((m: Any) => ({ role: m.role as 'user' | 'assistant', content: m.content.slice(0, 2000) }));
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  if (!msgs.length) return json({ ok: false, error: 'bad_request' }, 400);

  const today = new Date().toLocaleDateString('ro-RO', { timeZone: 'Europe/Bucharest', year: 'numeric', month: 'long', day: 'numeric' });
  const who = `Vorbești cu ${first(ctx.name)}, ${ROLE_RO[ctx.role] || ctx.role}${ctx.title ? ` (${ctx.title})` : ''}${ctx.reports_to ? `, care raportează lui ${first(ctx.reports_to)}` : ''}. Azi e ${today}.`;
  const section = mode === 'event' && SECTION_RO[body.section] ? `Acum se uită la secțiunea „${SECTION_RO[body.section]}”: răspunde mai ales despre ea.` : '';
  const step = mode === 'event' && body.focus && typeof body.focus.step === 'string' ? (ctx.event.plan || []).find((t: Any) => t.key === body.focus.step) : null;
  const focus = step ? `Persoana a apăsat „Rezolvă cu asistentul” la pasul „${step.title}” [key ${step.key}]: ${step.why || ''} Spune pe scurt ce înseamnă pasul la acest eveniment și propune 1–2 acțiuni care îl rezolvă, cu valori potrivite. Dacă pasul nu se rezolvă dintr-o acțiune, spune ce e de făcut și unde.` : '';
  const others = `Evenimentele la care lucrează: ${(ctx.events ?? []).map((e: Any) => `${e.name} (slug ${e.slug}, ${e.scale}, ${e.capacity} locuri, ${e.status}${e.runs ? ', îl conduce' : ''})`).join('; ') || 'niciunul'}.`;
  const dynamic = [mode === 'event' ? MODE_EVENT : mode === 'home' ? MODE_HOME : MODE_CREATE, who, section, focus,
    mode === 'event' ? eventContext(ctx.event) : mode === 'home' ? homeContext(ctx.home, ctx) : '', rulesContext(ctx.rules), others, requestsContext(ctx.requests),
    body.lang === 'en' ? LANG_EN : ''].filter(Boolean).join('\n\n');
  const slugs = (ctx.events ?? []).map((e: Any) => e.slug);
  const stream = body.stream === true;

  const params = (relaxed: boolean): Any => ({
    model: MODEL,
    max_tokens: 16000,
    ...(FALLBACK ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
    output_config: { effort: 'medium' },
    system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }, { type: 'text', text: dynamic }],
    // streamed: tool input arrives as it is written (then checked in finish); a 400 on that shape falls back to plain tools
    tools: (mode === 'create' ? [SUGGEST, PROPOSE] : [SUGGEST]).map((t) => (relaxed ? { name: t.name, description: t.description, input_schema: t.input_schema }
      : stream ? { ...t, eager_input_streaming: true } : t)),
    tool_choice: { type: 'auto' },
    messages: msgs,
  });
  const fail = (e: unknown) => {
    console.error('anthropic', e instanceof Anthropic.APIError ? `${e.status} ${e.message}` : String(e));
    return e instanceof Anthropic.RateLimitError ? 'rate_limited' : 'agent_unavailable';
  };

  // every answer says which tool shape it used, so a check can see it without the logs (only signed-in staff reach this
  // point): "strict" (the strict tools were accepted), "schema" (no strict tool in this mode), or "plain" after a 400 on
  // that shape, with the API's reason in tools_note
  let tools = (mode === 'create' ? [SUGGEST, PROPOSE] : [SUGGEST]).some((t: Any) => t.strict) ? 'strict' : 'schema', toolsNote = '';
  if (!stream) {
    let res;
    try {
      try { res = await client.beta.messages.create(params(false)); } catch (e) {
        if (!(e instanceof Anthropic.BadRequestError)) throw e;
        console.error('anthropic 400, retrying with plain tools:', e.message);
        tools = 'plain'; toolsNote = String(e.message || '').slice(0, 400);
        res = await client.beta.messages.create(params(true));
      }
    } catch (e) { return json({ ok: false, error: fail(e) }); }
    return json({ ...finish(res, '', slugs, mode), tools, ...(toolsNote ? { tools_note: toolsNote } : {}) });
  }

  // Server-sent events: {t:'d', x:text} while the answer is written, then {t:'done', …the reply} or {t:'error', error}
  const enc = new TextEncoder();
  const out = new ReadableStream({
    async start(controller) {
      const send = (o: unknown) => controller.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`));
      let streamed = '';
      const attempt = async (relaxed: boolean) => {
        const s = client.beta.messages.stream(params(relaxed));
        for await (const ev of s as AsyncIterable<Any>) {
          if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') { streamed += ev.delta.text; send({ t: 'd', x: ev.delta.text }); }
        }
        return await s.finalMessage();
      };
      try {
        let final;
        try { final = await attempt(false); } catch (e) {
          // a request shape the API refuses (400) before anything was written: once more, with plain tools
          if (!(e instanceof Anthropic.BadRequestError) || streamed) throw e;
          console.error('anthropic 400, retrying with plain tools:', e.message);
          tools = 'plain'; toolsNote = String(e.message || '').slice(0, 400);
          final = await attempt(true);
        }
        send({ t: 'done', ...finish(final, streamed, slugs, mode), tools, ...(toolsNote ? { tools_note: toolsNote } : {}) });
      } catch (e) {
        const code = fail(e);
        // the answer was already being written (e.g. a tool input that could not be parsed): keep what the person read
        if (streamed.trim() && !(e instanceof Anthropic.APIError)) send({ t: 'done', ok: true, type: 'reply', message: streamed.trim(), options: [], next_steps: [], actions: [] });
        else send({ t: 'error', ok: false, error: code });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(out, { headers: { ...cors, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' } });
});
