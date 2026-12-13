import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
for (const f of ['001_core.sql','002_functions.sql','003_seed.sql']) await db.exec(readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url),'utf8'));
const rpc = async (fn, ...a) => (await db.query(`select public.${fn}(${a.map((_,i)=>'$'+(i+1)).join(',')}) r`, a)).rows[0].r;
const pow=(t,d)=>{for(let n=0;;n++){if(createHash('sha256').update(`${t}:${n}`).digest('hex').startsWith('0'.repeat(d)))return String(n);}};
await db.exec(`update events set golive_at = now() + interval '3 seconds', pow_difficulty=2 where slug='test-incarcare'`);
const toks=[]; for(let i=0;i<50;i++){const t='tok'+String(i).padStart(20,'0'); toks.push(t); const r=await rpc('queue_join','test-incarcare',t,pow(t,2)); if(r.state!=='pre_golive') console.log('unexpected',r);}
await new Promise(r=>setTimeout(r,3500));
const late='late'+'x'.repeat(20); const lr = await rpc('queue_join','test-incarcare',late,pow(late,2));
const pos=[]; for(const t of toks){pos.push((await rpc('queue_status','test-incarcare',t)).position);}
const sorted=[...pos].sort((a,b)=>a-b);
console.log('pre-golive positions are a permutation of 1..50:', sorted.every((p,i)=>p===i+1));
console.log('join order preserved? (should be false = shuffled):', pos.every((p,i)=>p===i+1));
console.log('late joiner position (should be 51):', lr.position);
