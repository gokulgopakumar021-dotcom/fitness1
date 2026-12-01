// One-off diagnostic. Run from the repo root:  node scripts/debug-offer.mjs --yes
// Uses RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_PLAN_ID_MONTHLY and RAZORPAY_OFFER_ID_REFERRAL from .env.
// It tries creating a subscription several ways, prints only the HTTP status and Razorpay's error text (never keys),
// and immediately cancels anything it manages to create. Nothing is charged: a subscription stays unpaid until a customer authorizes it.
import 'dotenv/config';

if (!process.argv.includes('--yes')) { console.error('Add --yes to run. This talks to your real Razorpay account (the mode of the key in .env).'); process.exit(1); }
const { RAZORPAY_KEY_ID: id, RAZORPAY_KEY_SECRET: secret, RAZORPAY_PLAN_ID_MONTHLY: plan, RAZORPAY_OFFER_ID_REFERRAL: offer } = process.env;
if (!id || !secret || !plan || !offer) { console.error('Missing one of RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_PLAN_ID_MONTHLY, RAZORPAY_OFFER_ID_REFERRAL in .env'); process.exit(1); }
console.log('mode:', id.startsWith('rzp_live_') ? 'LIVE' : 'TEST', '| plan:', plan, '| offer:', offer);

const auth = 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64');
const api = async (path, body) => {
  const r = await fetch('https://api.razorpay.com/v1' + path, { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const now = Math.floor(Date.now() / 1000);
const base = { plan_id: plan, total_count: 12, customer_notify: 0, expire_by: now + 1800 };
const H = 3600, D = 86400;
const tests = [
  ['A: plan only', base],
  ['B: plan + offer, starts immediately', { ...base, offer_id: offer }],
  ['D: plan + trial start_at (+3 days), NO offer (baseline for trials)', { ...base, start_at: now + 3 * D }],
  ['C1: plan + offer + start_at +1 hour', { ...base, offer_id: offer, start_at: now + H }],
  ['C2: plan + offer + start_at +1 day', { ...base, offer_id: offer, start_at: now + D }],
  ['C3: plan + offer + start_at +3 days (what the app sends)', { ...base, offer_id: offer, start_at: now + 3 * D }]
];
for (const [name, body] of tests) {
  const { status, json } = await api('/subscriptions', body);
  if (json.id) {
    console.log(`${name}\n  -> OK ${status}, offer_id on result: ${json.offer_id ?? 'none'}`);
    const c = await api(`/subscriptions/${json.id}/cancel`, { cancel_at_cycle_end: 0 });
    console.log(`  cancelled test subscription: HTTP ${c.status}`);
  } else {
    console.log(`${name}\n  -> HTTP ${status}: ${json?.error?.code ?? ''} | ${json?.error?.description ?? JSON.stringify(json).slice(0, 200)}`);
  }
}
