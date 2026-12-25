// Fill these in after you register the app (see README / docs/MONETIZATION.md). Empty values simply hide the feature.
export const config = {
  kakaoJsKey: '', // Kakao Developers > My Application > App keys > JavaScript key
  adfitUnitId: '', // Kakao AdFit ad unit id (DAN-xxxxxxxx)
  donateUrl: '', // optional "support the developer" link (Toss / Kakao Pay send link, Buy Me a Coffee, ...)
};

// The Android app carries these files inside the APK and serves them from this host; the server is only
// contacted for online rooms.
export const APP_HOST = 'appassets.androidplatform.net';
export const SERVER = 'https://word-relay.onrender.com';
export const inApp = globalThis.location?.hostname === APP_HOST;
export const site = (loc = globalThis.location) => (loc.hostname === APP_HOST ? SERVER : loc.origin);
