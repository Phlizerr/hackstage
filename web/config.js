// Backend for the app. On localhost (tools/dev-server.mjs, port 8787) the in-memory dev backend is used;
// everywhere else, the live Supabase project. The publishable key is public by design.
const local = ['localhost', '127.0.0.1'].includes(location.hostname);
export const CONFIG = local
  ? { url: location.origin, key: 'local-dev', turnstile: '1x00000000000000000000AA' } // Cloudflare's always-pass test key
  : { url: 'https://exxftmzleyjkynyogrdn.supabase.co', key: 'sb_publishable_PUIxQC_TUbTsnwfHczvUHw_pmnxxP8j',
      turnstile: '0x4AAAAAAGWRamQppaZd3Obt' }; // Turnstile site key (public by design; the secret lives only in Supabase). Empty = layer off.
