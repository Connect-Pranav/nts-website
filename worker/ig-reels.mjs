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
const MAX_PROXY_TTL_SEC = 24 * 3600;
const REFRESH_INTERVAL_MS = 7 * 86400_000;
const STAGE_AHEAD_MS = 65 * 60_000;
const MAX_PUBLISHES_PER_RUN = 2;

const kv = (env) => {
  if (!env.NTS_KV) throw new HttpError(503, 'Storage is not connected (NTS_KV missing).');
  return env.NTS_KV;
};

// ---------------- Validation & Helpers ----------------

export function countHashtags(caption) {
  const m = String(caption || '').match(/#[\p{L}\p{N}_]+/gu);
  return m ? m.length : 0;
}

export function validateCaption(caption) {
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

async function saveQueue(rawEnv, items) {
  const sorted = [...items].sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || Date.parse(a.publishAtUTC || 0) - Date.parse(b.publishAtUTC || 0));
  await kv(rawEnv).put(KV_QUEUE_KEY, JSON.stringify(sorted));
  return sorted;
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

export async function handleProxy(rawEnv, request, url, kind, id, fetchImpl = fetch) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  const env = await store.withSettings(rawEnv);
  if (!env.REELS_SIGNING_KEY) return new Response('Proxy signing key not configured.', { status: 503 });
  if (!env.GDRIVE_API_KEY) return new Response('Drive API key not configured.', { status: 503 });

  const check = await verifySignature(env.REELS_SIGNING_KEY, id, url.searchParams.get('exp'), url.searchParams.get('sig'));
  if (!check.ok) return new Response(check.reason, { status: 403 });

  const list = await getQueue(rawEnv);
  const item = list.find((x) => x.id === id || x.driveFileId === id || x.coverFileId === id);
  const fileId = item ? (kind === 'cover' ? item.coverFileId : item.driveFileId) : null;
  if (!fileId) return new Response('Media not found in queue.', { status: 404 });

  const driveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&key=${encodeURIComponent(env.GDRIVE_API_KEY)}`;
  const reqHeaders = {};
  const range = request.headers.get('range');
  if (range) reqHeaders.Range = range;

  const isHead = request.method === 'HEAD';
  let driveResp = await fetchImpl(driveUrl, { method: isHead ? 'HEAD' : 'GET', headers: reqHeaders });

  // Some Drive endpoints return 405 on HEAD; fall back to 1-byte Range GET to read exact total size without buffering
  let headFallbackTotal = null;
  if (isHead && (driveResp.status === 405 || !driveResp.headers.get('content-length'))) {
    try { await driveResp.body?.cancel(); } catch {}
    driveResp = await fetchImpl(driveUrl, { method: 'GET', headers: { Range: 'bytes=0-0' } });
    const cr = driveResp.headers.get('content-range') || '';
    const m = cr.match(/\/(\d+)$/);
    if (m) headFallbackTotal = m[1];
    else if (driveResp.headers.get('content-length')) headFallbackTotal = driveResp.headers.get('content-length');
    try { await driveResp.body?.cancel(); } catch {}
  }

  if (!driveResp.ok && driveResp.status !== 206) {
    const errBody = isHead ? null : driveResp.body;
    return new Response(errBody || `Drive upstream error ${driveResp.status}`, { status: driveResp.status === 404 ? 404 : 502 });
  }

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
    throw new HttpError(409, 'Instagram is not connected (IG_ACCESS_TOKEN missing). Connect Instagram in Dev Mode.');
  }
  const meta = (rawEnv.NTS_KV && (await rawEnv.NTS_KV.get('ig/meta', 'json'))) || {};
  const isFb = tok.startsWith('EAA') || meta.mode === 'fb';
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
  if (!env.IG_ACCESS_TOKEN) return { refreshed: false, reason: 'no_token' };
  const meta = (rawEnv.NTS_KV && (await rawEnv.NTS_KV.get('ig/meta', 'json'))) || {};
  if (env.IG_ACCESS_TOKEN.startsWith('EAA') || meta.mode === 'fb') {
    return { refreshed: false, reason: 'facebook_system_token' };
  }
  const lastMs = meta.refreshedAt ? Date.parse(meta.refreshedAt) : 0;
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
    throw new HttpError(502, `Instagram token refresh failed: ${msg}`);
  }
  await store.saveSetting(rawEnv, { name: 'IG_ACCESS_TOKEN', value: data.access_token });
  const expMs = Date.now() + (Number(data.expires_in) || 5_184_000) * 1000;
  const nextMeta = { ...meta, exp: expMs, refreshedAt: nowIso() };
  if (rawEnv.NTS_KV) await rawEnv.NTS_KV.put('ig/meta', JSON.stringify(nextMeta));
  await ops.log(rawEnv, 'system', `IG Reels Autopilot refreshed Instagram token (expires ${new Date(expMs).toISOString().slice(0, 10)})`);
  return { refreshed: true, expiresAt: new Date(expMs).toISOString() };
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

  const created = await igFetch(host, tok, `/${igUserId}/media`, { method: 'POST', bodyParams }, fetchImpl);
  item.containerId = created.id;
  item.status = 'container_created';
  item.lastError = null;
  item.updatedAt = nowIso();

  list[idx] = item;
  await saveQueue(rawEnv, list);
  await ops.log(rawEnv, 'instagram', `IG Reel staged (#${item.order}): "${item.title}" (container ${item.containerId})`);
  return item;
}

export async function publish(rawEnv, itemOrId, origin, fetchImpl = fetch) {
  const list = await getQueue(rawEnv);
  const id = typeof itemOrId === 'string' ? itemOrId : itemOrId?.id;
  const idx = list.findIndex((x) => x.id === id);
  if (idx < 0) throw new HttpError(404, `IG Reel ${id} not found.`);
  let item = { ...list[idx] };

  if (!item.containerId) {
    throw new HttpError(400, `IG Reel ${item.id} has no containerId; stage first.`);
  }

  const { tok, host, igUserId } = await resolveIgContext(rawEnv);
  const st = await igFetch(host, tok, `/${item.containerId}`, { params: { fields: 'status_code,status' } }, fetchImpl);
  const code = String(st.status_code || '').toUpperCase();

  if (code === 'FINISHED') {
    const pub = await igFetch(
      host,
      tok,
      `/${igUserId}/media_publish`,
      { method: 'POST', bodyParams: { creation_id: item.containerId } },
      fetchImpl
    );
    item.mediaId = pub.id;
    let permalink = null;
    try {
      const p = await igFetch(host, tok, `/${item.mediaId}`, { params: { fields: 'permalink' } }, fetchImpl);
      permalink = p.permalink || null;
    } catch {
      /* permalink lookup is best-effort */
    }
    item.permalink = permalink;
    item.status = 'published';
    item.lastError = null;
    item.updatedAt = nowIso();
    list[idx] = item;
    await saveQueue(rawEnv, list);
    await ops.log(rawEnv, 'publish', `IG Reel published: "${item.title}"`, { url: permalink || undefined });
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

export async function publishNow(rawEnv, id, origin, fetchImpl = fetch) {
  const list = await getQueue(rawEnv);
  const found = list.find((x) => x.id === id);
  if (!found) throw new HttpError(404, `IG Reel ${id} not found.`);
  if (found.status === 'published') return { action: 'already_published', item: found };

  let current = found;
  if (!current.containerId || current.status === 'queued' || current.status === 'failed') {
    if (current.status === 'failed') {
      current = await updateItem(rawEnv, current.id, { status: 'queued' });
    }
    current = await stage(rawEnv, current.id, origin, fetchImpl);
  }
  return publish(rawEnv, current.id, origin, fetchImpl);
}

// ---------------- Hourly Scheduled Autopilot ----------------

export async function scheduled(rawEnv, fetchImpl = fetch) {
  if (!rawEnv.NTS_KV) return { skipped: true, reason: 'no_kv' };
  const opsState = await ops.getOps(rawEnv);
  if (opsState.paused) {
    return { skipped: true, reason: 'ops_paused' };
  }

  const env = await store.withSettings(rawEnv);
  const origin = publicBase(env) || DEFAULT_PUBLIC_ORIGIN;

  try {
    await refreshTokenIfDue(rawEnv, fetchImpl);
  } catch (err) {
    await ops.log(rawEnv, 'error', `IG token refresh warning: ${err.message}`);
  }

  const now = Date.now();
  const queue = await getQueue(rawEnv);
  const staged = [];
  const published = [];
  const errors = [];

  // 1. Stage queued items whose publishAtUTC is within the next 65 minutes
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

  // 2. Publish container_created items whose publishAtUTC <= now (max 2 per run)
  const freshQueue = await getQueue(rawEnv);
  let publishCount = 0;
  for (const item of freshQueue) {
    if (publishCount >= MAX_PUBLISHES_PER_RUN) break;
    if (item.status !== 'container_created') continue;
    const dueMs = Date.parse(item.publishAtUTC || '');
    if (Number.isNaN(dueMs) || dueMs > now) continue;
    try {
      const res = await publish(rawEnv, item.id, origin, fetchImpl);
      published.push({ id: item.id, action: res.action });
      if (res.action === 'published') publishCount += 1;
    } catch (err) {
      errors.push({ id: item.id, phase: 'publish', error: err.message });
      await updateFailure(rawEnv, item.id, err.message, fetchImpl);
    }
  }

  return { ok: true, staged, published, errors };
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
  if (tok) {
    try {
      const host = tokenType === 'facebook_graph' ? FB_GRAPH_HOST : IG_GRAPH_HOST;
      const path = tokenType === 'facebook_graph' ? `/${igUserId}` : '/me';
      const fields = tokenType === 'facebook_graph' ? 'id,username' : 'user_id,username';
      const d = await igFetch(host, tok, path, { params: { fields } }, fetchImpl);
      igLiveOk = true;
      igUsername = d.username || igUsername;
    } catch (err) {
      igError = err.message;
    }
  }

  const queue = await getQueue(rawEnv);
  let proxyTest = { tested: false, ok: false, note: 'Queue is empty or signing/Drive key missing' };
  const sample = queue[0];
  if (sample && env.REELS_SIGNING_KEY && env.GDRIVE_API_KEY) {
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
    expiresAt: meta?.exp ? new Date(meta.exp).toISOString() : null,
    refreshedAt: meta?.refreshedAt || null,
    gdriveKeyConfigured: Boolean(env.GDRIVE_API_KEY),
    signingKeyConfigured: Boolean(env.REELS_SIGNING_KEY),
    autopilotPaused: Boolean(opsState.paused),
    queueCount: queue.length,
    proxyTest,
  };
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
