import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.goto('http://localhost:8787/#/');
const res = await p.evaluate(async () => {
  const lib = await import('/lib.js');
  await new Promise((r) => { const s = document.createElement('script'); s.src = '/vendor/jsQR.min.js'; s.onload = r; document.head.appendChild(s); });
  const text = 'NT1.0b6a3c52-5f0e-4f6e-9d5b-1c2d3e4f5a6b.2.118123456.a1b2c3d4e5f6';
  const svg = lib.qrSvg(text);
  const blob = new Blob([svg.replace('<svg ', '<svg width="400" height="400" ')], { type: 'image/svg+xml' });
  const img = new Image(); img.src = URL.createObjectURL(blob); await img.decode();
  const c = document.createElement('canvas'); c.width = 400; c.height = 400; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 400, 400); g.drawImage(img, 0, 0, 400, 400);
  const d = g.getImageData(0, 0, 400, 400);
  const code = window.jsQR(d.data, 400, 400);
  return { ok: code && code.data === text, got: code && code.data };
});
console.log(res); await b.close();
