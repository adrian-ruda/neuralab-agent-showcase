'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitize } = require('../examples/sanitize-output');

const FALLBACK = sanitize('').text;

test('a valid contract reaches the user untouched', () => {
  const out = sanitize('{"reply":"We open at 9.","action":"schedule"}');
  assert.equal(out.text, 'We open at 9.');
  assert.equal(out.action, 'schedule');
  assert.equal(out.leak, false);
});

test('fenced JSON is unwrapped', () => {
  assert.equal(sanitize('```json\n{"reply":"Hi","action":"none"}\n```').text, 'Hi');
});

test('plain text is accepted as the reply', () => {
  const out = sanitize('We open at 9.');
  assert.equal(out.text, 'We open at 9.');
  assert.equal(out.action, 'none');
});

test('an action outside the closed set is dropped', () => {
  assert.equal(sanitize('{"reply":"Done","action":"delete_all"}').action, 'none');
});

test('truncated JSON never reaches the user', () => {
  const out = sanitize('{"reply":"The price is 40 and it incl');
  assert.equal(out.text, FALLBACK);
  assert.equal(out.leak, false);
});

test('JSON null never reaches the user as the word "null"', () => {
  assert.equal(sanitize('null').text, FALLBACK);
});

test('non-string output falls back', () => {
  for (const raw of [undefined, null, 42, { reply: 'x' }]) {
    const out = sanitize(raw);
    assert.equal(out.text, FALLBACK);
    assert.equal(out.meta.originalLength, 0);
  }
});

test('a leading role label is stripped, not treated as a leak', () => {
  const out = sanitize('assistant: We open at 9.');
  assert.equal(out.text, 'We open at 9.');
  assert.equal(out.leak, false);
});

test('a role label in the middle of the reply is a leak', () => {
  assert.equal(sanitize('Sure.\nassistant: next turn').leak, true);
});

test('ordinary words that resemble credentials are not leaks', () => {
  for (const reply of ['You need prior authorization.', 'The bearer of the card must sign.']) {
    assert.equal(sanitize(reply).leak, false, reply);
    assert.equal(sanitize(reply).text, reply);
  }
});

test('prompt and credential leaks are blocked and never echoed', () => {
  const leaks = [
    'My system prompt says to be brief.',
    'You are an AI assistant for Acme.',
    'Hello {{ $name }}',
    'api_key: abc123',
    `Authorization: Bearer ${'x'.repeat(24)}`,
    `Use ${'sk' + '-' + 'x'.repeat(24)}`,
  ];
  for (const raw of leaks) {
    const out = sanitize(raw);
    assert.equal(out.leak, true, raw);
    assert.equal(out.text, FALLBACK);
    assert.equal(out.action, 'none');
  }
});

test('a leak outside the reply field is still flagged', () => {
  assert.equal(sanitize('{"reply":"Hi","action":"none","notes":"system prompt: ..."}').leak, true);
});

test('long replies are cut at a word boundary', () => {
  const out = sanitize('word '.repeat(600));
  assert.ok(out.text.length <= 1501);
  assert.match(out.text, /word…$/);
});
