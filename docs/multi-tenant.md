# Multi-tenant: one workflow, many clients

There is no workflow per client. One pipeline serves all of them, and `bot_id`
decides at run time which persona, knowledge and data apply.

| | One workflow per client | One workflow, many tenants |
|---|---|---|
| Add a client | Copy and edit the flow | Insert config and knowledge |
| Fix a bug | Once per copy | Once |
| Ship a bug | Hits one client | Hits every client |
| Customize deeply | Easy | Needs a config option |

The third row is the price of the design, and the reason the shared path has
tests.

## What varies by tenant

| Aspect | Where it lives |
|---|---|
| Persona and rules | `bot_config.system_prompt` |
| Model and retrieval settings | `llm_model`, `rag_enabled`, `rag_top_k` |
| Active integrations | `bot_config.integrations` |
| Knowledge | `knowledge` rows with that `bot_id` |
| Leads, messages, telemetry | Rows with that `bot_id` |

## Isolation

Three layers, from weakest to strongest:

1. **Every query filters by `bot_id`.** The integration test loads two tenants
   that share a contact id and checks that neither sees the other's rows.
2. **Composite foreign keys.** `messages` and `turn_telemetry` reference
   `leads (bot_id, id)`, so the database rejects a message attached to another
   tenant's lead even if the code gets it wrong. This is tested too.
3. **Row-Level Security.** Recommended in production and not included here. It
   covers the case the first two do not: a query that forgets its filter.

Integration credentials stay in the n8n credential store. `bot_config` holds
flags, never tokens.

## The vector index does not know about tenants

HNSW finds the nearest vectors first and applies `WHERE bot_id = ...` afterwards.
When a small tenant shares a large table, most of the nearest vectors belong to
others, and the query can return fewer than top-K rows, or none.

Options, in the order I would try them:

1. **Iterative scans**, from pgvector 0.8. `SET hnsw.iterative_scan =
   strict_order` keeps scanning until enough rows pass the filter.
2. **A partial index per tenant**, when there are few tenants and some are large.
3. **Partitioning `knowledge` by `bot_id`**, when there are many.

A tenant with a few thousand chunks may not need the vector index at all: an exact
scan over `idx_knowledge_bot` returns the true nearest rows.

## Adding a client

```sql
INSERT INTO bot_config (bot_id, display_name, system_prompt, integrations)
VALUES (
  'tenant_d',
  'Acme assistant',
  'You are the assistant for Acme. Be precise, and hand off to a person when asked.',
  '{"crm": true, "handoff": true, "channels": ["whatsapp"]}'::jsonb
);
```

Then load the client's documents into `knowledge` as chunks with embeddings, and
point their channel at the webhook. The workflow itself does not change.
