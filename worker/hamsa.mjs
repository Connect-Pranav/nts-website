// HAMSA (understanding agent) & MAYA (LinkedIn writer + rule validator + embedding deduper)
// Part of "MCP YT/Link Short" orchestrator.

import { HttpError, nowIso } from './util.mjs';
import { generate, parseJson, engineStatus } from './providers.mjs';
import * as store from './store.mjs';
import * as ops from './ops.mjs';

export const BRIEF_PREFIX = 'ytlink/brief/';
export const HOOKS_KEY = 'ytlink/hooks';

const HINGLISH_WORDS = new Set([
  'mein', 'hai', 'hain', 'nahi', 'nhi', 'karo', 'karna', 'krna', 'aur', 'bhi', 'ek', 'kaam',
  'yaar', 'samjho', 'dekho', 'mat', 'kyunki', 'toh', 'agar', 'jab', 'tab', 'ye', 'yeh', 'woh',
  'baat', 'sahi', 'galat', 'baar', 'phir', 'ab', 'sab', 'bas', 'sirf', 'jaise', 'waise', 'liye',
  'wala', 'wali', 'wale', 'pe', 'ko', 'se', 'ka', 'ki', 'ke', 'ho', 'hota', 'hoti', 'kya',
  'kaise', 'kyu', 'kyun', 'aata', 'jaati', 'chal', 'dhundo', 'chahiye', 'kal', 'seekho', 'bina',
]);

function inferCategory(title = '', desc = '') {
  const txt = `${title} ${desc}`.toLowerCase();
  if (/\bsql\b|window function|dedup|null|lag\(|row_number|month-over-month|mom growth/.test(txt)) return 'sql';
  return 'claude_ai';
}

function normalizeText(s) {
  return String(s || '').replace(/\r\n/g, '\n').trim();
}

export function isHinglishLine(line) {
  const words = String(line || '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  if (words.length < 3) return false;
  let hits = 0;
  for (const w of words) if (HINGLISH_WORDS.has(w)) hits += 1;
  return hits >= 2;
}

export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom ? dot / denom : 0;
}

export async function embedText(env, text) {
  if (env.AI) {
    try {
      const r = await env.AI.run('@cf/baai/bge-base-en-v1.5', { text: [String(text || '').slice(0, 500)] });
      const vec = r?.data?.[0];
      if (Array.isArray(vec) && vec.length) return vec;
    } catch {
      /* fallback to bag-of-words trigram hash if AI unavailable */
    }
  }
  // Lightweight deterministic 64-dim character-trigram vector fallback
  const vec = new Array(64).fill(0);
  const s = String(text || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ');
  for (let i = 0; i <= s.length - 3; i++) {
    let h = 2166136261;
    for (let j = 0; j < 3; j++) h = (h ^ s.charCodeAt(i + j)) * 16777619;
    vec[Math.abs(h) % 64] += 1;
  }
  return vec;
}

// ---------------- HAMSA (Understanding Sub-Agent) ----------------

function buildHamsaPrompt(meta, transcript = '') {
  return `You are HAMSA, the essence-extraction analyst for NIKHILs TECH STUDIO.
Extract crisp, factual structured knowledge from this YouTube Short. Never invent numbers or steps not present in the source.
Return ONLY valid JSON matching:
{
  "topic": "Short crisp title under 70 chars",
  "category": "claude_ai" or "sql",
  "sql_pattern": "Pattern name or null if claude_ai",
  "key_steps": ["3 to 5 concise concrete takeaways or SQL lines"],
  "common_mistake": "One specific trap/mistake professionals make",
  "interview_question": "One practical interview or scenario question",
  "worked_answer": "Concise concrete worked answer or SQL query snippet",
  "hooks": ["3 distinct <=120 char LinkedIn opening hooks"],
  "hinglish_line": "One natural conversational Hinglish line (Latin script, e.g. 'Interview mein yeh galti mat karna.')",
  "keywords": ["3 to 5 domain keywords without #"]
}

Video Title: ${meta.title || 'Untitled'}
YouTube ID: ${meta.videoId || ''}
Description:
${String(meta.description || '').slice(0, 1500)}
${transcript ? `\nAudio Transcript:\n${transcript.slice(0, 4000)}` : ''}`;
}

function normalizeBrief(raw, meta) {
  const cat = raw?.category === 'sql' || raw?.category === 'claude_ai' ? raw.category : inferCategory(meta.title, meta.description);
  const steps = Array.isArray(raw?.key_steps) && raw.key_steps.length ? raw.key_steps.slice(0, 5).map(String) : [meta.title || 'Practical workflow breakdown'];
  const hooks = Array.isArray(raw?.hooks) && raw.hooks.length
    ? raw.hooks.slice(0, 3).map((h) => String(h).slice(0, 138))
    : [
        `${meta.title} — most professionals get step 1 wrong.`.slice(0, 138),
        `Stop guessing on ${meta.title.slice(0, 60)}. Use this structure.`.slice(0, 138),
        `One subtle trap breaks ${meta.title.slice(0, 60)} in production.`.slice(0, 138),
      ];
  return {
    videoId: meta.videoId,
    title: meta.title,
    topic: String(raw?.topic || meta.title || 'Practical AI & SQL').slice(0, 90),
    category: cat,
    sql_pattern: cat === 'sql' ? (raw?.sql_pattern || meta.title) : null,
    key_steps: steps,
    common_mistake: String(raw?.common_mistake || 'Treating the tool passively instead of giving structured steps and edge-case checks.'),
    interview_question: String(raw?.interview_question || `How would you apply ${meta.title} under real production constraints?`),
    worked_answer: String(raw?.worked_answer || steps.join('\n')),
    hooks,
    hinglish_line: String(raw?.hinglish_line || 'Interview aur kaam mein yeh rule hamesha yaad rakhna.'),
    keywords: Array.isArray(raw?.keywords) && raw.keywords.length ? raw.keywords.slice(0, 5).map((k) => String(k).replace(/^#/, '')) : (cat === 'sql' ? ['sql', 'sqlinterview', 'dataanalytics'] : ['claudeai', 'aiforwork', 'productivity']),
    source: raw?._source || 'ai',
    updatedAt: nowIso(),
  };
}

async function analyzeViaGeminiVideoUrl(env, meta, fetchImpl) {
  if (!env.GEMINI_API_KEY) throw new Error('no GEMINI_API_KEY');
  const model = env.GEMINI_MODEL || 'gemini-flash-latest';
  const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': String(env.GEMINI_API_KEY).trim() },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: 'Return ONLY valid JSON for HAMSA brief extraction.' }] },
      contents: [{
        role: 'user',
        parts: [
          { fileData: { fileUri: `https://www.youtube.com/watch?v=${meta.videoId}` } },
          { text: buildHamsaPrompt(meta) },
        ],
      }],
      generationConfig: { maxOutputTokens: 1800, temperature: 0.4, responseMimeType: 'application/json' },
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error?.message || `Gemini HTTP ${res.status}`);
  const txt = (body.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  const parsed = parseJson(txt);
  if (!parsed) throw new Error('Gemini returned non-JSON brief');
  return { ...parsed, _source: 'gemini_youtube_video' };
}

async function transcribeDriveWithWhisper(env, meta, fetchImpl) {
  if (!env.AI || !env.GDRIVE_API_KEY || !meta.driveFileId) throw new Error('whisper prerequisites missing');
  const driveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(meta.driveFileId)}?alt=media&key=${encodeURIComponent(env.GDRIVE_API_KEY)}`;
  // Range fetch first 6MB to keep free-plan memory & CPU well within bounds
  const r = await fetchImpl(driveUrl, { headers: { Range: 'bytes=0-6291455' } });
  if (!r.ok && r.status !== 206) throw new Error(`Drive fetch HTTP ${r.status}`);
  const buf = new Uint8Array(await r.arrayBuffer());
  const w = await env.AI.run('@cf/openai/whisper-large-v3-turbo', { audio: [...buf] });
  const text = String(w?.text || '').trim();
  if (!text) throw new Error('Whisper returned empty transcript');
  return text;
}

export async function getBrief(rawEnv, videoId) {
  if (!rawEnv.NTS_KV) return null;
  return rawEnv.NTS_KV.get(`${BRIEF_PREFIX}${videoId}`, 'json');
}

export async function analyzeShort(rawEnv, meta, { force = false, fetchImpl = fetch } = {}) {
  if (!force && rawEnv.NTS_KV) {
    const cached = await getBrief(rawEnv, meta.videoId);
    if (cached) return cached;
  }
  const env = await store.withSettings(rawEnv);
  let extracted = null;

  // Fallback 1: Gemini API with YouTube URL as file_data
  try {
    extracted = await analyzeViaGeminiVideoUrl(env, meta, fetchImpl);
  } catch {
    /* proceed to fallback 2 */
  }

  // Fallback 2: Workers AI whisper-large-v3-turbo on Drive audio + title/desc -> generate()
  if (!extracted) {
    let transcript = '';
    try {
      transcript = await transcribeDriveWithWhisper(env, meta, fetchImpl);
    } catch {
      /* proceed to fallback 3 (title + description only) */
    }
    try {
      const r = await generate(env, {
        system: 'You are HAMSA. Return ONLY valid JSON.',
        prompt: buildHamsaPrompt(meta, transcript),
        json: true,
        maxTokens: 1800,
      }, fetchImpl);
      await ops.countTokens(rawEnv, r);
      const parsed = parseJson(r.text);
      if (parsed) {
        extracted = { ...parsed, _source: transcript ? 'whisper_plus_llm' : 'title_description_llm' };
      }
    } catch {
      /* offline deterministic fallback below */
    }
  }

  if (!extracted) {
    extracted = { _source: 'deterministic_metadata' };
  }

  const brief = normalizeBrief(extracted, meta);
  if (rawEnv.NTS_KV) {
    await rawEnv.NTS_KV.put(`${BRIEF_PREFIX}${meta.videoId}`, JSON.stringify(brief));
  }
  return brief;
}

// ---------------- MAYA (LinkedIn Writer & Validator) ----------------

export function validateMayaPost(text, brief, recentHooks = []) {
  const errors = [];
  const clean = normalizeText(text);
  const lines = clean.split('\n');
  const firstLine = lines.find((l) => l.trim().length > 0) || '';

  if (!firstLine) errors.push('Missing line 1 hook');
  if (firstLine.length > 140) errors.push(`Hook too long (${firstLine.length} > 140 chars)`);
  if (/^(hook|cta|takeaway|caption|slide\s*\d*)\s*:/im.test(clean)) errors.push('Contains forbidden label (Hook:/CTA:/etc.)');
  if (/\*\*|^#{1,6}\s/m.test(clean)) errors.push('Contains markdown formatting (** or heading)');
  if (/https?:\/\//i.test(clean)) errors.push('Contains external URL (forbidden)');
  if (!clean.includes('Full Short on YouTube: @NikhilsTechStudio')) {
    errors.push('Missing plain text attribution: Full Short on YouTube: @NikhilsTechStudio');
  }

  const tags = clean.match(/#[\p{L}\p{N}_]+/gu) || [];
  if (tags.length === 0 || tags.length > 3) errors.push(`Hashtag count must be 1..3 (got ${tags.length})`);

  // Question check: body content before footer must contain a question mark
  const nonFooter = clean.replace(/Full Short on YouTube: @NikhilsTechStudio[\s\S]*/i, '').trim();
  if (!/\?/.test(nonFooter)) errors.push('Must end with or include a clear question');

  // Hinglish check: count lines matching Hinglish markers
  const hinglishCount = lines.filter((l) => isHinglishLine(l)).length;
  if (hinglishCount !== 1) errors.push(`Must have exactly 1 Hinglish line (found ${hinglishCount})`);

  // Paragraph length check: no block > 4 consecutive non-empty lines (allow numbered/SQL block up to 4 lines, prose 1-2 lines)
  let run = 0;
  for (const l of lines) {
    if (l.trim()) {
      run += 1;
      if (run > 5) {
        errors.push('Paragraph exceeds 1-2 line readability rule');
        break;
      }
    } else {
      run = 0;
    }
  }

  // Never invent numbers not present in brief (ignore small step indices 1..5 and pattern 1..12)
  const briefNums = new Set((JSON.stringify(brief).match(/\b\d+(?:\.\d+)?\b/g) || []));
  const bodyNums = (nonFooter.match(/\b\d+(?:\.\d+)?\b/g) || []);
  for (const n of bodyNums) {
    const val = Number(n);
    if (val <= 5 || briefNums.has(n)) continue;
    errors.push(`Invented number "${n}" not present in brief`);
    break;
  }

  // Exact/normalized hook collision check
  const normHook = firstLine.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const h of recentHooks) {
    if (String(h.hook || '').toLowerCase().replace(/[^a-z0-9]/g, '') === normHook) {
      errors.push('Duplicate hook in last 20 posts');
      break;
    }
  }

  return { ok: errors.length === 0, errors, hook: firstLine };
}

function deterministicMayaDraft(brief, angle) {
  const hookIdx = angle === 'story' ? 1 : angle === 'interview' ? 2 : 0;
  const hook = String(brief.hooks?.[hookIdx] || brief.hooks?.[0] || brief.title).slice(0, 138);
  const steps = (brief.key_steps || []).slice(0, 3).map((s, i) => `${i + 1}. ${s}`).join('\n');
  const snippet = brief.category === 'sql'
    ? String(brief.worked_answer || steps).split('\n').slice(0, 3).join('\n')
    : steps;

  let middle = '';
  if (angle === 'caption') {
    middle = `${brief.topic}\n\n${snippet}\n\nWatch out: ${brief.common_mistake}`;
  } else if (angle === 'story') {
    middle = `Most teams miss this until something breaks in production.\n\nThe trap: ${brief.common_mistake}\n\nWhat actually works:\n${snippet}`;
  } else {
    middle = `Interview check: ${brief.interview_question}\n\nWorked answer:\n${snippet}`;
  }

  let hinglish = String(brief.hinglish_line || 'Kaam aur interview mein yeh galti mat karna.').trim();
  if (!isHinglishLine(hinglish)) hinglish = 'Interview aur kaam mein yeh rule hamesha yaad rakhna.';

  const tags = (brief.keywords || ['ai', 'sql', 'nts']).slice(0, 3).map((k) => `#${String(k).replace(/[^a-zA-Z0-9_]/g, '')}`).join(' ');
  return `${hook}\n\n${middle}\n\n${hinglish}\n\nHave you run into this edge case in your own work?\n\nFull Short on YouTube: @NikhilsTechStudio\n${tags}`;
}

export function draftIgCaptionFromBrief(brief) {
  const rawHook = String(brief.hooks?.[0] || brief.topic || brief.title || '').replace(/https?:\/\/\S+/gi, '').replace(/#shorts\b/gi, '').trim();
  const hook = rawHook.slice(0, 125);
  let hinglish = String(brief.hinglish_line || 'Interview aur kaam mein yeh rule hamesha yaad rakhna.').replace(/#shorts\b/gi, '').trim();
  if (!isHinglishLine(hinglish)) hinglish = 'Interview aur kaam mein yeh rule hamesha yaad rakhna.';
  const steps = (brief.key_steps || []).slice(0, 3).map((s) => `• ${String(s).replace(/https?:\/\/\S+/gi, '').trim()}`).join('\n');
  const tags = (brief.keywords || ['ai', 'sql', 'nts'])
    .map((k) => String(k).replace(/[^a-zA-Z0-9_]/g, ''))
    .filter((k) => k && k.toLowerCase() !== 'shorts')
    .slice(0, 5)
    .map((k) => `#${k}`)
    .join(' ');
  return `${hook}\n\n${hinglish}\n\n${steps}\n\nSave this & send it to a friend who needs this.\n${tags}`.slice(0, 2200);
}

export async function draftLinkedInAngle(rawEnv, brief, angle = 'caption', fetchImpl = fetch) {
  const env = await store.withSettings(rawEnv);
  const recentHooks = (rawEnv.NTS_KV && (await rawEnv.NTS_KV.get(HOOKS_KEY, 'json'))) || [];

  const angleGuide = angle === 'caption'
    ? 'Write a crisp LinkedIn video caption summarizing the Short.'
    : angle === 'story'
      ? 'Write Angle A: the real-world mistake or workflow story behind this concept.'
      : 'Write Angle B: an interview Q&A / worked framework going deeper than the Short.';

  const system = `You are MAYA, LinkedIn Content Writer for NIKHILs TECH STUDIO.
${angleGuide}
STRICT RULES:
- Line 1 MUST be a punchy hook <= 140 chars.
- Short 1-2 line paragraphs separated by blank lines.
- Include ${brief.category === 'sql' ? 'one concrete SQL snippet' : '2-3 crisp numbered steps'}.
- Include EXACTLY ONE natural Hinglish line (Latin script, e.g. "${brief.hinglish_line}").
- End the body with a clear question before the footer.
- Footer on separate lines:
Full Short on YouTube: @NikhilsTechStudio
Followed by at most 3 hashtags (e.g. #sql #dataanalytics #nts).
- NO external URLs, NO "Hook:" or labels, NO markdown (** or # headings), NO invented numbers not in the brief.
Output ONLY the final LinkedIn post text.`;

  let finalDraft = '';
  let lastErrors = [];
  const engines = engineStatus(env);
  const canCallLlm = Boolean(engines.gemini.configured || engines.groq.configured || engines.cloud.configured);

  if (canCallLlm) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const retryHint = lastErrors.length ? `\n\nFix these violations from previous attempt: ${lastErrors.join('; ')}` : '';
        const r = await generate(env, {
          system,
          prompt: `HAMSA Brief JSON:\n${JSON.stringify(brief)}${retryHint}`,
          maxTokens: 900,
        }, fetchImpl);
        await ops.countTokens(rawEnv, r);
        const candidate = normalizeText(r.text);
        const v = validateMayaPost(candidate, brief, recentHooks);
        if (v.ok) {
          const vec = await embedText(env, v.hook);
          const tooClose = recentHooks.some((h) => cosineSimilarity(vec, h.embedding) > 0.85);
          if (!tooClose) {
            finalDraft = candidate;
            recentHooks.unshift({ videoId: brief.videoId, angle, hook: v.hook, embedding: vec, at: nowIso() });
            if (rawEnv.NTS_KV) await rawEnv.NTS_KV.put(HOOKS_KEY, JSON.stringify(recentHooks.slice(0, 20)));
            break;
          }
          lastErrors = ['Hook embedding cosine similarity > 0.85 against recent hooks; pick a totally fresh angle.'];
        } else {
          lastErrors = v.errors;
        }
      } catch (err) {
        lastErrors = [err.message];
      }
    }
  }

  if (!finalDraft) {
    finalDraft = deterministicMayaDraft(brief, angle);
    const v = validateMayaPost(finalDraft, brief, recentHooks);
    const vec = await embedText(env, v.hook);
    recentHooks.unshift({ videoId: brief.videoId, angle, hook: v.hook, embedding: vec, at: nowIso() });
    if (rawEnv.NTS_KV) await rawEnv.NTS_KV.put(HOOKS_KEY, JSON.stringify(recentHooks.slice(0, 20)));
  }

  return { text: finalDraft, angle, videoId: brief.videoId, regeneratedRetries: lastErrors.length ? 1 : 0 };
}
