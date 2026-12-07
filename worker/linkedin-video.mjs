// LinkedIn Native Video & Posts Uploader (API version 202611, X-Restli-Protocol-Version: 2.0.0)
// Streams MP4 chunks from Google Drive via Range headers directly into LinkedIn uploadUrls (zero full-file buffering).
// Checkpoints chunk progress across */5 * * * * cron invocations (max 10 parts per run).

import { HttpError, nowIso } from './util.mjs';
import * as store from './store.mjs';
import * as ops from './ops.mjs';
import { commentary } from './linkedin.mjs';

export const LINKEDIN_VERSION = '202611';
const RESTLI_HEADER = '2.0.0';
const MAX_PARTS_PER_TICK = 10;

export async function requireLinkedInAuth(rawEnv) {
  if (rawEnv.NTS_KV && (await rawEnv.NTS_KV.get('pause:linkedin')) === 'true') {
    throw new HttpError(409, 'LinkedIn publishing is paused (pause:linkedin=true).');
  }
  const env = await store.withSettings(rawEnv);
  const meta = rawEnv.NTS_KV ? await rawEnv.NTS_KV.get('li/oauth/meta', 'json') : null;
  if (!env.LI_ACCESS_TOKEN || !meta?.sub) {
    throw new HttpError(409, 'LinkedIn is not connected. Connect LinkedIn in /dev.');
  }
  if (meta.exp && meta.exp <= Date.now()) {
    throw new HttpError(409, 'LinkedIn sign-in expired (60 days). Reconnect LinkedIn in /dev.');
  }
  return { env, token: env.LI_ACCESS_TOKEN, sub: meta.sub, meta };
}

function liHeaders(token, extra = {}) {
  return {
    authorization: `Bearer ${token}`,
    'linkedin-version': LINKEDIN_VERSION,
    'x-restli-protocol-version': RESTLI_HEADER,
    ...extra,
  };
}

export async function getDriveFileSize(env, driveFileId, fetchImpl = fetch) {
  if (!env.GDRIVE_API_KEY) throw new HttpError(503, 'GDRIVE_API_KEY is not configured.');
  const u = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?fields=size,name,mimeType&key=${encodeURIComponent(env.GDRIVE_API_KEY)}`;
  const res = await fetchImpl(u);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.size) {
    throw new HttpError(502, `Drive metadata failed for ${driveFileId}: ${data.error?.message || `HTTP ${res.status}`}`);
  }
  return { fileSizeBytes: Number(data.size), name: data.name || '', mimeType: data.mimeType || 'video/mp4' };
}

export async function initializeVideoUpload(token, sub, fileSizeBytes, fetchImpl = fetch) {
  const res = await fetchImpl('https://api.linkedin.com/rest/videos?action=initializeUpload', {
    method: 'POST',
    headers: liHeaders(token, { 'content-type': 'application/json' }),
    body: JSON.stringify({
      initializeUploadRequest: {
        owner: `urn:li:person:${sub}`,
        fileSizeBytes: Number(fileSizeBytes),
        uploadCaptions: false,
        uploadThumbnail: false,
      },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.value?.video) {
    throw new HttpError(res.status === 401 ? 409 : 502, `LinkedIn initializeUpload failed: ${data.message || `HTTP ${res.status}`}`);
  }
  return {
    video: data.value.video,
    uploadToken: data.value.uploadToken || '',
    uploadInstructions: data.value.uploadInstructions || [],
    expiresAt: Number(data.value.uploadUrlsExpireAt) || (Date.now() + 3600_000),
    nextPart: 0,
    etags: [],
    finalized: false,
    mediaStatus: 'UPLOADING',
  };
}

/**
 * Advances a LinkedIn chunked video upload job by up to MAX_PARTS_PER_TICK parts,
 * finalizes, polls AVAILABLE, and publishes the /rest/posts item when ready.
 * Never buffers the full video; streams each Drive Range slice directly into PUT uploadUrl.
 */
export async function advanceVideoJob(rawEnv, job, fetchImpl = fetch) {
  const { env, token, sub } = await requireLinkedInAuth(rawEnv);
  if (!job.driveFileId) throw new HttpError(400, `LinkedIn video job ${job.id} has no driveFileId.`);

  let state = job.uploadState ? { ...job.uploadState, etags: [...(job.uploadState.etags || [])] } : null;

  // Initialize or restart if presigned uploadUrls expired before finalization
  if (!state || (!state.finalized && state.expiresAt && Date.now() >= state.expiresAt)) {
    const { fileSizeBytes } = await getDriveFileSize(env, job.driveFileId, fetchImpl);
    state = await initializeVideoUpload(token, sub, fileSizeBytes, fetchImpl);
    return { status: 'uploading', uploadState: state, phase: 'initialized' };
  }

  // Stream up to MAX_PARTS_PER_TICK chunks directly from Drive into LinkedIn uploadUrl
  if (!state.finalized && state.nextPart < state.uploadInstructions.length) {
    const driveMediaUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(job.driveFileId)}?alt=media&key=${encodeURIComponent(env.GDRIVE_API_KEY)}`;
    let processed = 0;
    while (state.nextPart < state.uploadInstructions.length && processed < MAX_PARTS_PER_TICK) {
      const part = state.uploadInstructions[state.nextPart];
      const len = Number(part.lastByte) - Number(part.firstByte) + 1;
      const driveResp = await fetchImpl(driveMediaUrl, {
        headers: { Range: `bytes=${part.firstByte}-${part.lastByte}` },
      });
      if (!driveResp.ok && driveResp.status !== 206) {
        throw new HttpError(502, `Drive range fetch failed (part ${state.nextPart}): HTTP ${driveResp.status}`);
      }
      const putResp = await fetchImpl(part.uploadUrl, {
        method: 'PUT',
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': String(len),
        },
        body: driveResp.body,
        duplex: 'half',
      });
      if (!putResp.ok) {
        throw new HttpError(502, `LinkedIn chunk PUT failed (part ${state.nextPart}): HTTP ${putResp.status}`);
      }
      const etag = putResp.headers.get('etag') || putResp.headers.get('ETag') || `"part-${state.nextPart}"`;
      state.etags.push(etag);
      state.nextPart += 1;
      processed += 1;
    }
    if (state.nextPart < state.uploadInstructions.length) {
      return { status: 'uploading', uploadState: state, phase: `uploaded_${state.nextPart}_of_${state.uploadInstructions.length}` };
    }
  }

  // Finalize upload once all parts are uploaded
  if (!state.finalized) {
    const finRes = await fetchImpl('https://api.linkedin.com/rest/videos?action=finalizeUpload', {
      method: 'POST',
      headers: liHeaders(token, { 'content-type': 'application/json' }),
      body: JSON.stringify({
        finalizeUploadRequest: {
          video: state.video,
          uploadToken: state.uploadToken,
          uploadedPartIds: state.etags,
        },
      }),
    });
    if (!finRes.ok) {
      const err = await finRes.json().catch(() => ({}));
      throw new HttpError(502, `LinkedIn finalizeUpload failed: ${err.message || `HTTP ${finRes.status}`}`);
    }
    state.finalized = true;
    state.mediaStatus = 'PROCESSING';
    return { status: 'finalized', uploadState: state, phase: 'finalized' };
  }

  // Poll video asset readiness
  const assetRes = await fetchImpl(`https://api.linkedin.com/rest/videos/${encodeURIComponent(state.video)}`, {
    method: 'GET',
    headers: liHeaders(token),
  });
  const asset = await assetRes.json().catch(() => ({}));
  if (!assetRes.ok) {
    throw new HttpError(502, `LinkedIn video status check failed: ${asset.message || `HTTP ${assetRes.status}`}`);
  }
  state.mediaStatus = asset.status || 'PROCESSING';
  if (state.mediaStatus === 'PROCESSING_FAILED') {
    throw new HttpError(502, 'LinkedIn video processing failed.');
  }
  if (state.mediaStatus !== 'AVAILABLE') {
    return { status: 'finalized', uploadState: state, phase: `polling_${state.mediaStatus}` };
  }

  // Create LinkedIn Post referencing the AVAILABLE video URN
  const postRes = await fetchImpl('https://api.linkedin.com/rest/posts', {
    method: 'POST',
    headers: liHeaders(token, { 'content-type': 'application/json' }),
    body: JSON.stringify({
      author: `urn:li:person:${sub}`,
      commentary: commentary(String(job.text || job.title).slice(0, 3000)),
      visibility: 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      content: {
        media: {
          id: state.video,
          title: String(job.title || 'NTS Short').slice(0, 200),
        },
      },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    }),
  });
  if (!postRes.ok) {
    const b = await postRes.json().catch(() => ({}));
    throw new HttpError(postRes.status === 401 ? 409 : 502, `LinkedIn video post failed: ${b.message || `HTTP ${postRes.status}`}`);
  }
  const urn = postRes.headers.get('x-restli-id') || postRes.headers.get('x-linkedin-id') || '';
  const permalink = urn ? `https://www.linkedin.com/feed/update/${urn}/` : 'https://www.linkedin.com/in/me/recent-activity/all/';
  await ops.log(rawEnv, 'publish', `MCP YT/Link Short published LinkedIn video: ${job.title}`, { url: permalink });
  return { status: 'published', uploadState: state, postUrn: urn, permalink };
}

export async function publishTextPost(rawEnv, job, fetchImpl = fetch) {
  const { token, sub } = await requireLinkedInAuth(rawEnv);
  const res = await fetchImpl('https://api.linkedin.com/rest/posts', {
    method: 'POST',
    headers: liHeaders(token, { 'content-type': 'application/json' }),
    body: JSON.stringify({
      author: `urn:li:person:${sub}`,
      commentary: commentary(String(job.text || '').slice(0, 3000)),
      visibility: 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    }),
  });
  if (!res.ok) {
    const b = await res.json().catch(() => ({}));
    throw new HttpError(res.status === 401 ? 409 : 502, `LinkedIn text post failed: ${b.message || `HTTP ${res.status}`}`);
  }
  const urn = res.headers.get('x-restli-id') || res.headers.get('x-linkedin-id') || '';
  const permalink = urn ? `https://www.linkedin.com/feed/update/${urn}/` : 'https://www.linkedin.com/in/me/recent-activity/all/';
  await ops.log(rawEnv, 'publish', `MCP YT/Link Short published LinkedIn post (${job.kind}): ${job.title}`, { url: permalink });
  return { status: 'published', postUrn: urn, permalink };
}

/** Dry-run check: verifies Drive file metadata/size and LinkedIn upload initialization readiness without creating a feed post. */
export async function dryRunVideoUpload(rawEnv, driveFileId, fetchImpl = fetch) {
  const env = await store.withSettings(rawEnv);
  const meta = await getDriveFileSize(env, driveFileId, fetchImpl);
  let liInit = { tested: false, ok: false, reason: 'LinkedIn not connected' };
  try {
    const auth = await requireLinkedInAuth(rawEnv);
    const state = await initializeVideoUpload(auth.token, auth.sub, meta.fileSizeBytes, fetchImpl);
    liInit = { tested: true, ok: true, videoUrn: state.video, partsCount: state.uploadInstructions.length };
  } catch (e) {
    liInit = { tested: false, ok: false, reason: e.message };
  }
  return { driveFileId, ...meta, linkedinInitialize: liInit };
}
