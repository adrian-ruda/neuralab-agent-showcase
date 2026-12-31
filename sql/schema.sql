-- Reference schema for a multi-tenant conversational agent with RAG.
-- Generic: no client names, no real data, no credentials.
--
-- Requires PostgreSQL 14+ with pgvector.
--
-- Every table carries bot_id and every query filters by it. In production, add
-- Row-Level Security on bot_id so isolation does not depend on each query
-- remembering the filter. See docs/multi-tenant.md.

CREATE EXTENSION IF NOT EXISTS vector;

-- One row per tenant. Onboarding a client is an INSERT here, not a new workflow.
CREATE TABLE bot_config (
    bot_id           TEXT PRIMARY KEY,
    display_name     TEXT NOT NULL,
    system_prompt    TEXT NOT NULL,                             -- persona and business rules
    llm_model        TEXT NOT NULL DEFAULT 'gemini-2.5-flash',  -- main model
    judge_model      TEXT DEFAULT 'claude',                     -- reviews sensitive replies
    rag_enabled      BOOLEAN NOT NULL DEFAULT TRUE,
    rag_top_k        INT NOT NULL DEFAULT 4 CHECK (rag_top_k > 0),
    business_hours   JSONB NOT NULL DEFAULT '{}'::jsonb,
    integrations     JSONB NOT NULL DEFAULT '{}'::jsonb,        -- crm, calendar, handoff, channels
    handoff_target   TEXT,                                      -- internal reference, never PII
    active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Messaging APIs redeliver. The key is the provider's message id, not a hash of
-- the text: two identical "yes" messages are two messages.
CREATE TABLE inbound_dedup (
    bot_id        TEXT NOT NULL REFERENCES bot_config(bot_id),
    channel       TEXT NOT NULL,
    message_id    TEXT NOT NULL,
    seen_count    INT NOT NULL DEFAULT 1,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (bot_id, channel, message_id)
);

CREATE TABLE leads (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bot_id        TEXT NOT NULL REFERENCES bot_config(bot_id),
    channel       TEXT NOT NULL,                                -- whatsapp, web_widget, ...
    external_ref  TEXT NOT NULL,                                -- opaque contact id in the channel
    display_name  TEXT,
    stage         TEXT NOT NULL DEFAULT 'new'
                  CHECK (stage IN ('new', 'discovery', 'qualifying', 'qualified',
                                   'scheduled', 'handed_off', 'closed')),
    score         INT NOT NULL DEFAULT 0 CHECK (score BETWEEN 0 AND 100),
    metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (bot_id, channel, external_ref),
    UNIQUE (bot_id, id)                                         -- target of the tenant-safe FKs below
);

CREATE INDEX idx_leads_bot_stage ON leads (bot_id, stage);

-- Conversation memory: this is what gets loaded into the model's context.
-- Replies flagged as leaks are never written here.
-- The composite FK makes it impossible to attach a message to another tenant's lead.
CREATE TABLE messages (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    bot_id        TEXT NOT NULL REFERENCES bot_config(bot_id),
    lead_id       UUID NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content       TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (bot_id, lead_id) REFERENCES leads (bot_id, id)
);

CREATE INDEX idx_messages_lead ON messages (bot_id, lead_id, id);

-- Knowledge base. 1536 is the size of OpenAI's text-embedding-3-small; change it
-- to match the embedding model.
CREATE TABLE knowledge (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    bot_id        TEXT NOT NULL REFERENCES bot_config(bot_id),
    source        TEXT,                                         -- e.g. 'faq.md#pricing'
    chunk         TEXT NOT NULL,
    embedding     vector(1536) NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- HNSW applies the bot_id filter after scanning the index, so a small tenant in
-- a large table can get fewer than top-K rows. docs/multi-tenant.md covers the fix.
CREATE INDEX idx_knowledge_embedding
    ON knowledge
    USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64);

CREATE INDEX idx_knowledge_bot ON knowledge (bot_id);

-- One row per turn, for debugging and cost control. This is telemetry, not
-- memory: it is never loaded into the model's context.
CREATE TABLE turn_telemetry (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    bot_id          TEXT NOT NULL REFERENCES bot_config(bot_id),
    lead_id         UUID NOT NULL,
    stage           TEXT,
    llm_model       TEXT,
    rag_used        BOOLEAN NOT NULL DEFAULT FALSE,
    rag_chunks      INT NOT NULL DEFAULT 0,
    final_output    TEXT,                                       -- what the user received
    leak_flagged    BOOLEAN NOT NULL DEFAULT FALSE,
    tokens_prompt   INT,
    tokens_output   INT,
    latency_ms      INT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (bot_id, lead_id) REFERENCES leads (bot_id, id)
);

CREATE INDEX idx_telemetry_bot_time ON turn_telemetry (bot_id, created_at);
