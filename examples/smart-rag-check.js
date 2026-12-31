/**
 * Smart RAG check: decide whether this turn needs the knowledge base.
 *
 * Retrieving on every turn adds tokens and latency. Domain knowledge matters
 * while the lead is asking what is offered; once they are booking, the context
 * is already in the conversation history.
 *
 * Generic example: no client logic, no secrets.
 */

'use strict';

// Same values as the CHECK on leads.stage in sql/schema.sql. A test keeps the
// two lists in agreement.
const EARLY_STAGES = new Set(['new', 'discovery', 'qualifying']);
const LATE_STAGES = new Set(['qualified', 'scheduled', 'handed_off', 'closed']);

// A lead can reopen a factual question at any stage. English and Spanish,
// because the agents behind this pattern serve both.
const FACTUAL_INTENT = [
  /\bhow much\b/i,
  /\bpric(e|es|ing)\b/i,
  /\bhours\b/i,
  /\bdo you offer\b/i,
  /\binclud(e|es|ed)\b/i,
  /\bhow does\b.*\bwork\b/i,
  /\bwhat (is|are)\b/i,
  /\bdifference\b/i,
  /\bcu[aá]nto\b/i,
  /\bprecios?\b/i,
  /\bhorarios?\b/i,
  /\bofrec/i,
  /\bincluye\b/i,
  /\bc[oó]mo funciona\b/i,
  /\bqu[eé] es\b/i,
  /\bdiferencia\b/i,
];

// Only reached when a tenant uses a stage this file does not know.
const DEEP_CONVERSATION_TURNS = 6;

/**
 * @param {object} params
 * @param {string} params.stage       current value of leads.stage
 * @param {string} params.userMessage text of the user's turn
 * @param {number} params.userTurns   user turns so far
 * @param {object} params.tenant      row from bot_config
 * @returns {object} { useRag, topK, reason }
 */
function smartRagCheck({ stage, userMessage, userTurns, tenant }) {
  const topK = Number.isInteger(tenant?.rag_top_k) ? tenant.rag_top_k : 4;
  const decide = (useRag, reason) => ({ useRag, topK, reason });

  if (tenant?.rag_enabled === false) return decide(false, 'rag_disabled_for_tenant');

  // An explicit question wins over the stage.
  if (FACTUAL_INTENT.some((intent) => intent.test(String(userMessage ?? '')))) {
    return decide(true, 'explicit_factual_intent');
  }
  if (EARLY_STAGES.has(stage)) return decide(true, 'early_stage_knowledge_needed');
  if (LATE_STAGES.has(stage)) return decide(false, 'late_stage_context_in_history');

  return Number(userTurns) >= DEEP_CONVERSATION_TURNS
    ? decide(false, 'unknown_stage_deep_conversation')
    : decide(true, 'unknown_stage_default');
}

module.exports = { smartRagCheck };
