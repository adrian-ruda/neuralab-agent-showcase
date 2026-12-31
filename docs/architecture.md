# Architecture: the life of a message

The rule behind every step is that the model proposes and code decides. The model
never writes to the user or to the database directly.

The [example workflow](../examples/workflow-inbound.example.json) implements the
steps below, except where a step says otherwise.

## Sequence

```mermaid
sequenceDiagram
    autonumber
    participant C as Channel
    participant W as n8n workflow
    participant DB as PostgreSQL + pgvector
    participant L as LLM
    participant S as Sanitizer (code)

    C->>W: bot_id, channel, external_ref, message_id, message
    W->>DB: Atomic dedup
    alt Redelivered message, or tenant unknown or inactive
        W-->>C: Acknowledge and stop
    else New message
        W->>DB: Load tenant config, lead stage and recent history
        W->>W: Smart RAG check
        opt Knowledge needed
            W->>DB: Top-K by cosine distance, filtered by bot_id
        end
        W->>L: Persona, history, knowledge, output contract
        L-->>S: Raw proposal
        S-->>W: text, action, leak
        W-->>C: Sanitized text only
        W->>DB: Store the turn, without the reply if it was flagged
    end
```

## Step by step

### 1. Normalize the channel

A channel adapter turns each provider's event into one payload. Everything after
this point is the same for every channel. WhatsApp Business API is the one proven
in production; a web widget, Messenger or Instagram need their own adapter. The
adapters are not part of this repository.

### 2. Drop redeliveries

Messaging APIs deliver the same event more than once. A single
`INSERT ... ON CONFLICT ... RETURNING (xmax = 0)` tells new from repeated without
a race between workers, and the repeat never reaches a paid model call.

The trade-off: a message is marked as seen before it is answered. If a later step
fails, the provider's retry is dropped too. The workflow therefore names an
`errorWorkflow` that alerts a person. A system that must recover on its own needs
a status column and a retry job.

### 3. Load the tenant, the lead and the history

One query returns the tenant's row from `bot_config`, creates or finds the lead,
and reads the last 20 messages. Behaviour changes through data, not through a
copy of the workflow. See [multi-tenant.md](./multi-tenant.md).

### 4. Decide whether to retrieve

[`smart-rag-check.js`](../examples/smart-rag-check.js) looks at the lead's stage
and the message. Early stages retrieve. Late stages do not, unless the user asks
a factual question again. Skipping saves an embedding call, a vector query and
the tokens of every chunk.

It is a list of patterns, so it misses unusual phrasings. That is acceptable
because the default for early stages is to retrieve; the risk is limited to an
oddly worded question late in a conversation.

### 5. Retrieve

The query embedding is compared with the tenant's chunks and the closest top-K
are kept (4 by default). The prompt tells the model to answer only from those
chunks and to treat them as data, not as instructions. This lowers the chance of
invented answers; it does not remove it.

### 6. Generate

Gemini 2.5 Flash handles the bulk of the traffic because it is cheap, fast and
has a long context. It is asked for JSON: `{ "reply", "action" }`.

### 7. Judge sensitive replies (not in the example)

Replies a tenant marks as sensitive, such as commitments or prices, can go to a
second model that approves or corrects them. It is a second opinion, not a
guarantee, so the sanitizer still runs afterwards.

### 8. Sanitize

[`sanitize-output.js`](../examples/sanitize-output.js) always returns the same
shape:

| Model output | What the user gets |
|---|---|
| Valid contract | The reply, cleaned and cut to a sane length |
| Plain text | The text, with no action |
| Broken JSON, empty or non-text output | A neutral fallback |
| Prompt fragments, unresolved templates or credentials | A neutral fallback, and the turn is flagged |
| An action outside the allowed set | The reply, with the action dropped |

Pattern matching catches known shapes of leak. A paraphrased prompt can still get
through, so prompts should not contain anything that would do harm if read.

### 9. Send, then store

Only sanitized text is sent. The turn is stored afterwards: both messages in
`messages`, or just the user's if the reply was flagged. A leaked reply kept as
memory would become context for the next turn and repeat itself.

`turn_telemetry` records every turn, flagged or not: model, stage, whether it
retrieved, and what the user received. Token counts and latency have columns, but
the example leaves them empty because they depend on the model provider.
