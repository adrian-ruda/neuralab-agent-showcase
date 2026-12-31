-- Runs the workflow's own queries. Output is compared with integration.expected.

INSERT INTO bot_config (bot_id, display_name, system_prompt, active) VALUES
  ('tenant_a', 'A', 'Persona A', true),
  ('tenant_b', 'B', 'Persona B', true),
  ('tenant_off', 'Off', 'Persona Off', false);

INSERT INTO leads (id, bot_id, channel, external_ref) VALUES
  ('00000000-0000-0000-0000-00000000000a', 'tenant_a', 'whatsapp', 'contact-1'),
  ('00000000-0000-0000-0000-00000000000b', 'tenant_b', 'whatsapp', 'contact-1');

SELECT array_fill(1::real, ARRAY[1536])::vector::text AS near,
       (array_fill(1::real, ARRAY[1000]) || array_fill(-1::real, ARRAY[536]))::vector::text AS far \gset

INSERT INTO knowledge (bot_id, source, chunk, embedding) VALUES
  ('tenant_a', 'a.md', 'A far', :'far'),
  ('tenant_a', 'a.md', 'A near', :'near'),
  ('tenant_b', 'b.md', 'B near', :'near');

\echo '# dedup: new, redelivered, same id in another tenant, inactive tenant, unknown tenant'
EXECUTE atomic_dedup('tenant_a', 'whatsapp', 'm1');
EXECUTE atomic_dedup('tenant_a', 'whatsapp', 'm1');
EXECUTE atomic_dedup('tenant_b', 'whatsapp', 'm1');
EXECUTE atomic_dedup('tenant_off', 'whatsapp', 'm1');
EXECUTE atomic_dedup('nobody', 'whatsapp', 'm1');

\echo '# retrieval: nearest first, never another tenant, empty tenant still returns a row'
EXECUTE rag_retriever('tenant_a', :'near', 4);
EXECUTE rag_retriever('tenant_a', :'near', 1);
EXECUTE rag_retriever('tenant_off', :'near', 4);

\echo '# persist: a clean turn stores both messages, a flagged turn stores only the user message'
EXECUTE persist_turn('tenant_a', '00000000-0000-0000-0000-00000000000a', 'hi', 'hello', false, 'new', 'm', true, 2);
EXECUTE persist_turn('tenant_a', '00000000-0000-0000-0000-00000000000a', 'again', 'fallback', true, 'new', 'm', false, 0);
SELECT role, content FROM messages ORDER BY id;
SELECT final_output, rag_used, rag_chunks, leak_flagged FROM turn_telemetry ORDER BY id;

\echo '# context: history in order, scoped to the tenant even when both share a contact id'
EXECUTE load_tenant_and_lead('tenant_a', 'whatsapp', 'contact-1');
EXECUTE load_tenant_and_lead('tenant_b', 'whatsapp', 'contact-1');

\echo '# a message cannot be attached to a lead of another tenant'
\set ON_ERROR_STOP off
INSERT INTO messages (bot_id, lead_id, role, content)
VALUES ('tenant_b', '00000000-0000-0000-0000-00000000000a', 'user', 'x');
\echo :SQLSTATE
\set ON_ERROR_STOP on
