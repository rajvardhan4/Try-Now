// HD proxy: the license key stays on the server, never in the browser. Daily limit per IP.
export const runtime = 'nodejs';
const hits = new Map(), MB = 1024 * 1024;
const err = (message, status) => Response.json({ message }, { status });

export async function POST(req) {
  const url = process.env.AI_SERVER_URL, key = process.env.AI_LICENSE_KEY, lim = +(process.env.HD_PER_IP_DAY || 5);
  if (!url || !key) return err('AI server is not configured (see .env.local)', 500);
  const day = new Date().toISOString().slice(0, 10);
  const ip = (req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip') || 'local').split(',')[0].trim(), k = day + ip;
  if (hits.size > 5000) for (const x of hits.keys()) if (!x.startsWith(day)) hits.delete(x);
  if ((hits.get(k) || 0) >= lim) return err('Daily HD limit reached, please try again tomorrow', 429);

  let fd; try { fd = await req.formData(); } catch { return err('Bad request', 400); }
  const p = fd.get('person'), g = fd.get('garment'), cat = String(fd.get('category') || 'tops');
  if (!p?.size || !g?.size) return err('Photo missing', 400);
  if (p.size > 8 * MB || g.size > 8 * MB) return err('Photo is larger than 8 MB', 413);

  const out = new FormData();
  out.append('person', p, 'person.jpg'); out.append('garment', g, 'garment.jpg'); out.append('category', cat);
  const r = await fetch(url.replace(/\/$/, '') + '/tryon', { method: 'POST', body: out, headers: { 'X-License-Key': key } }).catch(() => null);
  if (!r) return err('Could not reach the AI server', 502);
  if (!r.ok) return new Response(await r.text(), { status: r.status, headers: { 'content-type': r.headers.get('content-type') || 'text/plain' } });
  if (r.headers.get('x-cache') !== 'hit') hits.set(k, (hits.get(k) || 0) + 1);
  return new Response(await r.arrayBuffer(), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } });
}
