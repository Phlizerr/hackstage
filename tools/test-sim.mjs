import { readFileSync } from 'node:fs';
const src = readFileSync('../web/sim-worker.js','utf8');
const msgs=[]; let handler;
const g = { postMessage:(m)=>msgs.push(m), setInterval:()=>0, clearInterval:()=>{} };
const fn = new Function('postMessage','setInterval','clearInterval', src + '\n;return {setup:(p)=>setup(p), tick:()=>tick(), get state(){return state}, report:()=>report(), onmsg:onmessage};');
const api = fn(g.postMessage, g.setInterval, g.clearInterval);
const t0=Date.now();
api.setup({});
while (api.state.step <= api.state.endStep) api.tick();
const r = api.report();
console.log('ms', Date.now()-t0);
console.log(JSON.stringify(r,null,1));
const s = msgs.filter(m=>m.type==='tick').map(m=>m.snap);
for (const k of [0,30,60,120,180,240,300,420,600]) { const x=s.find(z=>z.t===k); if(x) console.log(k, 'waiting',x.waiting,'adm',x.admitted,'sold',x.sold,'held',x.held,'ord/s',x.ordersSec,'naive',x.naiveOversold,'inflight',x.inflight); }
