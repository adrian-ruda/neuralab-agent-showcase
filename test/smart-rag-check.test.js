'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { smartRagCheck } = require('../examples/smart-rag-check');

const schema = fs.readFileSync(path.join(__dirname, '../sql/schema.sql'), 'utf8');
const check = (over) =>
  smartRagCheck({ stage: 'new', userMessage: 'ok', userTurns: 1, tenant: {}, ...over });

test('every stage the schema allows is classified explicitly', () => {
  const match = schema.match(/CHECK\s*\(stage IN \(([^)]+)\)\)/);
  assert.ok(match, 'leads.stage must be constrained in schema.sql');
  const stages = [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  for (const stage of stages) {
    assert.match(check({ stage }).reason, /^(early|late)_stage/, stage);
  }
});

test('a scheduled lead does not pay for retrieval', () => {
  assert.equal(check({ stage: 'scheduled' }).useRag, false);
});

test('a factual question reopens retrieval at any stage, in English or Spanish', () => {
  for (const userMessage of ['How much is it?', 'What are your hours?', '¿Cuánto sale?', '¿Cómo funciona?']) {
    const out = check({ stage: 'scheduled', userMessage });
    assert.equal(out.useRag, true, userMessage);
    assert.equal(out.reason, 'explicit_factual_intent');
  }
});

test('a tenant with retrieval disabled never retrieves', () => {
  const out = check({ userMessage: 'How much is it?', tenant: { rag_enabled: false } });
  assert.equal(out.useRag, false);
});

test('topK comes from the tenant and defaults to 4', () => {
  assert.equal(check({ tenant: { rag_top_k: 7 } }).topK, 7);
  assert.equal(check({}).topK, 4);
});
