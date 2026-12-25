import test from 'node:test';
import assert from 'node:assert/strict';
import { site, SERVER, APP_HOST } from '../public/config.js';

test('inside the Android app, online rooms and invite links point at the server, not the bundled files', () => {
  assert.equal(site(new URL(`https://${APP_HOST}/index.html`)), SERVER);
  assert.equal(site(new URL('http://localhost:3000/')), 'http://localhost:3000');
});
