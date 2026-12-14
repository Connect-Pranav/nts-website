// NTS COMMAND — IG Reels Autopilot Engine & MCP Server Tools
// Streams MP4 + JPEG covers from Google Drive via HMAC-signed proxy URLs (zero buffer),
// stages & publishes Instagram Reels via Graph API (Instagram Login / Facebook Login),
// refreshes Instagram Login tokens (>7d), runs hourly cron, and notifies Telegram.

import { z } from 'zod';
import { HttpError, nowIso, newId, safeEqual, publicBase } from './util.mjs';
import * as store from './store.mjs';
import * as ops from './ops.mjs';
import { sendNotice } from './telegram.mjs';

export const KV_QUEUE_KEY = 'ig_reels/queue';
const DEFAULT_IG_USER_ID = '17841420276355296';
const DEFAULT_PUBLIC_ORIGIN = 'https://nts-website.aistudio09.workers.dev';
const IG_GRAPH_HOST = 'https://graph.instagram.com';
const FB_GRAPH_HOST = 'https://graph.facebook.com';
const FB_GRAPH_API = 'https://graph.facebook.com/v21.0';
const MAX_PROXY_TTL_SEC = 24 * 3600;
const REFRESH_INTERVAL_MS = 7 * 86400_000;
const STAGE_AHEAD_MS = 65 * 60_000;
const PUBLISH_EARLY_GRACE_MS = 2 * 60_000;
const MISSED_SLOT_GRACE_MS = 90 * 60_000;
const MAX_PUBLISHES_PER_RUN = 2;
const IST_OFFSET_MS = 5.5 * 3600_000;
const isSqlItem = (item) => /\bsql\b|null|window|dedup|growth|running total/i.test(`${item?.title || ''} ${item?.caption || ''}`);

export async function isInstagramPaused(rawEnv) {
  if (!rawEnv.NTS_KV) return false;
  return (await rawEnv.NTS_KV.get('pause:instagram')) === 'true';
}

const kv = (env) => {
  if (!env.NTS_KV) throw new HttpError(503, 'Storage is not connected (NTS_KV missing).');
  return env.NTS_KV;
};

// ---------------- Validation & Helpers ----------------

export function countHashtags(caption) {
  const m = String(caption || '').match(/#[\p{L}\p{N}_]+/gu);
  return m ? m.length : 0;
}

export function validateCaption(caption, { strict = false } = {}) {
  if (typeof caption !== 'string' || !caption.trim()) {
    throw new HttpError(400, 'Caption is required.');
  }
  if (caption.length > 2200) {
    throw new HttpError(400, `Caption exceeds 2200 characters (${caption.length}).`);
  }
  const tags = countHashtags(caption);
  if (tags > 5) {
    throw new HttpError(400, `Caption has ${tags} hashtags (maximum 5 allowed for IG Reels).`);
  }
  if (strict) {
    if (/youtube\.com|youtu\.be/i.test(caption)) {
      throw new HttpError(400, 'IG Reels caption must not contain YouTube links.');
    }
    if (/#shorts\b/i.test(caption)) {
      throw new HttpError(400, 'IG Reels caption must not contain #shorts.');
    }
  }
  return caption;
}

async function hmacKey(secret, usage = ['sign', 'verify']) {
  if (!secret || String(secret).length < 16) {
    throw new HttpError(503, 'REELS_SIGNING_KEY secret is not configured (min 16 chars).');
  }
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    usage
  );
}

const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function signPayload(secret, id, expSec) {
  const key = await hmacKey(secret, ['sign']);
  const msg = new TextEncoder().encode(`${id}.${expSec}`);
  const sig = await crypto.subtle.sign('HMAC', key, msg);
  return toHex(sig);
}

export async function verifySignature(secret, id, expParam, sigParam, nowSec = Math.floor(Date.now() / 1000)) {
  if (!expParam || !sigParam) return { ok: false, reason: 'Missing exp or sig parameter.' };
  if (!/^\d{9,14}$/.test(String(expParam))) return { ok: false, reason: 'Invalid exp format.' };
  const exp = Number(expParam);
  if (exp < nowSec) return { ok: false, reason: 'Signed URL expired.' };
  if (exp - nowSec > MAX_PROXY_TTL_SEC + 120) return { ok: false, reason: 'Expiry window exceeds 24h limit.' };
  if (!/^[a-f0-9]{64}$/i.test(String(sigParam))) return { ok: false, reason: 'Invalid signature format.' };
  const expected = await signPayload(secret, id, exp);
  if (!safeEqual(expected, String(sigParam).toLowerCase())) {
    return { ok: false, reason: 'Signature mismatch.' };
  }
  return { ok: true, exp };
}

export async function buildSignedProxyUrls(rawEnv, item, origin) {
  const env = await store.withSettings(rawEnv);
  const base = String(origin || publicBase(env) || DEFAULT_PUBLIC_ORIGIN).replace(/\/+$/, '');
  const exp = Math.floor(Date.now() / 1000) + MAX_PROXY_TTL_SEC;
  const videoSig = await signPayload(env.REELS_SIGNING_KEY, item.id, exp);
  const videoUrl = `${base}/api/public/reel/${encodeURIComponent(item.id)}.mp4?exp=${exp}&sig=${videoSig}`;
  let coverUrl = null;
  if (item.coverFileId) {
    const coverSig = await signPayload(env.REELS_SIGNING_KEY, item.id, exp);
    coverUrl = `${base}/api/public/reel-cover/${encodeURIComponent(item.id)}.jpg?exp=${exp}&sig=${coverSig}`;
  }
  return { videoUrl, coverUrl, exp };
}

// ---------------- Queue Storage ----------------

export async function getQueue(rawEnv) {
  const list = rawEnv.NTS_KV ? (await rawEnv.NTS_KV.get(KV_QUEUE_KEY, 'json')) || [] : [];
  return [...list].sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || Date.parse(a.publishAtUTC || 0) - Date.parse(b.publishAtUTC || 0));
}

export async function saveQueue(rawEnv, items) {
  const sorted = [...items].sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || Date.parse(a.publishAtUTC || 0) - Date.parse(b.publishAtUTC || 0));
  await kv(rawEnv).put(KV_QUEUE_KEY, JSON.stringify(sorted));
  return sorted;
}

export const APPROVED_TEN_REELS = [
  {
    id: 'reel_01',
    order: 1,
    title: 'Anthropic: Stop Building AI Agents',
    youtubeId: 'vQb105ZeyS0',
    driveFileId: '19-OTgOu4BPE_OTNpC2INitFz6guT7-TO',
    coverFileId: '1hCY2LYnoi3FMoQBbM5lPTr2oiVygb_10',
    publishAtUTC: '2026-12-07T14:05:00Z',
    caption: "Anthropic's own engineers say: stop building a new AI agent for every task. Teach one agent SKILLS instead.\nChatbot vs Agent vs Skill — explained in 3 minutes, simple Hinglish mein 👇\n• Chatbot = consultant, Agent = employee, Skill = training binder\n• Why skills beat more agents for real work\nSave this before you build your next AI workflow & send it to a friend who's into AI.\n#claudeai #anthropic #aiagents #aitools #artificialintelligence",
  },
  {
    id: 'reel_02',
    order: 2,
    title: 'SQL Pattern 1: Deduplication',
    youtubeId: 'OCQj3ploPJQ',
    driveFileId: '12vFow63qxxs6boBqh55tCSIzQUwmaYg1',
    coverFileId: '1igUy2NtQcycb0pxTOKw8-52RFJnjjQb9',
    publishAtUTC: '2026-12-08T15:05:00Z',
    caption: "SQL interview question: how do you keep only one row per device when the table has duplicates? (Pattern 1 of 12)\nInterview mein yeh pattern almost har baar aata hai 👇\n• ROW_NUMBER() OVER (PARTITION BY device ORDER BY latest first)\n• Keep rn = 1\n• Trap: same timestamp → add a tie-breaker (sync_id)\nSave this for your next SQL round & send it to a friend who's job-hunting.\nNext: Pattern 2 (Running Total) on Thursday — follow so you don't miss it.\n#sqlinterview #sql #dataanalyst #dataanalytics #interviewprep",
  },
  {
    id: 'reel_03',
    order: 3,
    title: 'Stop Using Claude AI Like Google',
    youtubeId: 'HV4icmNsn2s',
    driveFileId: '1dbAj3gQlAbzgTkVFKZhg3wrxm3t9R6Ti',
    coverFileId: '1YMpHmg5MQynaZPL5T29pvpYTQIM3RmRK',
    publishAtUTC: '2026-12-09T14:05:00Z',
    caption: "Your Claude answers feel generic because you stop at one prompt.\nEk hi chat mein 4 prompts use karo 👇\n1. Context  2. Dig deeper  3. Structure  4. Act\nSave this and try it on your next real work problem. Send it to a colleague who still uses AI like Google.\n#claudeai #aitools #promptengineering #productivity #aiforwork",
  },
  {
    id: 'reel_04',
    order: 4,
    title: 'SQL Pattern 2: Running Total',
    youtubeId: 'luYwYCwmpTI',
    driveFileId: '1qojjghPmWGUDu_TWgy-ux5Jm0AnliWOB',
    coverFileId: '1Hs42DcGssYqQojZXdSvrQZjCSG4o9fA0',
    publishAtUTC: '2026-12-10T15:05:00Z',
    caption: "SQL interview question: running total of earnings per creator — and the trap that silently skips rows. (Pattern 2 of 12)\nQuery chal jaati hai, error bhi nahi aata… phir bhi galat answer 😬\n• SUM(amount) OVER (PARTITION BY creator ORDER BY date, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)\n• GROUP BY squashes rows • default RANGE adds same-day rows in one jump\nSave this for your SQL round & send it to a friend preparing for Amazon interviews.\nNext: Pattern 3 (MoM Growth) next Tuesday.\n#sqlinterview #sql #dataanalyst #windowfunctions #interviewprep",
  },
  {
    id: 'reel_05',
    order: 5,
    title: "If You Still Write Meeting Notes, You're the Bottleneck",
    youtubeId: 'gGkv_e8I_ZA',
    driveFileId: '1ynwEGCh2QtRFZ2hcyLIuKJ94UzJQMMIv',
    coverFileId: '1VC9CJCYWJGZuV6RNZ_8tta2Wt-BhUljH',
    publishAtUTC: '2026-12-14T14:05:00Z',
    caption: "If you still write meeting notes and tasks by hand, you're the bottleneck — not your team.\nI ran 4 meetings through Claude: 19 Asana tasks created, 5 flagged critical, zero typed by me 👇\n• Upload the transcript to Claude with the Asana connector on\n• Review the table first, then tasks get created with owners & dates\nSave this for your next meeting & send it to a manager drowning in follow-ups.\n#claudeai #aiautomation #productivity #asana #aitools",
  },
  {
    id: 'reel_06',
    order: 6,
    title: 'SQL Pattern 3: Month-over-Month Growth',
    youtubeId: 'dMzE0H1mzP8',
    driveFileId: '1t-AKXsBNZiVFepxZHqf1rU84gEe2z_gp',
    coverFileId: '1gfYBimV50UwUHHqKbIDPGNax5dj9j2KR',
    publishAtUTC: '2026-12-15T15:05:00Z',
    caption: "SQL interview question: monthly ad revenue + % change vs last month. Your query runs… and still says 0% growth. (Pattern 3 of 12)\nBug dhundo before the interviewer does 👇\n• DATE_TRUNC + SUM, then LAG()\n• (revenue - prev) * 100.0 / NULLIF(prev, 0)\n• Traps: January is NULL not 0 · write 100.0 · NULLIF for zero months\nSave this & send it to a friend with an Amazon SQL round coming up.\n#sqlinterview #sql #dataanalyst #dataanalytics #interviewprep",
  },
  {
    id: 'reel_07',
    order: 7,
    title: 'Code Review ka kaam AI ne le liya',
    youtubeId: '18KOGQn8QYM',
    driveFileId: '1CSOTio7DD8AC3aHjKRTIWB0Cwfzumt2d',
    coverFileId: '1xRl_vebrscrjpwkjYgk9EPZNzkmQ6lON',
    publishAtUTC: '2026-12-16T14:05:00Z',
    caption: "AI can now review your GitHub pull requests, fix failing checks and auto-approve by your own policy rules.\nCode Review ka kaam AI ne le liya? 🤖 Quick breakdown 👇\n• Code Review modes: Quick, Standard, Deep\n• PR Steward fixes failing checks & merge conflicts\n• Approvals follow your policy.md rules\nWill AI make developers faster or replace them? Comment your take 👇 and send this to a dev friend.\n#claudeai #anthropic #github #codereview #aitools",
  },
  {
    id: 'reel_08',
    order: 8,
    title: 'SQL NULL Trap: NOT IN returned 0 rows',
    youtubeId: '2M8yplcsnrM',
    driveFileId: '1WQylAnyiV4CMzWFac2pXQEjqNumyxPep',
    coverFileId: '1iq4ETq8jJsCGfgaxKeWowix8DskQ6tVW',
    publishAtUTC: '2026-12-17T15:05:00Z',
    caption: "SQL interview trap: NOT IN + one NULL = 0 rows. A real FAANG-style question.\nFind every show with ZERO subscribers — aur NOT IN ne sab kuch wipe kar diya 😱\n• Fix: NOT EXISTS (or LEFT JOIN … IS NULL)\n• Rule: never use NOT IN on a column that can be NULL\nSave this before your next SQL interview & send it to a data analyst friend.\n#sqlinterview #sql #dataanalyst #faang #interviewprep",
  },
  {
    id: 'reel_09',
    order: 9,
    title: 'Ad Cost Doubled? Ask Claude These 4 Prompts',
    youtubeId: 'K4NIX1-VThA',
    driveFileId: '1qozPG49LN82hPPG_jFACNzYOJpdeQIFr',
    coverFileId: '1uuWsY9KAM_I3V1C90i8ueSpyRuS1QZ-x',
    publishAtUTC: '2026-12-21T14:05:00Z',
    caption: "Google Ads cost per sale doubled from ₹450 to ₹900? Ask Claude these 4 prompts in one chat.\nManager ko plan kal chahiye tha — yeh 4 follow-ups ne fix kiya 👇\n• Give full context (brand, numbers, what changed)\n• Rank the 5 likely reasons + which report proves each\n• Table of top 3 fixes, time needed, expected drop\nSave this & send it to a performance marketer friend.\n#claudeai #googleads #digitalmarketing #performancemarketing #aitools",
  },
  {
    id: 'reel_10',
    order: 10,
    title: "Anthropic's New AI Policy: Don't Be Cruel to Claude?",
    youtubeId: 'mYvzQswRok4',
    driveFileId: '1VgKDP8jU7IOY2Z0e7cGMAAueTOUFRrEO',
    coverFileId: '14j00nDb6Qmhu1YLKO8aY0WjxaVznKR9I',
    publishAtUTC: '2026-12-22T14:05:00Z',
    caption: "Anthropic's updated usage policy now bans \"sustained and needless cruelty\" toward its AI models. Will venting or dark fiction get you banned?\nShort answer: nahi. Here's what the rule actually says 👇\n• What counts and what doesn't\n• How Claude handles it\n• Why Anthropic drew this line\nSave this & send it to a friend who uses Claude daily.\n#claudeai #anthropic #ainews #artificialintelligence #technews",
  },
];

export async function seedApprovedTen(rawEnv) {
  const existing = await getQueue(rawEnv);
  const byId = new Map(existing.map((x) => [x.id, x]));
  for (const s of APPROVED_TEN_REELS) {
    if (!byId.has(s.id)) {
      byId.set(s.id, {
        ...s,
        status: 'queued',
        containerId: null,
        mediaId: null,
        permalink: null,
        attempts: 0,
        lastError: null,
        updatedAt: nowIso(),
      });
    }
  }
  const saved = await saveQueue(rawEnv, [...byId.values()]);
  await ops.log(rawEnv, 'instagram', `IG Reels queue seeded (${saved.length} items)`);
  return { ok: true, count: saved.length, queue: saved };
}

export async function addItem(rawEnv, input) {
  validateCaption(input.caption);
  const list = await getQueue(rawEnv);
  const nextOrder = input.order ?? (list.reduce((m, x) => Math.max(m, Number(x.order) || 0), 0) + 1);
  const item = {
    id: input.id || newId('reel'),
    order: Number(nextOrder),
    title: String(input.title || '').trim(),
    youtubeId: String(input.youtubeId || '').trim(),
    driveFileId: String(input.driveFileId || '').trim(),
    coverFileId: String(input.coverFileId || '').trim(),
    caption: input.caption,
    publishAtUTC: new Date(input.publishAtUTC).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    status: input.status || 'queued',
    containerId: input.containerId || null,
    mediaId: input.mediaId || null,
    permalink: input.permalink || null,
    attempts: Number(input.attempts || 0),
    lastError: input.lastError || null,
    updatedAt: nowIso(),
  };
  const existingIdx = list.findIndex((x) => x.id === item.id || (item.youtubeId && x.youtubeId === item.youtubeId && input.replaceByYoutubeId));
  if (existingIdx >= 0) list[existingIdx] = item;
  else list.push(item);
  await saveQueue(rawEnv, list);
  await ops.log(rawEnv, 'instagram', `IG Reel queued (#${item.order}): "${item.title}" for ${item.publishAtUTC}`);
  return item;
}

export async function updateItem(rawEnv, id, patch) {
  const list = await getQueue(rawEnv);
  const idx = list.findIndex((x) => x.id === id);
  if (idx < 0) throw new HttpError(404, `IG Reel ${id} not found.`);
  const item = { ...list[idx] };
  if (patch.caption !== undefined) {
    validateCaption(patch.caption);
    item.caption = patch.caption;
  }
  if (patch.publishAtUTC !== undefined) {
    const ms = Date.parse(patch.publishAtUTC);
    if (Number.isNaN(ms)) throw new HttpError(400, 'publishAtUTC must be a valid ISO timestamp.');
    item.publishAtUTC = new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  if (patch.status !== undefined) {
    if (!['queued', 'container_created', 'published', 'failed', 'vetoed'].includes(patch.status)) {
      throw new HttpError(400, 'Invalid status.');
    }
    item.status = patch.status;
    if (patch.status === 'queued') {
      item.attempts = 0;
      item.lastError = null;
      item.containerId = null;
    }
  }
  if (patch.driveFileId !== undefined) item.driveFileId = String(patch.driveFileId).trim();
  if (patch.coverFileId !== undefined) item.coverFileId = String(patch.coverFileId).trim();
  item.updatedAt = nowIso();
  list[idx] = item;
  await saveQueue(rawEnv, list);
  return item;
}

// ---------------- Streaming Media Proxy ----------------

async function fetchDriveUpstream(driveUrl, isHead, range, fetchImpl) {
  const reqHeaders = {};
  if (range) reqHeaders.Range = range;
  let driveResp = await fetchImpl(driveUrl, { method: isHead ? 'HEAD' : 'GET', headers: reqHeaders, redirect: 'follow' });
  let headFallbackTotal = null;

  // Some Drive endpoints return 405 on HEAD or omit content-length; fall back to 1-byte Range GET without buffering
  if (isHead && (driveResp.status === 405 || !driveResp.headers.get('content-length') || !driveResp.ok)) {
    try { await driveResp.body?.cancel(); } catch {}
    driveResp = await fetchImpl(driveUrl, { method: 'GET', headers: { Range: 'bytes=0-0' }, redirect: 'follow' });
    const cr = driveResp.headers.get('content-range') || '';
    const m = cr.match(/\/(\d+)$/);
    if (m) headFallbackTotal = m[1];
    else if (driveResp.headers.get('content-length')) headFallbackTotal = driveResp.headers.get('content-length');
    try { await driveResp.body?.cancel(); } catch {}
  }

  const upstreamType = driveResp.headers.get('content-type') || '';
  if ((driveResp.ok || driveResp.status === 206) && /^text\/html/i.test(upstreamType)) {
    try { await driveResp.body?.cancel(); } catch {}
    return { ok: false, status: 502, reason: 'Drive upstream returned HTML interstitial instead of media.' };
  }

  return { ok: driveResp.ok || driveResp.status === 206, status: driveResp.status, driveResp, headFallbackTotal };
}

export async function handleProxy(rawEnv, request, url, kind, id, fetchImpl = fetch) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  const env = await store.withSettings(rawEnv);
  if (!env.REELS_SIGNING_KEY) return new Response('Proxy signing key not configured.', { status: 503 });

  const check = await verifySignature(env.REELS_SIGNING_KEY, id, url.searchParams.get('exp'), url.searchParams.get('sig'));
  if (!check.ok) return new Response(check.reason, { status: 403 });

  const list = await getQueue(rawEnv);
  const item = list.find((x) => x.id === id || x.driveFileId === id || x.coverFileId === id);
  const fileId = item ? (kind === 'cover' ? item.coverFileId : item.driveFileId) : null;
  if (!fileId) return new Response('Media not found in queue.', { status: 404 });

  const candidates = [];
  if (env.GDRIVE_API_KEY) {
    candidates.push(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&key=${encodeURIComponent(env.GDRIVE_API_KEY)}`);
  }
  candidates.push(`https://drive.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(fileId)}`);

  const range = request.headers.get('range');
  const isHead = request.method === 'HEAD';
  let chosen = null;
  let lastFail = null;

  for (const upstreamUrl of candidates) {
    const attempt = await fetchDriveUpstream(upstreamUrl, isHead, range, fetchImpl);
    if (attempt.ok) {
      chosen = attempt;
      break;
    }
    lastFail = attempt;
    if (!isHead && attempt.driveResp?.body) {
      try { await attempt.driveResp.body.cancel(); } catch {}
    }
  }

  if (!chosen) {
    const st = lastFail?.status === 404 ? 404 : 502;
    return new Response(lastFail?.reason || `Drive upstream error ${lastFail?.status || 502}`, { status: st });
  }

  const { driveResp, headFallbackTotal } = chosen;
  const outHeaders = new Headers();
  outHeaders.set('Content-Type', kind === 'cover' ? 'image/jpeg' : 'video/mp4');
  outHeaders.set('Accept-Ranges', 'bytes');
  outHeaders.set('Cache-Control', 'private, max-age=3600');

  if (headFallbackTotal) {
    outHeaders.set('Content-Length', headFallbackTotal);
  } else {
    const cl = driveResp.headers.get('content-length');
    if (cl) outHeaders.set('Content-Length', cl);
    const cr = driveResp.headers.get('content-range');
    if (cr) outHeaders.set('Content-Range', cr);
  }

  const outStatus = isHead ? 200 : (driveResp.status === 206 ? 206 : 200);
  return new Response(isHead ? null : driveResp.body, {
    status: outStatus,
    headers: outHeaders,
  });
}

// ---------------- Instagram Graph API Client & Token Upkeep ----------------

export async function resolveIgContext(rawEnv) {
  const env = await store.withSettings(rawEnv);
  const tok = env.IG_ACCESS_TOKEN;
  if (!tok) {
    throw new HttpError(409, 'Instagram is not connected (IG_ACCESS_TOKEN missing). Paste a 60-day IGAA… token in Dev Settings.');
  }
  const meta = (rawEnv.NTS_KV && (await rawEnv.NTS_KV.get('ig/meta', 'json'))) || {};
  // Auto-detect token type: IGAA… always uses graph.instagram.com; EAA… uses graph.facebook.com
  const isFb = tok.startsWith('IG') ? false : (tok.startsWith('EAA') || meta.mode === 'fb');
  const host = isFb ? FB_GRAPH_HOST : IG_GRAPH_HOST;
  const igUserId = env.IG_USER_ID || meta.id || DEFAULT_IG_USER_ID;
  return { env, tok, host, isFb, igUserId, meta };
}

async function igFetch(host, tok, path, { method = 'GET', params = {}, bodyParams = null } = {}, fetchImpl = fetch) {
  const u = new URL(`${host}${path}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
  }
  const init = { method };
  if (method === 'POST') {
    const form = new URLSearchParams();
    for (const [k, v] of Object.entries(bodyParams || {})) {
      if (v !== undefined && v !== null) form.set(k, String(v));
    }
    form.set('access_token', tok);
    init.headers = { 'content-type': 'application/x-www-form-urlencoded' };
    init.body = form.toString();
  } else {
    u.searchParams.set('access_token', tok);
  }
  const res = await fetchImpl(u.toString(), init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const msg = String(data.error?.message || `HTTP ${res.status}`).split(tok).join('***');
    throw new HttpError(res.status === 400 && data.error?.code === 190 ? 409 : 502, `Instagram API: ${msg}`);
  }
  return data;
}

export async function refreshTokenIfDue(rawEnv, fetchImpl = fetch) {
  const env = await store.withSettings(rawEnv);
  if (!env.IG_ACCESS_TOKEN || !rawEnv.NTS_KV) return { refreshed: false, reason: 'no_token' };
  const meta = (rawEnv.NTS_KV && (await rawEnv.NTS_KV.get('ig/meta', 'json'))) || {};
  const isFb = env.IG_ACCESS_TOKEN.startsWith('EAA') || (meta.mode === 'fb' && !env.IG_ACCESS_TOKEN.startsWith('IG'));
  const lastMs = meta.refreshedAt ? Date.parse(meta.refreshedAt) : 0;

  if (isFb) {
    // Non-expiring system user tokens (meta.exp == null) do not need refresh; expiring 60-day EAA user tokens renew via fb_exchange_token.
    if (!meta.exp || !env.IG_APP_ID || !env.IG_APP_SECRET) {
      return { refreshed: false, reason: 'facebook_system_token' };
    }
    if (lastMs && Date.now() - lastMs <= REFRESH_INTERVAL_MS && meta.exp - Date.now() > 14 * 86400_000) {
      return { refreshed: false, reason: 'fresh', refreshedAt: meta.refreshedAt };
    }
    const u = new URL(`${FB_GRAPH_API}/oauth/access_token`);
    u.searchParams.set('grant_type', 'fb_exchange_token');
    u.searchParams.set('client_id', env.IG_APP_ID);
    u.searchParams.set('client_secret', env.IG_APP_SECRET);
    u.searchParams.set('fb_exchange_token', env.IG_ACCESS_TOKEN);
    const res = await fetchImpl(u.toString());
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      const msg = String(data.error?.message || `HTTP ${res.status}`).split(env.IG_ACCESS_TOKEN).join('***');
      await sendNotice(env, `*SAMANVAYA Alert — FB 60-Day IG Token Refresh Failed*\n${msg}\nReconnect Instagram in /dev Settings.`, fetchImpl);
      throw new HttpError(502, `Instagram FB token refresh failed: ${msg}`);
    }
    await store.saveSetting(rawEnv, { name: 'IG_ACCESS_TOKEN', value: data.access_token });
    const expMs = Date.now() + (Number(data.expires_in) || 5_184_000) * 1000;
    const nextMeta = { ...meta, mode: 'fb', tokenType: 'facebook_graph', exp: expMs, refreshedAt: nowIso() };
    await rawEnv.NTS_KV.put('ig/meta', JSON.stringify(nextMeta));
    await ops.log(rawEnv, 'system', `IG Reels Autopilot refreshed 60-day FB IG token (expires ${new Date(expMs).toISOString().slice(0, 10)})`);
    return { refreshed: true, tokenType: 'facebook_graph', expiresAt: new Date(expMs).toISOString() };
  }

  if (lastMs && Date.now() - lastMs <= REFRESH_INTERVAL_MS) {
    return { refreshed: false, reason: 'fresh', refreshedAt: meta.refreshedAt };
  }
  const u = new URL(`${IG_GRAPH_HOST}/refresh_access_token`);
  u.searchParams.set('grant_type', 'ig_refresh_token');
  u.searchParams.set('access_token', env.IG_ACCESS_TOKEN);
  const res = await fetchImpl(u.toString());
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const msg = String(data.error?.message || `HTTP ${res.status}`).split(env.IG_ACCESS_TOKEN).join('***');
    await sendNotice(env, `*SAMANVAYA Alert — IG Token Refresh Failed*\n${msg}\nPaste a fresh IGAA… token in Dev Settings.`, fetchImpl);
    throw new HttpError(502, `Instagram token refresh failed: ${msg}`);
  }
  await store.saveSetting(rawEnv, { name: 'IG_ACCESS_TOKEN', value: data.access_token });
  const expMs = Date.now() + (Number(data.expires_in) || 5_184_000) * 1000;
  const nextMeta = { ...meta, mode: 'ig', tokenType: 'instagram_login', exp: expMs, refreshedAt: nowIso() };
  if (rawEnv.NTS_KV) await rawEnv.NTS_KV.put('ig/meta', JSON.stringify(nextMeta));
  await ops.log(rawEnv, 'system', `IG Reels Autopilot refreshed Instagram token (expires ${new Date(expMs).toISOString().slice(0, 10)})`);
  return { refreshed: true, tokenType: 'instagram_login', expiresAt: new Date(expMs).toISOString() };
}

// ---------------- Stage & Publish State Machine ----------------

async function notifyOutcome(rawEnv, item, outcomeLabel, extra = '', fetchImpl = fetch) {
  const env = await store.withSettings(rawEnv);
  const linkLine = item.permalink ? `\n*Permalink:* ${item.permalink}` : '';
  const errLine = item.lastError ? `\n*Error:* ${item.lastError}` : '';
  const msg = `*IG Reels Autopilot — ${outcomeLabel}*\n*Title:* ${item.title}\n*Status:* \`${item.status}\`${linkLine}${errLine}${extra ? `\n${extra}` : ''}`;
  await sendNotice(env, msg, fetchImpl);
}

export async function stage(rawEnv, itemOrId, origin, fetchImpl = fetch) {
  if (await isInstagramPaused(rawEnv)) throw new HttpError(409, 'Instagram channel is paused (pause:instagram=true).');
  const list = await getQueue(rawEnv);
  const id = typeof itemOrId === 'string' ? itemOrId : itemOrId?.id;
  const idx = list.findIndex((x) => x.id === id);
  if (idx < 0) throw new HttpError(404, `IG Reel ${id} not found.`);
  const item = { ...list[idx] };

  validateCaption(item.caption);
  const { tok, host, igUserId } = await resolveIgContext(rawEnv);
  const { videoUrl, coverUrl } = await buildSignedProxyUrls(rawEnv, item, origin);

  const bodyParams = {
    media_type: 'REELS',
    video_url: videoUrl,
    caption: item.caption,
    share_to_feed: 'true',
  };
  if (coverUrl) bodyParams.cover_url = coverUrl;

  const target = host === IG_GRAPH_HOST ? `/${igUserId}/media` : `/${igUserId}/media`;
  const created = await igFetch(host, tok, target, { method: 'POST', bodyParams }, fetchImpl);
  item.containerId = created.id;
  item.status = 'container_created';
  item.lastError = null;
  item.updatedAt = nowIso();

  list[idx] = item;
  await saveQueue(rawEnv, list);
  await ops.log(rawEnv, 'instagram', `IG Reel staged (#${item.order}): "${item.title}" (container ${item.containerId})`);
  return item;
}

export async function publish(rawEnv, itemOrId, origin, fetchImpl = fetch, opts = {}) {
  if (await isInstagramPaused(rawEnv)) throw new HttpError(409, 'Instagram channel is paused (pause:instagram=true).');
  const list = await getQueue(rawEnv);
  const id = typeof itemOrId === 'string' ? itemOrId : itemOrId?.id;
  const idx = list.findIndex((x) => x.id === id);
  if (idx < 0) throw new HttpError(404, `IG Reel ${id} not found.`);
  let item = { ...list[idx] };

  // Idempotency guard: if already published with permalink, return proof immediately
  if (item.status === 'published' && item.permalink) {
    return { action: 'already_published', item };
  }

  if (!item.containerId && !item.mediaId) {
    throw new HttpError(400, `IG Reel ${item.id} has no containerId; stage first.`);
  }

  const { tok, host, igUserId } = await resolveIgContext(rawEnv);

  // If mediaId already exists from a prior publish attempt awaiting permalink verification, query permalink directly
  if (item.mediaId && !item.permalink) {
    const p = await igFetch(host, tok, `/${item.mediaId}`, { params: { fields: 'permalink' } }, fetchImpl);
    if (!p?.permalink) {
      throw new HttpError(502, `Instagram media ${item.mediaId} published but permalink not returned by Graph API yet.`);
    }
    item.permalink = p.permalink;
    item.status = 'published';
    item.lastError = null;
    item.updatedAt = nowIso();
    list[idx] = item;
    await saveQueue(rawEnv, list);
    await ops.log(rawEnv, 'publish', `IG Reel published: "${item.title}"`, { url: item.permalink });
    await notifyOutcome(rawEnv, item, 'Published', '', fetchImpl);
    return { action: 'published', item };
  }

  let st = await igFetch(host, tok, `/${item.containerId}`, { params: { fields: 'status_code,status' } }, fetchImpl);
  let code = String(st.status_code || '').toUpperCase();

  if (code === 'IN_PROGRESS' && opts.pollUntilReady) {
    const maxPolls = Number(opts.maxPolls ?? 5);
    const delayMs = Number(opts.pollDelayMs ?? 3500);
    const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    for (let p = 0; p < maxPolls && code === 'IN_PROGRESS'; p++) {
      await sleep(delayMs);
      st = await igFetch(host, tok, `/${item.containerId}`, { params: { fields: 'status_code,status' } }, fetchImpl);
      code = String(st.status_code || '').toUpperCase();
    }
  }

  if (code === 'FINISHED') {
    const idemKey = `idem:ig:${item.id}`;
    const existingProof = rawEnv.NTS_KV ? await rawEnv.NTS_KV.get(idemKey, 'json') : null;
    let mediaId = existingProof?.mediaId || null;
    let permalink = existingProof?.permalink || null;
    if (!mediaId) {
      const pub = await igFetch(
        host,
        tok,
        `/${igUserId}/media_publish`,
        { method: 'POST', bodyParams: { creation_id: item.containerId } },
        fetchImpl
      );
      mediaId = pub.id;
    }
    item.mediaId = mediaId;
    if (!permalink) {
      const p = await igFetch(host, tok, `/${item.mediaId}`, { params: { fields: 'permalink' } }, fetchImpl).catch(() => ({}));
      permalink = p.permalink || null;
    }
    if (!permalink) {
      // Never mark PUBLISHED without a permalink from the API
      item.lastError = 'Published mediaId created; waiting for Instagram Graph API permalink.';
      item.updatedAt = nowIso();
      list[idx] = item;
      await saveQueue(rawEnv, list);
      if (rawEnv.NTS_KV) await rawEnv.NTS_KV.put(idemKey, JSON.stringify({ mediaId, permalink: null }), { expirationTtl: 86400 * 30 });
      return { action: 'awaiting_permalink', item };
    }
    if (rawEnv.NTS_KV) {
      await rawEnv.NTS_KV.put(idemKey, JSON.stringify({ mediaId, permalink, at: nowIso() }), { expirationTtl: 86400 * 30 });
    }
    item.permalink = permalink;
    item.status = 'published';
    item.lastError = null;
    item.updatedAt = nowIso();
    list[idx] = item;
    await saveQueue(rawEnv, list);
    await ops.log(rawEnv, 'publish', `IG Reel published: "${item.title}"`, { url: permalink });
    await notifyOutcome(rawEnv, item, 'Published', '', fetchImpl);
    return { action: 'published', item };
  }

  if (code === 'IN_PROGRESS') {
    item.updatedAt = nowIso();
    list[idx] = item;
    await saveQueue(rawEnv, list);
    return { action: 'in_progress', item };
  }

  // ERROR / EXPIRED / unexpected status_code -> retry container creation once (attempts < 2)
  const errDetail = String(st.status || code || 'Unknown container error');
  if ((item.attempts || 0) < 2) {
    item.attempts = (item.attempts || 0) + 1;
    item.lastError = errDetail;
    item.updatedAt = nowIso();
    list[idx] = item;
    await saveQueue(rawEnv, list);
    const restaged = await stage(rawEnv, item.id, origin, fetchImpl);
    return { action: 'retried_stage', item: restaged };
  }

  item.status = 'failed';
  item.lastError = errDetail;
  item.updatedAt = nowIso();
  list[idx] = item;
  await saveQueue(rawEnv, list);
  await ops.log(rawEnv, 'error', `IG Reel failed (#${item.order}): "${item.title}" — ${errDetail}`);
  await notifyOutcome(rawEnv, item, 'Failed', '', fetchImpl);
  return { action: 'failed', item };
}

export async function publishNow(rawEnv, id, origin, fetchImpl = fetch, opts = {}) {
  const list = await getQueue(rawEnv);
  const found = list.find((x) => x.id === id);
  if (!found) throw new HttpError(404, `IG Reel ${id} not found.`);
  if (found.status === 'published') return { action: 'already_published', item: found };

  let current = found;
  try {
    if (!current.containerId || current.status === 'queued' || current.status === 'failed') {
      if (current.status === 'failed') {
        current = await updateItem(rawEnv, current.id, { status: 'queued' });
      }
      current = await stage(rawEnv, current.id, origin, fetchImpl);
    }
    return await publish(rawEnv, current.id, origin, fetchImpl, {
      pollUntilReady: opts.pollUntilReady ?? true,
      maxPolls: opts.maxPolls,
      pollDelayMs: opts.pollDelayMs,
      sleep: opts.sleep,
    });
  } catch (err) {
    await notifyOutcome(rawEnv, { ...current, lastError: err.message }, 'Publish Failed', '', fetchImpl).catch(() => {});
    throw err;
  }
}

// ---------------- Slot Math & Hourly Scheduled Autopilot ----------------

function istDateKey(utcMs) {
  const di = new Date(utcMs + IST_OFFSET_MS);
  return `${di.getUTCFullYear()}-${String(di.getUTCMonth() + 1).padStart(2, '0')}-${String(di.getUTCDate()).padStart(2, '0')}`;
}

export function nextFreeSlotForItem(item, usedDates, nowMs = Date.now()) {
  const targetHour = isSqlItem(item) ? 20 : 19;
  for (let offset = 0; offset < 120; offset++) {
    const cand = new Date(nowMs + offset * 86400_000 + IST_OFFSET_MS);
    const dow = cand.getUTCDay();
    if (dow < 1 || dow > 4) continue; // Mon-Thu only
    const dateStr = `${cand.getUTCFullYear()}-${String(cand.getUTCMonth() + 1).padStart(2, '0')}-${String(cand.getUTCDate()).padStart(2, '0')}`;
    if (usedDates.has(dateStr)) continue;
    const utcMs = Date.UTC(cand.getUTCFullYear(), cand.getUTCMonth(), cand.getUTCDate(), targetHour, 35, 0) - IST_OFFSET_MS;
    if (utcMs <= nowMs - PUBLISH_EARLY_GRACE_MS) continue;
    usedDates.add(dateStr);
    return new Date(utcMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  return new Date(nowMs + 7 * 86400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export async function scheduled(rawEnv, fetchImpl = fetch, { nowMs = Date.now() } = {}) {
  if (!rawEnv.NTS_KV) return { skipped: true, reason: 'no_kv' };
  const opsState = await ops.getOps(rawEnv);
  if (opsState.paused || (await isInstagramPaused(rawEnv))) {
    return { skipped: true, reason: 'ops_paused' };
  }

  const env = await store.withSettings(rawEnv);
  const origin = publicBase(env) || DEFAULT_PUBLIC_ORIGIN;

  try {
    await refreshTokenIfDue(rawEnv, fetchImpl);
  } catch (err) {
    await ops.log(rawEnv, 'error', `IG token refresh warning: ${err.message}`);
  }

  const now = nowMs;
  const queue = await getQueue(rawEnv);
  const rescheduled = [];
  const staged = [];
  const published = [];
  const errors = [];

  // 0. Advance any missed/late queued/container_created items (>90m past slot) to next free Mon-Thu slot
  const activeDates = new Set();
  for (const x of queue) {
    if (!['published', 'queued', 'container_created'].includes(x.status)) continue;
    const ms = Date.parse(x.publishAtUTC || '');
    if (Number.isNaN(ms)) continue;
    if (x.status === 'published' || ms >= now - MISSED_SLOT_GRACE_MS) {
      activeDates.add(istDateKey(ms));
    }
  }
  let queueDirty = false;
  for (const item of queue) {
    if (item.status !== 'queued' && item.status !== 'container_created') continue;
    const dueMs = Date.parse(item.publishAtUTC || '');
    if (!Number.isNaN(dueMs) && now - dueMs <= MISSED_SLOT_GRACE_MS) continue;
    item.publishAtUTC = nextFreeSlotForItem(item, activeDates, now);
    if (item.status === 'container_created') {
      item.status = 'queued';
      item.containerId = null;
    }
    item.updatedAt = nowIso();
    rescheduled.push({ id: item.id, publishAtUTC: item.publishAtUTC });
    queueDirty = true;
  }
  if (queueDirty) {
    await saveQueue(rawEnv, queue);
    await ops.log(rawEnv, 'instagram', `IG Reels auto-rescheduled ${rescheduled.length} missed slot(s) to next free Mon-Thu slots`);
  }

  // 1. Stage queued items whose publishAtUTC is within ~1 hour (65 minutes) before the slot
  for (const item of queue) {
    if (item.status !== 'queued') continue;
    const dueMs = Date.parse(item.publishAtUTC || '');
    if (Number.isNaN(dueMs) || dueMs > now + STAGE_AHEAD_MS) continue;
    try {
      const updated = await stage(rawEnv, item.id, origin, fetchImpl);
      staged.push(updated.id);
    } catch (err) {
      errors.push({ id: item.id, phase: 'stage', error: err.message });
      await updateFailure(rawEnv, item.id, err.message, fetchImpl);
    }
  }

  // 2. Publish container_created items whose slot arrived (max 2 per run)
  const freshQueue = await getQueue(rawEnv);
  let publishCount = 0;
  for (const item of freshQueue) {
    if (publishCount >= MAX_PUBLISHES_PER_RUN) break;
    if (item.status !== 'container_created') continue;
    const dueMs = Date.parse(item.publishAtUTC || '');
    if (Number.isNaN(dueMs) || dueMs > now + PUBLISH_EARLY_GRACE_MS) continue;
    try {
      const res = await publish(rawEnv, item.id, origin, fetchImpl);
      published.push({ id: item.id, action: res.action });
      if (res.action === 'published') publishCount += 1;
    } catch (err) {
      errors.push({ id: item.id, phase: 'publish', error: err.message });
      await updateFailure(rawEnv, item.id, err.message, fetchImpl);
    }
  }

  return { ok: true, rescheduled, staged, published, errors };
}

async function updateFailure(rawEnv, id, message, fetchImpl) {
  const list = await getQueue(rawEnv);
  const idx = list.findIndex((x) => x.id === id);
  if (idx < 0) return;
  const item = { ...list[idx] };
  item.attempts = (item.attempts || 0) + 1;
  item.lastError = String(message || 'Unknown error').slice(0, 500);
  if (item.attempts >= 2) item.status = 'failed';
  item.updatedAt = nowIso();
  list[idx] = item;
  await saveQueue(rawEnv, list);
  await ops.log(rawEnv, 'error', `IG Reel error (#${item.order}): "${item.title}" — ${item.lastError}`);
  if (item.status === 'failed') await notifyOutcome(rawEnv, item, 'Failed', '', fetchImpl);
}

// ---------------- Diagnostics & Proxy Test ----------------

export async function checkToken(rawEnv, origin, fetchImpl = fetch) {
  const env = await store.withSettings(rawEnv);
  const meta = (rawEnv.NTS_KV && (await rawEnv.NTS_KV.get('ig/meta', 'json'))) || null;
  const tok = env.IG_ACCESS_TOKEN || '';
  const tokenType = !tok ? 'missing' : (tok.startsWith('EAA') || meta?.mode === 'fb' ? 'facebook_graph' : 'instagram_login');
  const igUserId = env.IG_USER_ID || meta?.id || DEFAULT_IG_USER_ID;

  let igLiveOk = false;
  let igUsername = meta?.username || null;
  let igError = null;
  let permissions = null;
  let fbPageLinked = null;
  let debugExpAt = meta?.exp ? new Date(meta.exp).toISOString() : null;

  if (tok) {
    try {
      const host = tokenType === 'facebook_graph' ? FB_GRAPH_API : IG_GRAPH_HOST;
      const path = tokenType === 'facebook_graph' ? `/${igUserId}` : '/me';
      const fields = tokenType === 'facebook_graph' ? 'id,username' : 'user_id,username';
      const d = await igFetch(host, tok, path, { params: { fields } }, fetchImpl);
      igLiveOk = true;
      igUsername = d.username || igUsername;
    } catch (err) {
      igError = err.message;
    }

    if (tokenType === 'facebook_graph') {
      if (env.IG_APP_ID && env.IG_APP_SECRET) {
        const dbg = await igFetch(FB_GRAPH_API, `${env.IG_APP_ID}|${env.IG_APP_SECRET}`, '/debug_token', { params: { input_token: tok } }, fetchImpl).catch(() => null);
        if (dbg?.data) {
          permissions = {
            isValid: Boolean(dbg.data.is_valid),
            scopes: dbg.data.scopes || [],
            hasContentPublish: Boolean((dbg.data.scopes || []).some((s) => /instagram_(?:business_)?content_publish/.test(s))),
          };
          if (dbg.data.expires_at) debugExpAt = new Date(Number(dbg.data.expires_at) * 1000).toISOString();
        }
      }
      const pages = await igFetch(FB_GRAPH_API, tok, '/me/accounts', { params: { fields: 'id,name,instagram_business_account{id,username}' } }, fetchImpl).catch(() => null);
      if (pages?.data) {
        const linked = pages.data.find((p) => p.instagram_business_account?.id === igUserId) || pages.data.find((p) => p.instagram_business_account);
        fbPageLinked = linked ? { pageId: linked.id, pageName: linked.name, igId: linked.instagram_business_account.id, igUsername: linked.instagram_business_account.username } : false;
      }
    }
  }

  const queue = await getQueue(rawEnv);
  let proxyTest = { tested: false, ok: false, note: 'Queue is empty or REELS_SIGNING_KEY missing' };
  const sample = queue[0];
  if (sample && env.REELS_SIGNING_KEY) {
    const base = String(origin || publicBase(env) || DEFAULT_PUBLIC_ORIGIN).replace(/\/+$/, '');
    const { videoUrl } = await buildSignedProxyUrls(rawEnv, sample, base);
    try {
      const proxyUrlObj = new URL(videoUrl);
      const fakeReq = new Request(videoUrl, { method: 'HEAD' });
      const res = await handleProxy(rawEnv, fakeReq, proxyUrlObj, 'video', sample.id, fetchImpl);
      proxyTest = {
        tested: true,
        ok: res.ok,
        status: res.status,
        contentType: res.headers.get('content-type'),
        contentLength: res.headers.get('content-length'),
        sampleId: sample.id,
        signedUrl: videoUrl,
      };
    } catch (err) {
      proxyTest = { tested: true, ok: false, error: err.message, sampleId: sample.id };
    }
  }

  const opsState = await ops.getOps(rawEnv);
  return {
    tokenConfigured: Boolean(tok),
    tokenType,
    igUserId,
    igUsername,
    igLiveOk,
    igError,
    permissions,
    fbPageLinked,
    expiresAt: debugExpAt,
    refreshedAt: meta?.refreshedAt || null,
    gdriveKeyConfigured: Boolean(env.GDRIVE_API_KEY),
    signingKeyConfigured: Boolean(env.REELS_SIGNING_KEY),
    autopilotPaused: Boolean(opsState.paused),
    queueCount: queue.length,
    proxyTest,
  };
}

/**
 * Task 3 queue slot helper:
 * - Resets failed items to queued and places unposted items into consecutive free Mon-Thu slots
 *   (19:35 IST AI / 20:35 IST SQL) with no same-day collisions.
 */
export async function rescheduleMissedAndShiftQueue(rawEnv, { igLive = false, nowMs = Date.now() } = {}) {
  const queue = await getQueue(rawEnv);
  const d = new Date(nowMs + IST_OFFSET_MS);
  const istHour = d.getUTCHours();
  const todayDateStr = istDateKey(nowMs);

  const usedDates = new Set(
    queue.filter((x) => x.status === 'published').map((x) => {
      const m = Date.parse(x.publishAtUTC || '');
      return Number.isNaN(m) ? '' : istDateKey(m);
    }).filter(Boolean)
  );

  let shifted = 0;
  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    if (item.status === 'published') continue;

    if (item.order === 1 && igLive && istHour < 22) {
      item.publishAtUTC = new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
      item.status = item.status === 'failed' ? 'queued' : item.status;
      item.attempts = item.status === 'queued' ? 0 : item.attempts;
      item.lastError = null;
      usedDates.add(todayDateStr);
      shifted++;
      continue;
    }

    item.publishAtUTC = nextFreeSlotForItem(item, usedDates, nowMs);
    if (item.status === 'failed' || item.status === 'container_created') {
      item.status = 'queued';
      item.attempts = 0;
      item.containerId = null;
      item.lastError = null;
    }
    item.updatedAt = nowIso();
    shifted++;
  }
  await saveQueue(rawEnv, queue);
  return { ok: true, shifted, queue };
}

export async function testProxyForItem(rawEnv, id, origin, fetchImpl = fetch) {
  const list = await getQueue(rawEnv);
  const item = list.find((x) => x.id === id);
  if (!item) throw new HttpError(404, `IG Reel ${id} not found.`);
  const { videoUrl, coverUrl } = await buildSignedProxyUrls(rawEnv, item, origin);
  const res = await handleProxy(rawEnv, new Request(videoUrl, { method: 'HEAD' }), new URL(videoUrl), 'video', item.id, fetchImpl);
  return {
    ok: res.ok,
    status: res.status,
    contentType: res.headers.get('content-type'),
    contentLength: res.headers.get('content-length'),
    videoUrl,
    coverUrl,
  };
}

// ---------------- MCP TOOLS REGISTRY ----------------

export const IG_REELS_MCP_TOOLS = {
  ig_reels_get_queue: {
    description: 'Read all scheduled, staged, published, or failed items in the Instagram Reels Autopilot queue.',
    input: {},
    run: async (env) => ({ queue: await getQueue(env) }),
  },
  ig_reels_add_item: {
    description: 'Add or upsert an Instagram Reel item into the automated publishing queue.',
    input: {
      id: z.string().max(60).optional(),
      order: z.number().int().min(1).max(1000).optional(),
      title: z.string().min(2).max(200),
      youtubeId: z.string().min(3).max(40),
      driveFileId: z.string().min(5).max(120),
      coverFileId: z.string().max(120).optional().default(''),
      caption: z.string().min(1).max(2200),
      publishAtUTC: z.string().min(10).max(50),
      replaceByYoutubeId: z.boolean().optional(),
    },
    run: async (env, a) => ({ item: await addItem(env, a) }),
  },
  ig_reels_update_item: {
    description: 'Update an existing IG Reel queue item (caption, schedule time, or status).',
    input: {
      id: z.string().min(2).max(60),
      caption: z.string().min(1).max(2200).optional(),
      publishAtUTC: z.string().min(10).max(50).optional(),
      status: z.enum(['queued', 'container_created', 'published', 'failed', 'vetoed']).optional(),
      driveFileId: z.string().min(5).max(120).optional(),
      coverFileId: z.string().max(120).optional(),
    },
    run: async (env, a) => {
      const { id, ...patch } = a;
      return { item: await updateItem(env, id, patch) };
    },
  },
  ig_reels_publish_now: {
    description: 'Immediately stage and/or publish a pre-approved IG Reel from the queue (not sensitive: pre-approved by owner).',
    input: { id: z.string().min(2).max(60) },
    run: async (env, a) => publishNow(env, a.id, publicBase(env) || DEFAULT_PUBLIC_ORIGIN),
  },
  ig_reels_check_token: {
    description: 'Inspect Instagram token type/expiry, GDRIVE_API_KEY status, REELS_SIGNING_KEY status, and run a live proxy HEAD check.',
    input: {},
    run: async (env) => checkToken(env, publicBase(env) || DEFAULT_PUBLIC_ORIGIN),
  },
  ig_reels_pause: {
    description: 'Pause the IG Reels Autopilot via the global ops kill switch (paused=true).',
    input: {},
    run: async (env) => ops.setOps(env, { paused: true }),
  },
  ig_reels_resume: {
    description: 'Resume the IG Reels Autopilot via the global ops kill switch (paused=false).',
    input: {},
    run: async (env) => ops.setOps(env, { paused: false }),
  },
};
