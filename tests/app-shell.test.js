import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { site, SERVER, APP_HOST } from '../public/config.js';

test('inside the Android app, online rooms and invite links point at the server, not the bundled files', () => {
  assert.equal(site(new URL(`https://${APP_HOST}/index.html`)), SERVER);
  assert.equal(site(new URL('http://localhost:3000/')), 'http://localhost:3000');
});

test('every generated nickname is accepted by the game (12 characters at most)', () => {
  const source = readFileSync(new URL('../public/i18n.js', import.meta.url), 'utf8');
  const lists = [...source.matchAll(/nicks: \[([^\]]*)\]/g)];
  assert.equal(lists.length, 2);
  for (const [, list] of lists) {
    for (const [, nick] of list.matchAll(/'([^']+)'/g)) assert.ok(`${nick}999`.length <= 12, nick);
  }
});
