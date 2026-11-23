import { createSign } from 'node:crypto';

// Verifies a Google Play one-time purchase ("remove ads") and acknowledges it, as Play requires
// within 3 days. Needs a Google Cloud service account that has been granted access in Play Console
// (see docs/MONETIZATION.md). Without the env vars below, billing is simply off.
//   PLAY_SERVICE_ACCOUNT_JSON  the service-account key file contents
//   PLAY_PACKAGE_NAME          com.uniquetreasure.wordrelay
//   PLAY_AD_FREE_SKU           the in-app product id (e.g. remove_ads)
const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
const b64u = (b) => Buffer.from(b).toString('base64url');

export function createBilling({ env = process.env, fetchFn = fetch, now = Date.now } = {}) {
  let account = null;
  try { account = env.PLAY_SERVICE_ACCOUNT_JSON ? JSON.parse(env.PLAY_SERVICE_ACCOUNT_JSON) : null; } catch { account = null; }
  const pkg = env.PLAY_PACKAGE_NAME;
  const sku = env.PLAY_AD_FREE_SKU;
  const enabled = !!(account?.client_email && account?.private_key && pkg && sku);

  let token = null; // { value, exp }
  async function accessToken() {
    if (token && token.exp > now() + 60_000) return token.value;
    const iat = Math.floor(now() / 1000);
    const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claim = b64u(JSON.stringify({
      iss: account.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600,
    }));
    const sig = createSign('RSA-SHA256').update(`${head}.${claim}`).sign(account.private_key).toString('base64url');
    const res = await fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}` }),
    });
    if (!res.ok) throw new Error(`token ${res.status}`);
    const j = await res.json();
    token = { value: j.access_token, exp: now() + (j.expires_in ?? 3600) * 1000 };
    return token.value;
  }

  // Returns { ok: true } when the purchase is real, paid for and (now) acknowledged.
  async function verifyAdFree(purchaseToken, productId) {
    if (!enabled) return { ok: false, reason: 'billing_off' };
    if (typeof purchaseToken !== 'string' || purchaseToken.length < 10 || purchaseToken.length > 1000) return { ok: false, reason: 'bad_token' };
    if (productId !== sku) return { ok: false, reason: 'bad_product' };
    try {
      const auth = { authorization: `Bearer ${await accessToken()}` };
      const url = `${API}/${encodeURIComponent(pkg)}/purchases/products/${encodeURIComponent(sku)}/tokens/${encodeURIComponent(purchaseToken)}`;
      const got = await fetchFn(url, { headers: auth });
      if (!got.ok) return { ok: false, reason: 'not_found' };
      const p = await got.json();
      if (p.purchaseState !== 0) return { ok: false, reason: 'not_purchased' }; // 0 = purchased, 1 = canceled, 2 = pending
      if (p.acknowledgementState !== 1) {
        const ack = await fetchFn(`${url}:acknowledge`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: '{}' });
        if (!ack.ok) return { ok: false, reason: 'ack_failed' };
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: 'verify_error' };
    }
  }

  return { enabled, sku: enabled ? sku : null, verifyAdFree };
}
