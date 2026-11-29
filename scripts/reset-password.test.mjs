// Unit tests for public/reset-password.js's pure helpers.
// Run: npm test   (node --test, no dependencies)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// The page script is a classic (non-module) browser script, so load it in
// a sandbox with no `document` — it then only exports its helpers.
const src = readFileSync(new URL('../public/reset-password.js', import.meta.url), 'utf8');
const sandbox = { module: { exports: {} }, URLSearchParams, TextEncoder };
vm.runInNewContext(src, sandbox);
const h = sandbox.module.exports;

const TOKEN = 'a'.repeat(32) + '0123456789abcdef'.repeat(2);

test('reads token and app from the fragment (the shape the API emails)', () => {
  const p = h.parseResetParams('', `#token=${TOKEN}&app=runner`);
  assert.equal(p.token, TOKEN);
  assert.equal(p.app, 'runner');
  assert.equal(p.hadToken, true);
});

test('falls back to the query string', () => {
  const p = h.parseResetParams(`?token=${TOKEN}&app=customer`, '');
  assert.equal(p.token, TOKEN);
  assert.equal(p.app, 'customer');
});

test('rejects malformed tokens without calling the API', () => {
  for (const bad of ['abc', 'z'.repeat(64), TOKEN + '0', '']) {
    const p = h.parseResetParams('', `#token=${bad}`);
    assert.equal(p.token, '', bad);
    assert.equal(p.hadToken, true);
  }
  assert.equal(h.parseResetParams('', '').hadToken, false);
});

test('drops unknown app hints', () => {
  assert.equal(h.parseResetParams('', `#token=${TOKEN}&app=merchant`).app, '');
  assert.equal(h.parseResetParams('', `#token=${TOKEN}&app=<script>`).app, '');
});

test('password rules match the API (8..72 UTF-8 bytes, must match)', () => {
  assert.notEqual(h.validatePasswords('', ''), '');
  assert.match(h.validatePasswords('short', 'short'), /at least 8/);
  assert.equal(h.validatePasswords('12345678', '12345678'), '');
  assert.equal(h.validatePasswords('a'.repeat(72), 'a'.repeat(72)), '');
  assert.match(h.validatePasswords('a'.repeat(73), 'a'.repeat(73)), /too long/);
  // 19 x 4-byte emoji = 76 bytes > 72 even though it's 19 "characters".
  const emoji = '\u{1F600}'.repeat(19);
  assert.match(h.validatePasswords(emoji, emoji), /too long/);
  assert.match(h.validatePasswords('password-1', 'password-2'), /match/);
});

test('Android launch URL is an intent with a Play Store fallback', () => {
  const u = h.appLaunchUrl('runner', true);
  assert.ok(u.startsWith('intent://login#Intent;scheme=sendme-runner;package=com.sendmeafrica.runner;'), u);
  assert.ok(u.includes('S.browser_fallback_url=' + encodeURIComponent('https://play.google.com/store/apps/details?id=com.sendmeafrica.runner')), u);
  assert.ok(u.endsWith(';end'));
  assert.equal(h.appLaunchUrl('customer', false), 'sendme-customer://login');
  assert.equal(h.appLaunchUrl('merchant', true), '');
});

test('apps offered: roles from the API first, else the hint, else both', () => {
  assert.deepEqual([...h.appsToOffer(['customer', 'runner'], 'runner')], ['runner', 'customer']);
  assert.deepEqual([...h.appsToOffer(['runner'], '')], ['runner']);
  assert.deepEqual([...h.appsToOffer(undefined, 'customer')], ['customer']);
  assert.deepEqual([...h.appsToOffer([], '')], ['customer', 'runner']);
});

test('classifies API failures by code', () => {
  assert.equal(h.classifyResetFailure(400, { code: 'token_expired' }), 'expired');
  assert.equal(h.classifyResetFailure(400, { code: 'token_used' }), 'used');
  assert.equal(h.classifyResetFailure(400, { code: 'token_invalid' }), 'invalid');
  assert.equal(h.classifyResetFailure(400, { code: 'password_too_long' }), 'password');
  assert.equal(h.classifyResetFailure(429, {}), 'rate_limited');
  assert.equal(h.classifyResetFailure(400, {}), 'invalid');
  assert.equal(h.classifyResetFailure(500, {}), 'server');
});

test('API host cannot be redirected by the URL; loopback only for local dev', () => {
  assert.equal(h.apiBaseFor('www.sendmeafrica.com'), 'https://api.sendmeafrica.com');
  assert.equal(h.apiBaseFor('sendmeafrica.com'), 'https://api.sendmeafrica.com');
  assert.equal(h.apiBaseFor('evil.example'), 'https://api.sendmeafrica.com');
  assert.equal(h.apiBaseFor('localhost'), 'http://localhost:8091');
});
