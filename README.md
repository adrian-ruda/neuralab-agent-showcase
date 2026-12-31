# neuralab-agent-showcase

[![CI](https://github.com/adrian-ruda/neuralab-agent-showcase/actions/workflows/ci.yml/badge.svg)](https://github.com/adrian-ruda/neuralab-agent-showcase/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

Reference architecture for a multi-tenant conversational agent: one n8n workflow
serves many clients, answers from a pgvector knowledge base, and passes every
model reply through deterministic code before a user sees it.

The patterns come from WhatsApp agents [Neuralab](https://neuralab.marketing)
runs in production. The code here is a generic, reduced version: no client
data, no real prompts, and not a product you can deploy as is.

## How a message flows

```mermaid
flowchart LR
    IN[Inbound message] --> DEDUP{New message?}
    DEDUP -->|no| ACK[Acknowledge and drop]
    DEDUP -->|yes| LOAD[Load tenant config,<br/>lead and history]
    LOAD --> CHECK{Needs knowledge?}
    CHECK -->|yes| RAG[Embed query and<br/>retrieve top-K]
    CHECK -->|no| CTX[Build context]
    RAG --> CTX
    CTX --> LLM[Gemini 2.5 Flash]
    LLM --> SAN[Sanitizer]
    SAN --> SEND[Send reply]
    SEND --> SAVE[(Store turn<br/>and telemetry)]
```

The model is one component, not the system. It proposes a reply and an action;
code decides whether either one leaves.

## What to read

| File | What it shows |
|---|---|
| [`examples/sanitize-output.js`](./examples/sanitize-output.js) | Turns free-form model output into a fixed contract. Blocks prompt leaks, credentials and broken JSON. |
| [`examples/smart-rag-check.js`](./examples/smart-rag-check.js) | Decides per turn whether retrieval is worth its tokens and latency. |
| [`examples/workflow-inbound.example.json`](./examples/workflow-inbound.example.json) | The n8n workflow from webhook to stored turn. Its Code nodes contain the two files above. |
| [`sql/schema.sql`](./sql/schema.sql) | Tenant config, dedup, leads, messages, knowledge and telemetry. |
| [`docs/architecture.md`](./docs/architecture.md) | Each step, what it prevents, and where it falls short. |
| [`docs/multi-tenant.md`](./docs/multi-tenant.md) | Tenant isolation, onboarding, and a pgvector filtering problem to know about. |

## Decisions worth arguing about

- **One workflow, many tenants.** Adding a client is an `INSERT`, and a fix
  reaches everyone. So does a bug, which is why the shared path is tested.
- **Rules before a second model.** The sanitizer is plain code: free, instant and
  testable. A judge model is reserved for sensitive replies, because it costs a
  second call and can also be wrong.
- **Flagged replies are not remembered.** A leaked reply saved to history becomes
  context for the next turn and repeats itself.
- **Dedup by message id, not by text.** Two identical "yes" messages are two
  messages.
- **PostgreSQL for vectors too.** One database to back up and secure, at the cost
  of the filtering caveat described in the multi-tenant notes.

## Run the tests

The examples have no dependencies. Node 22 or later:

```bash
node --test "test/*.test.js"
```

The integration test applies the schema and runs the workflow's own SQL against
PostgreSQL with pgvector. It covers redelivered messages, tenant isolation, and
flagged replies staying out of history:

```bash
docker run --rm -d --name showcase-db -p 5432:5432 \
  -e POSTGRES_PASSWORD=showcase pgvector/pgvector:pg16
PGHOST=localhost PGUSER=postgres PGPASSWORD=showcase bash test/integration.sh
```

It needs `psql` and an empty database. CI runs both suites on every pull request.

## What is not here

- The judge model, CRM, calendar and human handoff. The workflow returns the
  `action`; acting on it is left out.
- Channel adapters. The webhook expects an already normalized payload.
- Working endpoints. The model and embedding URLs are placeholders, so CI tests
  the code and the SQL but does not execute the workflow inside n8n.

Built by [Adrián Ruda](https://github.com/adrian-ruda), founder of
[Neuralab](https://neuralab.marketing). MIT licensed.
