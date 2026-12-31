/**
 * Deterministic post-LLM sanitization.
 *
 * The model proposes, this code decides what reaches the user. It always
 * returns the same shape: { text, action, leak, meta }.
 *
 * Generic example: no client logic, no secrets.
 */

'use strict';

// Content the tenant's prompt should never let out. Checked against the whole
// model output, because a leak outside `reply` still means the turn is tainted.
const LEAK_MARKERS = [
  /system\s*prompt/i,
  /\bBEGIN\s+INSTRUCTIONS\b/i,
  /\byou are (an|a) (ai|assistant|language model)\b/i,
  /\{\{\s*\$?\w+\s*\}\}/, // unresolved template
  // Credentials need a value next to them. Matching the bare words would block
  // ordinary replies such as "you need prior authorization".
  /\bapi[_-]?key\b["']?\s*[:=]/i,
  /\bbearer\s+[\w.~+/-]{16,}/i,
  /\bsk-[\w-]{20,}/,
];

// The model narrating a dialogue instead of answering. Checked after a leading
// label has been stripped, so "assistant: hello" is cleaned, not rejected.
const ROLE_ECHO = /\bassistant\s*:/i;

const ACTIONS = new Set(['none', 'handoff', 'schedule', 'capture_lead']);

// A chat turn longer than this is usually the model dumping its context.
const MAX_OUTPUT_CHARS = 1500;

const DEFAULT_FALLBACK = "Sorry, I couldn't process that. Could you rephrase it?";

/**
 * Contract agreed with the model:
 *   { "reply": "<text for the user>", "action": "<one of ACTIONS>" }
 * Plain text is accepted as the reply. Broken JSON is not: sending it would
 * show the user half of an internal structure.
 */
function parseLLMOutput(raw) {
  if (typeof raw !== 'string') {
    return { reply: '', action: 'none', parseError: 'non_string_output' };
  }

  const text = raw
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return /^[{[]/.test(text)
      ? { reply: '', action: 'none', parseError: 'malformed_json' }
      : { reply: text, action: 'none', parseError: 'not_json' };
  }

  if (typeof parsed?.reply !== 'string') {
    return { reply: '', action: 'none', parseError: 'missing_reply' };
  }
  return {
    reply: parsed.reply,
    action: ACTIONS.has(parsed.action) ? parsed.action : 'none',
    parseError: null,
  };
}

/** Strips a leading role label and collapses redundant whitespace. */
function cleanText(text) {
  return text
    .replace(/^\s*(assistant|bot|ai)\s*:\s*/i, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Cuts at a word boundary. */
function truncate(text) {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  const cut = text.slice(0, MAX_OUTPUT_CHARS);
  const lastSpace = cut.lastIndexOf(' ');
  return `${lastSpace > 0 ? cut.slice(0, lastSpace) : cut}…`;
}

function detectLeak(raw, reply) {
  return LEAK_MARKERS.some((marker) => marker.test(raw)) || ROLE_ECHO.test(reply);
}

/**
 * @param {unknown} rawOutput raw model output
 * @param {object} [options]
 * @param {string} [options.fallback] shown instead of a bad reply, in the tenant's language
 * @returns {object} { text, action, leak, meta }
 */
function sanitize(rawOutput, { fallback = DEFAULT_FALLBACK } = {}) {
  const raw = typeof rawOutput === 'string' ? rawOutput : '';
  const { reply, action, parseError } = parseLLMOutput(rawOutput);
  const text = cleanText(reply);
  const leak = detectLeak(raw, text);

  if (leak || text === '') {
    return {
      text: fallback,
      action: 'none',
      leak, // the caller must not store turns with leak === true
      meta: {
        reason: leak ? 'leak_detected' : 'empty_reply',
        parseError,
        originalLength: raw.length,
      },
    };
  }

  const finalText = truncate(text);
  return {
    text: finalText,
    action,
    leak: false,
    meta: { parseError, originalLength: raw.length, finalLength: finalText.length },
  };
}

module.exports = { sanitize };
