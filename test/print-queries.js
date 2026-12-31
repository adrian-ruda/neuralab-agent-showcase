// Prints the workflow's SQL as PREPARE statements, so test/integration.sh runs
// the queries that ship in the example and not a copy of them.

'use strict';

const { nodes } = require('../examples/workflow-inbound.example.json');

for (const node of nodes) {
  if (!node.parameters.query) continue;
  const name = node.name.toLowerCase().replace(/\W+/g, '_');
  console.log(`PREPARE ${name} AS\n${node.parameters.query}\n`);
}
