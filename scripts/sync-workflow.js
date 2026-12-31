// Copies the example sources into the workflow's Code nodes, which cannot
// require local files. Run it after editing either example:
//
//   node scripts/sync-workflow.js

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const workflowPath = path.join(root, 'examples/workflow-inbound.example.json');

const GLUE = {
  'Smart RAG Check': {
    source: 'examples/smart-rag-check.js',
    call: `const context = $input.first().json;
const rag = smartRagCheck({
  stage: context.stage,
  userMessage: $('Inbound Webhook').first().json.body.message,
  userTurns: context.user_turns,
  tenant: context,
});
return [{ json: { ...context, rag } }];`,
  },
  'Sanitize Output': {
    source: 'examples/sanitize-output.js',
    call: `return [{ json: sanitize($input.first().json.output) }];`,
  },
};

function codeFor(name) {
  const { source, call } = GLUE[name];
  const code = fs.readFileSync(path.join(root, source), 'utf8').replace(/\nmodule\.exports = .*;\n$/, '\n');
  return `${code}\n${call}\n`;
}

function sync() {
  const workflow = JSON.parse(fs.readFileSync(workflowPath, 'utf8'));
  for (const node of workflow.nodes) {
    if (GLUE[node.name]) node.parameters.jsCode = codeFor(node.name);
  }
  fs.writeFileSync(workflowPath, `${JSON.stringify(workflow, null, 2)}\n`);
}

if (require.main === module) sync();

module.exports = { codeFor, syncedNodes: Object.keys(GLUE) };
