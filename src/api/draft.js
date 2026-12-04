// POST /api/draft
// Writes one outreach email for a lead, using the site owner's own AI keys (held as
// Worker secrets, never shipped to the browser). Tries each provider in turn and
// falls back silently if one is missing, rate-limited or failing, so the caller only
// ever sees a finished draft. The prompt is shared, so every provider writes alike.

import { json, problem } from '../lib/http.js';
import { buildPrompt } from '../lib/draft-prompt.js';

const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta';
const GROQ_API = 'https://api.groq.com/openai/v1/chat/completions';
const MAX_BODY_BYTES = 8192;

const isDev = (env) => env && env.ENVIRONMENT === 'development';

// cross-origin headers so the extension (any origin) can call this endpoint
function corsHeaders() {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '86400',
  };
}

async function underLimit(limiter, key, env) {
  if (!limiter) return isDev(env);
  try {
    const { success } = await limiter.limit({ key });
    return success;
  } catch {
    return false;
  }
}

// --- Gemini (Google) ---------------------------------------------------------

// which models this key can use, newest flash first
async function geminiModel(key) {
  const res = await fetch(`${GEMINI_API}/models?key=${key}`);
  if (!res.ok) return 'gemini-flash-latest';
  const data = await res.json();
  const names = (data.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''));
  const flash = names.filter((m) => /flash/i.test(m) && !/thinking|vision|exp|image|tts|audio|live/i.test(m));
  const pool = flash.length ? flash : names;
  const version = (m) => { const x = m.match(/(\d+(?:\.\d+)?)/); return x ? parseFloat(x[1]) : 0; };
  const rank = (m) => (/latest/i.test(m) ? 1000 : 0) + version(m) * 10 + (/lite/i.test(m) ? 1 : 0);
  return pool.sort((a, b) => rank(b) - rank(a))[0] || 'gemini-flash-latest';
}

async function callGemini(prompt, env) {
  const key = env.GEMINI_API_KEY;
  if (!key) return '';
  let model = await geminiModel(key);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await fetch(`${GEMINI_API}/models/${model}:generateContent?key=${key}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.95, maxOutputTokens: 500 },
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) {
      const data = await res.json();
      const parts = data && data.candidates && data.candidates[0]
        && data.candidates[0].content && data.candidates[0].content.parts;
      return (parts || []).map((p) => p.text || '').join('').trim();
    }
    // "...use models/gemini-3.5-flash-lite..." tells us the model to switch to
    const body = await res.text().catch(() => '');
    const m = body.match(/use\s+models\/([\w.-]+)/i);
    if (m && m[1] !== model && attempt === 0) { model = m[1]; continue; }
    throw new Error(`gemini ${res.status}`);
  }
  return '';
}

// --- Groq (OpenAI-compatible) ------------------------------------------------

async function callGroq(prompt, env) {
  const key = env.GROQ_API_KEY;
  if (!key) return '';
  const model = env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  const res = await fetch(GROQ_API, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.9,
      max_tokens: 500,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`groq ${res.status}`);
  const data = await res.json();
  const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  return (text || '').trim();
}

// providers are tried in this order; add more here and the fallback just works
const PROVIDERS = [callGemini, callGroq];

export async function handleDraft(request, env = {}) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
  if (request.method !== 'POST') return problem(405, 'Use POST.', { allow: 'POST', ...corsHeaders() });

  const type = (request.headers.get('content-type') || '').toLowerCase();
  if (!type.startsWith('application/json')) return problem(415, 'Send JSON.', corsHeaders());

  const declared = Number(request.headers.get('content-length') || '0');
  if (declared > MAX_BODY_BYTES) return problem(413, 'Request too large.', corsHeaders());

  let body;
  try {
    body = await request.json();
  } catch {
    return problem(400, 'That request wasn\'t readable.', corsHeaders());
  }
  const lead = body && body.lead;
  if (!lead || typeof lead !== 'object' || !lead.name) return problem(400, 'Missing lead.', corsHeaders());

  // abuse brake: these are the owner's keys, so cap how fast anyone can spend them
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!(await underLimit(env.DRAFT_LIMITER, `ip:${ip}`, env))) {
    return problem(429, 'Too many drafts just now. Please wait a minute.', { 'retry-after': '60', ...corsHeaders() });
  }

  const prompt = buildPrompt(lead, { town: body.town || '', sender: 'Pius' });

  let email = '';
  let lastError = null;
  for (const provider of PROVIDERS) {
    try {
      email = await provider(prompt, env);
      if (email) break;
    } catch (err) {
      lastError = err;
    }
  }

  if (!email) {
    const detail = lastError ? ` (${lastError.message})` : '';
    return problem(502, `Couldn't draft that one right now${detail}.`, corsHeaders());
  }
  return json({ email }, 200, corsHeaders());
}
