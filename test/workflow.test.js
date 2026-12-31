'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { codeFor, syncedNodes } = require('../scripts/sync-workflow');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const workflow = JSON.parse(read('examples/workflow-inbound.example.json'));
const schema = read('sql/schema.sql');

const nodes = new Map(workflow.nodes.map((node) => [node.name, node]));
const targets = (name) => (workflow.connections[name]?.main ?? []).map((out) => out.map((c) => c.node));

test('every table the workflow queries exists in schema.sql', () => {
  const tables = new Set([...schema.matchAll(/CREATE TABLE (\w+)/g)].map((m) => m[1]));
  for (const node of nodes.values()) {
    const query = node.parameters.query ?? '';
    const local = new Set([...query.matchAll(/(\w+) AS \(/g)].map((m) => m[1]));
    for (const [, table] of query.matchAll(/\b(?:FROM|INTO|JOIN)\s+(\w+)/g)) {
      assert.ok(tables.has(table) || local.has(table), `${node.name} uses ${table}`);
    }
  }
});

test('every parameterized query receives its values', () => {
  for (const node of nodes.values()) {
    if (/\$1\b/.test(node.parameters.query ?? '')) {
      assert.ok(node.parameters.options?.queryReplacement, node.name);
    }
  }
});

test('connections only point at nodes that exist', () => {
  for (const [from, outputs] of Object.entries(workflow.connections)) {
    assert.ok(nodes.has(from), from);
    for (const { node } of outputs.main.flat()) assert.ok(nodes.has(node), node);
  }
});

test('every branch answers the webhook', () => {
  const answers = (name, seen = new Set()) => {
    if (nodes.get(name).type === 'n8n-nodes-base.respondToWebhook') return true;
    if (seen.has(name)) return false;
    const outputs = targets(name);
    return (
      outputs.length > 0 &&
      outputs.every((out) => out.length > 0 && out.every((n) => answers(n, new Set([...seen, name]))))
    );
  };
  assert.ok(answers('Inbound Webhook'));
});

test('the retrieval decision actually branches the flow', () => {
  const [yes, no] = targets('Use RAG?');
  assert.notDeepEqual(yes, no);
});

test('the model output only reaches the channel through the sanitizer', () => {
  const llm = [...nodes.values()].find((n) => n.name.startsWith('LLM'));
  assert.deepEqual(targets(llm.name), [['Sanitize Output']]);
});

test('the Code nodes carry the current example sources', () => {
  for (const name of syncedNodes) {
    assert.equal(nodes.get(name).parameters.jsCode, codeFor(name), 'run: node scripts/sync-workflow.js');
  }
});

test('the Code nodes run and keep the contract', () => {
  const run = (name, input) => {
    const $input = { first: () => ({ json: input }) };
    const $ = () => ({ first: () => ({ json: { body: { message: 'How much is it?' } } }) });
    return new Function('$input', '$', nodes.get(name).parameters.jsCode)($input, $)[0].json;
  };
  assert.equal(run('Smart RAG Check', { stage: 'closed', user_turns: 9 }).rag.useRag, true);
  assert.equal(run('Sanitize Output', { output: '{"reply":"Hi","action":"none"}' }).text, 'Hi');
});
