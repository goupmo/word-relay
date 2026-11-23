import { config } from './config.js';

// "Remove ads" one-time purchase through Google Play Billing (only inside the Play Store app: Chrome's
// Digital Goods API). The server verifies and acknowledges the purchase; this file only drives the UI side.
// Everything stays hidden unless the server reports billing as configured AND the Play service is reachable.
const KEY = 'adfree';
const PLAY = 'https://play.google.com/billing';
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
};

export const isAdFree = () => store.get(KEY) === '1';
const grant = () => { store.set(KEY, '1'); document.body.classList.add('ad-free'); };

let service = null;
let sku = null;

async function verify(token) {
  try {
    const r = await fetch('/api/verify-purchase', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, sku }) });
    return (await r.json()).ok === true;
  } catch { return false; }
}

// Returns { price } when the remove-ads button can be offered, otherwise null.
export async function initBilling() {
  if (isAdFree()) { document.body.classList.add('ad-free'); return null; }
  if (!('getDigitalGoodsService' in window)) return null;
  try {
    const info = await (await fetch('/api/billing')).json();
    if (!info.enabled) return null;
    sku = info.sku;
    service = await window.getDigitalGoodsService(PLAY);
    const [item] = await service.getDetails([sku]);
    if (!item) return null;
    // A purchase made earlier (reinstall, new phone) is restored without paying again.
    const owned = (await service.listPurchases()).find((p) => p.itemId === sku);
    if (owned && await verify(owned.purchaseToken)) { grant(); return null; }
    const price = new Intl.NumberFormat(navigator.language, { style: 'currency', currency: item.price.currency }).format(item.price.value);
    return { price };
  } catch { return null; }
}

// true = bought and verified, false = not completed (cancelled or failed)
export async function buyAdFree() {
  if (!service || !sku) return false;
  try {
    const req = new PaymentRequest([{ supportedMethods: PLAY, data: { sku } }], { total: { label: 'Total', amount: { currency: 'USD', value: '0' } } });
    const res = await req.show();
    const ok = await verify(res.details.purchaseToken);
    await res.complete(ok ? 'success' : 'fail');
    if (ok) grant();
    return ok;
  } catch { return false; } // AbortError = the user closed the sheet
}

export const donateUrl = () => config.donateUrl || '';
