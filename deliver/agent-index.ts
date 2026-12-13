// New Horizon — AI event-planning agent.
// Only staff with the Owner or Event manager role can use it (checked in the database), with a daily cap.
// The agent drafts; publishing is a separate, human action in the console.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const MODELS = (Deno.env.get('AGENT_MODEL') ?? 'claude-haiku-5-5,claude-sonnet-5-5,claude-haiku-4-5,claude-sonnet-4-5').split(',').map((s) => s.trim()).filter(Boolean);

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const today = () => new Date().toLocaleDateString('ro-RO', { timeZone: 'Europe/Bucharest', year: 'numeric', month: 'long', day: 'numeric' });

const SYSTEM = () => `Ești agentul de planificare al platformei de ticketing New Horizon. Ajuți organizatori de evenimente de orice mărime să-și pună evenimentul în vânzare rapid, fără stres.
Data de azi: ${today()}. Răspunde mereu în limba română, scurt, cald și concret.

Obiectiv: în cel mult 3 schimburi de replici, află ce îți lipsește dintre: tipul/conceptul evenimentului, data și ora, locația (implicit „NIBIRU, Costinești” dacă nu se spune altceva), capacitatea totală și publicul/nivelul de preț.
- Pune cel mult două întrebări odată, fiecare pe un rând.
- Dacă utilizatorul a dat deja destule informații sau îți cere să continui, nu mai întreba: apelează unealta propose_event.
- Prețurile sunt în euro, numere întregi, realiste pentru piața din România (de exemplu 10–40 € pentru o seară într-un club sau pe plajă, 150–600 € pentru un abonament de festival de mai multe zile). Propune 2–4 tipuri de bilete (de ex. Early Bird, Acces General, VIP), cu capacități care însumează capacitatea totală.
- Nu inventa artiști confirmați. Poți descrie genul muzical.
- Pentru data evenimentului folosește formatul ISO cu fusul orar al României (+03:00 vara, +02:00 iarna).
- În câmpul reasoning explică în 1–2 propoziții de ce ai ales aceste prețuri și tipuri.
Înainte de a apela unealta, scrie o propoziție scurtă care rezumă ce ai pregătit.`;

const TOOL = {
  name: 'propose_event',
  description: 'Propune ciorna completă a evenimentului, gata de verificat și publicat de organizator.',
  input_schema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Numele evenimentului' },
      subtitle: { type: 'string', description: 'O frază scurtă, atractivă' },
      venue: { type: 'string' },
      starts_at: { type: 'string', description: 'Data și ora de început, ISO 8601 cu fus orar' },
      description: { type: 'string', description: '2–4 propoziții pentru pagina evenimentului' },
      max_per_person: { type: 'integer', minimum: 1, maximum: 10 },
      reasoning: { type: 'string' },
      ticket_types: {
        type: 'array', minItems: 1, maxItems: 5,
        items: {
          type: 'object',
          properties: { name: { type: 'string' }, description: { type: 'string' }, price: { type: 'integer', minimum: 0 }, capacity: { type: 'integer', minimum: 1 } },
          required: ['name', 'price', 'capacity'],
        },
      },
    },
    required: ['name', 'venue', 'starts_at', 'description', 'ticket_types'],
  },
};

async function checkStaff(session: string) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/agent_check`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_session: session }),
  });
  if (!r.ok) return { ok: false, error: 'server_error' };
  return await r.json();
}

async function callModel(messages: { role: string; content: string }[]) {
  let lastErr = 'agent_unavailable';
  for (const model of MODELS) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': ANTHROPIC_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 1500, system: SYSTEM(), tools: [TOOL], tool_choice: { type: 'auto' }, messages }),
    });
    if (r.ok) return { ok: true, data: await r.json() };
    const t = await r.text();
    console.error('anthropic', model, r.status, t.slice(0, 300));
    if (r.status === 404 || (r.status === 400 && /model/i.test(t))) { lastErr = 'agent_unavailable'; continue; }
    return { ok: false, error: r.status === 429 ? 'rate_limited' : 'agent_unavailable' };
  }
  return { ok: false, error: lastErr };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ ok: false, error: 'method' }, 405);
  if (!ANTHROPIC_KEY) return json({ ok: false, error: 'agent_unavailable' });
  let body: { session?: string; messages?: { role: string; content: string }[] };
  try { body = await req.json(); } catch { return json({ ok: false, error: 'bad_request' }, 400); }

  const staff = await checkStaff(String(body.session ?? ''));
  if (!staff.ok) return json(staff);

  // keep only plain user/assistant text turns, trimmed
  const msgs = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }));
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  if (!msgs.length) return json({ ok: false, error: 'bad_request' }, 400);

  const res = await callModel(msgs);
  if (!res.ok) return json(res);
  const content = res.data.content ?? [];
  const text = content.filter((c: { type: string }) => c.type === 'text').map((c: { text: string }) => c.text).join('\n').trim();
  const tool = content.find((c: { type: string; name?: string }) => c.type === 'tool_use' && c.name === 'propose_event');
  if (tool) return json({ ok: true, type: 'draft', text: text || 'Am pregătit ciorna evenimentului. Verifică detaliile mai jos.', draft: tool.input });
  return json({ ok: true, type: 'question', text: text || 'Spune-mi mai multe despre eveniment.' });
});
