// SAMANVAYA (समन्वय) — Single Orchestrator MCP for NIKHILs TECH STUDIO
// Coordinates IG Reels Autopilot, MCP YT/Link Short (HAMSA + MAYA + LinkedIn), and VARTA (Daily News -> X).
// Pure KV state machine (job:<ist-date>:<pipeline>:<id>), one step per job per tick, idempotent per publish,
// kill switches (pause:<channel>), append-only log:<date>, and 21:35 IST Telegram digest.

import { z } from 'zod';
import { HttpError, nowIso, newId, publicBase } from './util.mjs';
import * as store from './store.mjs';
import * as ops from './ops.mjs';
import * as ig from './instagram.mjs';
import * as igReels from './ig-reels.mjs';
import * as li from './linkedin.mjs';
import * as liVideo from './linkedin-video.mjs';
import * as ytlink from './ytlink-short.mjs';
import * as hamsa from './hamsa.mjs';
import * as varta from './varta.mjs';
import * as twitter from './twitter.mjs';
import { sendNotice } from './telegram.mjs';
import { engineStatus } from './providers.mjs';

export const CHANNELS = ['instagram', 'linkedin', 'x', 'youtube'];
export const STATES = ['DETECTED', 'FETCHED', 'UNDERSTOOD', 'CAPTIONED', 'SCHEDULED', 'PUBLISHED', 'VERIFIED', 'FAILED', 'CANCELLED'];
const INDEX_KEY = 'samanvaya/index';
const IST_OFFSET_MS = 5.5 * 3600_000;
const DEFAULT_ORIGIN = 'https://nts-website.aistudio09.workers.dev';

const kv = (env) => {
  if (!env.NTS_KV) throw new HttpError(503, 'Storage is not connected (NTS_KV binding missing).');
  return env.NTS_KV;
};

export function toISTParts(utcMs = Date.now()) {
  return ytlink.toIST(utcMs);
}

export function formatIST(utcIso) {
  return ytlink.formatIST(utcIso);
}

export async function getPauseFlags(rawEnv) {
  const out = { instagram: false, linkedin: false, x: false, youtube: false };
  if (!rawEnv.NTS_KV) return out;
  for (const ch of CHANNELS) {
    out[ch] = (await rawEnv.NTS_KV.get(`pause:${ch}`)) === 'true';
  }
  return out;
}

export async function setChannelPaused(rawEnv, channel, paused) {
  const s = kv(rawEnv);
  const targets = channel === 'all' ? CHANNELS : [channel];
  for (const ch of targets) {
    if (!CHANNELS.includes(ch)) throw new HttpError(400, `Unknown channel "${channel}".`);
    await s.put(`pause:${ch}`, paused ? 'true' : 'false');
  }
  await appendLog(rawEnv, 'system', `${paused ? 'Paused' : 'Resumed'} channel(s): ${targets.join(', ')}`, { pipeline: channel });
  return getPauseFlags(rawEnv);
}

export async function appendLog(rawEnv, level, message, extra = {}) {
  const ist = toISTParts();
  const key = `log:${ist.dateStr}`;
  if (!rawEnv.NTS_KV) return null;
  const list = (await rawEnv.NTS_KV.get(key, 'json')) || [];
  const entry = {
    id: newId('log'),
    at: nowIso(),
    istTime: formatIST(nowIso()),
    level,
    message: String(message || '').slice(0, 300),
    pipeline: extra.pipeline || null,
    jobId: extra.jobId || null,
    permalink: extra.permalink || null,
  };
  list.unshift(entry);
  await rawEnv.NTS_KV.put(key, JSON.stringify(list.slice(0, 250)), { expirationTtl: 86400 * 30 });
  return entry;
}

export async function getLogs(rawEnv, dateStr = toISTParts().dateStr) {
  return (rawEnv.NTS_KV && (await rawEnv.NTS_KV.get(`log:${dateStr}`, 'json'))) || [];
}

function mapDeskForState(pipeline, state) {
  if (pipeline === 'x') {
    if (state === 'DETECTED' || state === 'FETCHED') return 'harvest';
    if (state === 'UNDERSTOOD') return 'rank';
    if (state === 'CAPTIONED' || state === 'SCHEDULED') return 'write';
    if (state === 'PUBLISHED' || state === 'VERIFIED') return 'post';
    return 'harvest';
  }
  if (state === 'DETECTED') return 'detect';
  if (state === 'FETCHED') return 'drive';
  if (state === 'UNDERSTOOD') return 'understand';
  if (state === 'CAPTIONED') return 'caption';
  if (state === 'SCHEDULED') return 'schedule';
  if (state === 'PUBLISHED' || state === 'VERIFIED') return 'publish';
  return 'detect';
}

export function jobKeyFor(istDate, pipeline, id) {
  return `job:${istDate}:${pipeline}:${id}`;
}

export async function getJobIndex(rawEnv) {
  return (rawEnv.NTS_KV && (await rawEnv.NTS_KV.get(INDEX_KEY, 'json'))) || [];
}

export async function putJob(rawEnv, job) {
  const s = kv(rawEnv);
  const istDate = job.istDate || toISTParts().dateStr;
  const key = job.key || jobKeyFor(istDate, job.pipeline, job.id);
  const now = nowIso();
  const normalized = {
    ...job,
    key,
    istDate,
    desk: job.state === 'FAILED' ? (job.desk || mapDeskForState(job.pipeline, job.failedFromState || 'DETECTED')) : mapDeskForState(job.pipeline, job.state),
    updatedAt: now,
    enteredStepAt: job.enteredStepAt || now,
    createdAt: job.createdAt || now,
  };
  await s.put(key, JSON.stringify(normalized), { expirationTtl: 86400 * 45 });

  const idx = await getJobIndex(rawEnv);
  const summary = {
    key,
    id: normalized.id,
    pipeline: normalized.pipeline,
    channel: normalized.channel,
    istDate,
    title: normalized.title,
    state: normalized.state,
    desk: normalized.desk,
    videoId: normalized.videoId || null,
    driveFileId: normalized.driveFileId || null,
    publishAtUTC: normalized.publishAtUTC || null,
    publishAtIST: normalized.publishAtUTC ? formatIST(normalized.publishAtUTC) : null,
    permalink: normalized.proof?.permalink || normalized.permalink || null,
    blogFormat: normalized.blogFormat || null,
    partsStatus: normalized.partsStatus || null,
    retryCount: Number(normalized.retryCount || 0),
    lastError: normalized.lastError || null,
    enteredStepAt: normalized.enteredStepAt,
    updatedAt: normalized.updatedAt,
  };
  const i = idx.findIndex((x) => x.key === key || x.id === normalized.id);
  if (i >= 0) idx[i] = summary;
  else idx.unshift(summary);
  await s.put(INDEX_KEY, JSON.stringify(idx.slice(0, 120)));
  return normalized;
}

export async function getJob(rawEnv, jobIdOrKey) {
  if (!rawEnv.NTS_KV) return null;
  if (String(jobIdOrKey).startsWith('job:')) {
    return rawEnv.NTS_KV.get(jobIdOrKey, 'json');
  }
  const idx = await getJobIndex(rawEnv);
  const hit = idx.find((x) => x.id === jobIdOrKey);
  if (hit) return rawEnv.NTS_KV.get(hit.key, 'json');
  return null;
}

// ---------------- Task 1: Stop Old LinkedIn Posts (audit preserved) ----------------

export async function cancelOldLinkedIn(rawEnv) {
  const s = kv(rawEnv);
  const now = nowIso();
  await s.put('pause:linkedin', 'true');

  let workCancelled = 0;
  const work = await s.get('work', 'json');
  if (work && Array.isArray(work.items)) {
    for (const it of work.items) {
      if (it.channel === 'LinkedIn' && !it.postedUrl && ['waiting', 'ready', 'approved', 'scheduled', 'queued'].includes(it.status)) {
        it.previousStatus = it.status;
        it.status = 'cancelled';
        it.cancelledAt = now;
        it.cancelReason = 'Task 1 migration to SAMANVAYA';
        workCancelled++;
      }
    }
    if (workCancelled > 0) {
      work.updated = now;
      await s.put('work', JSON.stringify(work));
    }
  }

  let ytlinkCancelled = 0;
  const jobs = await s.get(ytlink.KV_JOBS, 'json');
  if (Array.isArray(jobs)) {
    for (const j of jobs) {
      if (String(j.kind || '').startsWith('li_') && j.status !== 'published' && j.status !== 'cancelled') {
        j.previousStatus = j.status;
        j.status = 'cancelled';
        j.cancelledAt = now;
        j.cancelReason = 'Task 1 migration to SAMANVAYA';
        j.updatedAt = now;
        ytlinkCancelled++;
      }
    }
    if (ytlinkCancelled > 0) await s.put(ytlink.KV_JOBS, JSON.stringify(jobs));
  }

  let quizCancelled = 0;
  const quizState = await s.get('quiz/state', 'json');
  if (quizState && Array.isArray(quizState.posts)) {
    for (const p of quizState.posts) {
      if (p.publishing_status !== 'published' && p.publishing_status !== 'cancelled') {
        p.previousStatus = p.publishing_status;
        p.publishing_status = 'cancelled';
        p.cancelledAt = now;
        quizCancelled++;
      }
    }
    if (quizCancelled > 0) await s.put('quiz/state', JSON.stringify(quizState));
  }

  let samanvayaCancelled = 0;
  const idx = await getJobIndex(rawEnv);
  for (const row of idx) {
    if (row.pipeline === 'linkedin' && !['PUBLISHED', 'VERIFIED', 'CANCELLED'].includes(row.state)) {
      const full = await s.get(row.key, 'json');
      if (full) {
        full.previousState = full.state;
        full.state = 'CANCELLED';
        full.cancelledAt = now;
        await putJob(rawEnv, full);
        samanvayaCancelled++;
      }
    }
  }

  const total = workCancelled + ytlinkCancelled + quizCancelled + samanvayaCancelled;
  await appendLog(rawEnv, 'system', `Task 1: pause:linkedin=true & cancelled ${total} legacy LinkedIn items (audit history preserved).`, { pipeline: 'linkedin' });
  await ops.log(rawEnv, 'system', `SAMANVAYA Task 1: pause:linkedin=true · cancelled ${total} old LinkedIn items`);

  return {
    ok: true,
    pauseLinkedin: true,
    cancelledCount: total,
    breakdown: { workCancelled, ytlinkCancelled, quizCancelled, samanvayaCancelled },
  };
}

// ---------------- One-Step-Per-Tick State Machine ----------------

async function recordJobError(rawEnv, job, err) {
  const retryCount = Number(job.retryCount || 0) + 1;
  const next = {
    ...job,
    failedFromState: job.failedFromState || job.state,
    state: retryCount >= 3 ? 'FAILED' : job.state,
    retryCount,
    lastError: String(err?.message || err || 'Unknown error').slice(0, 400),
    enteredStepAt: nowIso(),
  };
  await putJob(rawEnv, next);
  await appendLog(rawEnv, 'error', `Job ${job.id} error (attempt ${retryCount}): ${next.lastError}`, { pipeline: job.pipeline, jobId: job.id });
  return next;
}

export async function advanceJobOneStep(rawEnv, jobOrKey, origin = DEFAULT_ORIGIN, fetchImpl = fetch) {
  const job = typeof jobOrKey === 'string' ? await getJob(rawEnv, jobOrKey) : jobOrKey;
  if (!job) throw new HttpError(404, `Job ${jobOrKey} not found.`);
  if (['VERIFIED', 'CANCELLED'].includes(job.state)) return { skipped: true, reason: job.state, job };
  if (job.state === 'FAILED' && Number(job.retryCount || 0) >= 3) return { skipped: true, reason: 'max_retries', job };

  const pauses = await getPauseFlags(rawEnv);
  const now = nowIso();

  try {
    // 1. DETECTED -> FETCHED (Drive file lookup / validation)
    if (job.state === 'DETECTED') {
      const env = await store.withSettings(rawEnv);
      const driveFiles = await ytlink.listDriveInbox(env, fetchImpl);
      const match = job.driveFileId
        ? { file: { id: job.driveFileId, name: job.driveFileName || `${job.id}.mp4` }, via: 'direct' }
        : ytlink.matchShortToDriveFile({ videoId: job.videoId, title: job.title, description: job.description || '', publishedAt: job.publishedAt }, driveFiles);
      if (!match) {
        return { waiting: true, reason: 'awaiting_drive_file', job };
      }
      const next = await putJob(rawEnv, {
        ...job,
        driveFileId: match.file.id,
        driveFileName: match.file.name,
        state: 'FETCHED',
        enteredStepAt: now,
        lastError: null,
        history: [...(job.history || []), { state: 'FETCHED', at: now, note: `Drive match (${match.via})` }],
      });
      await appendLog(rawEnv, 'step', `${job.id} FETCHED from Drive (${match.file.id})`, { pipeline: job.pipeline, jobId: job.id });
      return { advanced: true, job: next };
    }

    // 2. FETCHED -> UNDERSTOOD (HAMSA brief or VARTA rank)
    if (job.state === 'FETCHED') {
      if (job.pipeline === 'x') {
        const day = await varta.harvestNews(rawEnv, { batch: 'all', dateStr: job.istDate }, fetchImpl);
        const top = day.items?.[0];
        const next = await putJob(rawEnv, {
          ...job,
          state: 'UNDERSTOOD',
          title: top ? `VARTA Top-10: ${top.title.slice(0, 72)}` : job.title,
          enteredStepAt: now,
          lastError: null,
          history: [...(job.history || []), { state: 'UNDERSTOOD', at: now, note: `Ranked ${day.items?.length || 0} stories` }],
        });
        return { advanced: true, job: next };
      }
      const brief = await hamsa.analyzeShort(rawEnv, { videoId: job.videoId, title: job.title, description: job.description || '', driveFileId: job.driveFileId }, { fetchImpl });
      const next = await putJob(rawEnv, {
        ...job,
        briefKey: `${hamsa.BRIEF_PREFIX}${job.videoId}`,
        category: brief.category,
        state: 'UNDERSTOOD',
        enteredStepAt: now,
        lastError: null,
        history: [...(job.history || []), { state: 'UNDERSTOOD', at: now, note: `HAMSA (${brief.source})` }],
      });
      return { advanced: true, job: next };
    }

    // 3. UNDERSTOOD -> CAPTIONED (MAYA caption / tweet)
    if (job.state === 'UNDERSTOOD') {
      if (job.pipeline === 'x') {
        const res = await varta.writeAndPostDailyNews(rawEnv, { dateStr: job.istDate, dryRun: true }, fetchImpl);
        if (res.skipped) return { waiting: true, reason: res.reason, job };
        const next = await putJob(rawEnv, {
          ...job,
          text: res.blog?.text || '',
          blogFormat: res.blog?.format || 'thread_6',
          partsStatus: (res.blog?.parts || []).map((_, idx, arr) => ({ index: idx + 1, label: `${idx + 1}/${arr.length}`, status: 'preview' })),
          state: 'CAPTIONED',
          enteredStepAt: now,
          lastError: null,
          history: [...(job.history || []), { state: 'CAPTIONED', at: now, note: `VARTA X blog (${res.blog?.format}, ${res.blog?.parts?.length || 1} parts)` }],
        });
        return { advanced: true, job: next };
      }
      const brief = (await hamsa.getBrief(rawEnv, job.videoId)) || (await hamsa.analyzeShort(rawEnv, { videoId: job.videoId, title: job.title }, { fetchImpl }));
      if (job.pipeline === 'ig') {
        const caption = hamsa.draftIgCaptionFromBrief(brief);
        igReels.validateCaption(caption, { strict: true });
        const next = await putJob(rawEnv, { ...job, caption, state: 'CAPTIONED', enteredStepAt: now, lastError: null, history: [...(job.history || []), { state: 'CAPTIONED', at: now, note: 'MAYA IG caption' }] });
        return { advanced: true, job: next };
      }
      const angle = job.kind === 'li_story' ? 'story' : job.kind === 'li_interview' ? 'interview' : 'caption';
      const draft = await hamsa.draftLinkedInAngle(rawEnv, brief, angle, fetchImpl);
      const next = await putJob(rawEnv, { ...job, text: draft.text, state: 'CAPTIONED', enteredStepAt: now, lastError: null, history: [...(job.history || []), { state: 'CAPTIONED', at: now, note: `MAYA LinkedIn (${angle})` }] });
      return { advanced: true, job: next };
    }

    // 4. CAPTIONED -> SCHEDULED
    if (job.state === 'CAPTIONED') {
      let publishAtUTC = job.publishAtUTC;
      if (!publishAtUTC) {
        if (job.pipeline === 'ig') {
          const queue = await igReels.getQueue(rawEnv);
          publishAtUTC = ytlink.nextFreeInstagramSlot(job.category || 'claude_ai', queue);
        } else if (job.pipeline === 'linkedin') {
          const jobs = await ytlink.getJobs(rawEnv);
          publishAtUTC = job.kind === 'li_video' ? ytlink.nextFreeLinkedInVideoSlot(jobs) : ytlink.nextFreeLinkedInTextSlot(job.kind || 'li_story', jobs);
        } else if (job.pipeline === 'x') {
          publishAtUTC = ytlink.fromIST(toISTParts().year, toISTParts().month, toISTParts().day, 9, 35);
        }
      }
      const next = await putJob(rawEnv, {
        ...job,
        publishAtUTC,
        state: 'SCHEDULED',
        enteredStepAt: now,
        lastError: null,
        history: [...(job.history || []), { state: 'SCHEDULED', at: now, note: formatIST(publishAtUTC) }],
      });
      return { advanced: true, job: next };
    }

    // 5. SCHEDULED -> PUBLISHED (checked against publishAtUTC & pause:<channel> & idempotency)
    if (job.state === 'SCHEDULED') {
      const channel = job.pipeline === 'ig' ? 'instagram' : job.pipeline;
      if (pauses[channel]) {
        return { skipped: true, reason: `pause:${channel}`, job };
      }
      if (job.publishAtUTC && Date.parse(job.publishAtUTC) > Date.now()) {
        return { waiting: true, reason: 'not_due_yet', publishAtUTC: job.publishAtUTC, job };
      }

      const idemKey = `idem:${job.pipeline}:${job.id}`;
      const existingProof = rawEnv.NTS_KV ? await rawEnv.NTS_KV.get(idemKey, 'json') : null;
      if (existingProof?.permalink) {
        const next = await putJob(rawEnv, {
          ...job,
          state: 'PUBLISHED',
          proof: existingProof,
          permalink: existingProof.permalink,
          enteredStepAt: now,
          history: [...(job.history || []), { state: 'PUBLISHED', at: now, note: 'Idempotent replay proof' }],
        });
        return { advanced: true, idempotent: true, job: next };
      }

      let proof = null;
      if (job.pipeline === 'ig') {
        const res = await igReels.publishNow(rawEnv, job.id, origin, fetchImpl);
        if (res.action === 'in_progress' || res.action === 'retried_stage' || res.action === 'awaiting_permalink') {
          return { waiting: true, reason: res.action, job };
        }
        if (res.item?.status === 'published' && res.item?.permalink) {
          proof = { permalink: res.item.permalink, mediaId: res.item.mediaId, containerId: res.item.containerId, publishedAt: now };
        } else {
          throw new HttpError(502, res.item?.lastError || 'IG publish did not return a permalink yet.');
        }
      } else if (job.pipeline === 'x') {
        const res = await varta.writeAndPostDailyNews(rawEnv, { dateStr: job.istDate }, fetchImpl);
        if (res.skipped) return { waiting: true, reason: res.reason, job };
        if (!res.xPost?.permalink) throw new HttpError(502, 'X post missing permalink.');
        proof = { permalink: res.xPost.permalink, tweetId: res.xPost.tweetId, publishedAt: now };
      } else if (job.pipeline === 'linkedin') {
        const jobs = await ytlink.getJobs(rawEnv);
        const liJob = jobs.find((j) => j.id === job.id) || job;
        if (liJob.kind === 'li_video') {
          const res = await liVideo.advanceVideoJob(rawEnv, liJob, fetchImpl);
          if (res.status !== 'published') {
            liJob.uploadState = res.uploadState;
            liJob.status = res.status;
            await ytlink.saveJobs(rawEnv, jobs.some((x) => x.id === liJob.id) ? jobs : [...jobs, liJob]);
            return { waiting: true, reason: res.phase || res.status, job };
          }
          if (!res.permalink) throw new HttpError(502, 'LinkedIn video post missing permalink.');
          proof = { permalink: res.permalink, postUrn: res.postUrn, publishedAt: now };
        } else {
          const res = await liVideo.publishTextPost(rawEnv, liJob, fetchImpl);
          if (!res.permalink) throw new HttpError(502, 'LinkedIn text post missing permalink.');
          proof = { permalink: res.permalink, postUrn: res.postUrn, publishedAt: now };
        }
      }

      if (!proof?.permalink) {
        throw new HttpError(502, 'Platform API did not return a permalink; refusing to mark PUBLISHED.');
      }

      if (rawEnv.NTS_KV) {
        await rawEnv.NTS_KV.put(idemKey, JSON.stringify(proof), { expirationTtl: 86400 * 45 });
      }
      const next = await putJob(rawEnv, {
        ...job,
        state: 'PUBLISHED',
        proof,
        permalink: proof.permalink,
        lastError: null,
        enteredStepAt: now,
        history: [...(job.history || []), { state: 'PUBLISHED', at: now, note: proof.permalink }],
      });
      await appendLog(rawEnv, 'publish', `${job.pipeline.toUpperCase()} published "${job.title}"`, { pipeline: job.pipeline, jobId: job.id, permalink: proof.permalink });
      return { advanced: true, job: next };
    }

    // 6. PUBLISHED -> VERIFIED
    if (job.state === 'PUBLISHED') {
      if (!job.proof?.permalink && !job.permalink) {
        throw new HttpError(409, 'Missing permalink proof; cannot mark VERIFIED.');
      }
      const next = await putJob(rawEnv, {
        ...job,
        state: 'VERIFIED',
        enteredStepAt: now,
        history: [...(job.history || []), { state: 'VERIFIED', at: now, note: 'Permalink verified' }],
      });
      return { advanced: true, job: next };
    }

    return { skipped: true, reason: 'no_transition', job };
  } catch (err) {
    const failedJob = await recordJobError(rawEnv, job, err);
    return { error: err.message, job: failedJob };
  }
}

// ---------------- Pipeline View & Unifying Helpers ----------------

export async function syncLiveStateToJobs(rawEnv) {
  if (!rawEnv.NTS_KV) return [];
  const today = toISTParts().dateStr;
  const igQueue = await igReels.getQueue(rawEnv);
  const liJobs = await ytlink.getJobs(rawEnv);
  const idx = await getJobIndex(rawEnv);
  const seen = new Set(idx.map((x) => x.id));

  for (const r of igQueue) {
    const desiredState = r.status === 'published' && r.permalink ? 'VERIFIED' : r.status === 'failed' ? 'FAILED' : 'SCHEDULED';
    if (seen.has(r.id)) {
      const existing = idx.find((x) => x.id === r.id);
      const needsSync =
        existing &&
        (existing.state !== desiredState ||
          existing.publishAtUTC !== r.publishAtUTC ||
          (existing.permalink || null) !== (r.permalink || null) ||
          (existing.lastError || null) !== (r.lastError || null));
      if (needsSync) {
        const full = (await getJob(rawEnv, existing.key)) || { id: r.id, key: existing.key, istDate: today, pipeline: 'ig', channel: 'instagram', title: r.title };
        await putJob(rawEnv, {
          ...full,
          state: desiredState,
          permalink: r.permalink || null,
          proof: r.permalink ? { permalink: r.permalink, mediaId: r.mediaId, containerId: r.containerId } : null,
          publishAtUTC: r.publishAtUTC,
          lastError: r.lastError || null,
        });
      }
      continue;
    }
    await putJob(rawEnv, {
      id: r.id,
      istDate: today,
      pipeline: 'ig',
      channel: 'instagram',
      title: r.title,
      videoId: r.youtubeId,
      driveFileId: r.driveFileId,
      publishAtUTC: r.publishAtUTC,
      caption: r.caption,
      state: desiredState,
      permalink: r.permalink || null,
      proof: r.permalink ? { permalink: r.permalink, mediaId: r.mediaId, containerId: r.containerId } : null,
      lastError: r.lastError || null,
    });
  }

  for (const j of liJobs) {
    if (seen.has(j.id)) continue;
    const state = j.status === 'published' && j.permalink ? 'VERIFIED' : j.status === 'cancelled' || j.status === 'vetoed' ? 'CANCELLED' : j.status === 'failed' ? 'FAILED' : 'SCHEDULED';
    await putJob(rawEnv, {
      id: j.id,
      istDate: today,
      pipeline: 'linkedin',
      channel: 'linkedin',
      kind: j.kind,
      title: j.title,
      videoId: j.videoId,
      driveFileId: j.driveFileId || null,
      publishAtUTC: j.publishAtUTC,
      text: j.text,
      state,
      permalink: j.permalink || null,
      proof: j.permalink ? { permalink: j.permalink, postUrn: j.postUrn } : null,
      lastError: j.lastError || null,
    });
  }

  const dayNews = await varta.getTodayNews(rawEnv, today);
  const vartaId = `varta_${today}`;
  const activeBlog = dayNews.xPost || dayNews.xBlogPreview;
  const vartaState = dayNews.xPost?.permalink ? 'VERIFIED' : dayNews.xBlogPreview ? 'CAPTIONED' : dayNews.items?.length ? 'UNDERSTOOD' : 'DETECTED';
  const partsStatus = dayNews.xPost?.partsStatus || (dayNews.xBlogPreview?.parts || []).map((_, idx, arr) => ({ index: idx + 1, label: `${idx + 1}/${arr.length}`, status: 'preview' }));
  const existingVarta = idx.find((x) => x.id === vartaId);
  if (!existingVarta || existingVarta.state !== vartaState || existingVarta.blogFormat !== (activeBlog?.format || null)) {
    await putJob(rawEnv, {
      id: vartaId,
      istDate: today,
      pipeline: 'x',
      channel: 'x',
      title: dayNews.items?.[0]?.title ? `X Blog: ${dayNews.items[0].title.slice(0, 68)}` : `VARTA Daily X Blog (${today})`,
      state: vartaState,
      blogFormat: activeBlog?.format || null,
      partsStatus: partsStatus.length ? partsStatus : null,
      publishAtUTC: ytlink.fromIST(toISTParts().year, toISTParts().month, toISTParts().day, 9, 35),
      permalink: dayNews.xPost?.permalink || null,
      proof: dayNews.xPost?.permalink ? { permalink: dayNews.xPost.permalink, tweetId: dayNews.xPost.tweetId } : null,
    });
  }

  return getJobIndex(rawEnv);
}

export async function getStatus(rawEnv, origin = DEFAULT_ORIGIN) {
  const env = await store.withSettings(rawEnv);
  const pauses = await getPauseFlags(rawEnv);
  const jobs = await syncLiveStateToJobs(rawEnv);
  const [igHealth, liStat, xStat, news, logs] = await Promise.all([
    igReels.checkToken(rawEnv, origin).catch((e) => ({ error: e.message })),
    li.status(rawEnv, origin).catch(() => ({ connected: false })),
    twitter.status(rawEnv, origin).catch(() => ({ connected: false })),
    varta.getTodayNews(rawEnv),
    getLogs(rawEnv),
  ]);

  return {
    orchestrator: 'SAMANVAYA',
    crons: ['5 * * * *', '30 10 * * *'],
    istNow: formatIST(nowIso()),
    pauses,
    engines: engineStatus(env),
    channels: {
      instagram: {
        paused: pauses.instagram,
        connected: Boolean(igHealth.igLiveOk),
        tokenType: igHealth.tokenType || 'missing',
        username: igHealth.igUsername || null,
        expiresAt: igHealth.expiresAt || null,
        error: igHealth.igError || igHealth.error || null,
      },
      linkedin: {
        paused: pauses.linkedin,
        connected: Boolean(liStat.connected),
        name: liStat.name || null,
        expiresAt: liStat.expiresAt || null,
      },
      x: {
        paused: pauses.x,
        connected: Boolean(xStat.connected),
        mode: xStat.mode || 'api',
        username: xStat.username || null,
        cost: xStat.cost || null,
      },
      youtube: {
        paused: pauses.youtube,
        apiKeyConfigured: Boolean(env.YOUTUBE_API_KEY),
        driveKeyConfigured: Boolean(env.GDRIVE_API_KEY),
      },
    },
    jobs,
    news,
    logs: logs.slice(0, 30),
  };
}

export async function getCalendar(rawEnv, days = 14) {
  const ytCal = await ytlink.getCalendar(rawEnv, days);
  const news = await varta.getTodayNews(rawEnv);
  const today = toISTParts();
  const xEntries = [];
  for (let i = 0; i < days; i++) {
    const d = toISTParts(Date.now() + i * 86400_000);
    const utc = ytlink.fromIST(d.year, d.month, d.day, 9, 35);
    const isToday = d.dateStr === today.dateStr;
    xEntries.push({
      jobId: `varta_${d.dateStr}`,
      channel: 'X',
      type: 'x_news',
      videoId: null,
      title: isToday && news.xPost ? news.xPost.storyTitle : `VARTA Top-10 India/Tech News (${d.dateStr})`,
      publishAtUTC: utc,
      publishAtIST: formatIST(utc),
      status: isToday && news.xPost?.permalink ? 'published' : 'scheduled',
      permalink: isToday ? news.xPost?.permalink || null : null,
      preview: isToday && news.xPost ? news.xPost.text : 'Auto daily top-10 news commentary (<=240 chars, 0 URLs)',
    });
  }
  const entries = [...ytCal.entries.filter((e) => e.status !== 'cancelled' && e.status !== 'vetoed'), ...xEntries]
    .sort((a, b) => Date.parse(a.publishAtUTC) - Date.parse(b.publishAtUTC));
  return { orchestrator: 'SAMANVAYA', windowDays: days, entries };
}

export async function getProof(rawEnv, jobId) {
  const job = await getJob(rawEnv, jobId);
  if (job) {
    return { ok: true, jobId: job.id, pipeline: job.pipeline, state: job.state, permalink: job.proof?.permalink || job.permalink || null, proof: job.proof || null, publishedAt: job.proof?.publishedAt || job.updatedAt };
  }
  const q = await igReels.getQueue(rawEnv);
  const iq = q.find((x) => x.id === jobId);
  if (iq) {
    return { ok: true, jobId: iq.id, pipeline: 'ig', state: iq.status === 'published' ? 'VERIFIED' : iq.status, permalink: iq.permalink || null, proof: { mediaId: iq.mediaId, containerId: iq.containerId } };
  }
  const lj = (await ytlink.getJobs(rawEnv)).find((x) => x.id === jobId);
  if (lj) {
    return { ok: true, jobId: lj.id, pipeline: 'linkedin', state: lj.status, permalink: lj.permalink || null, proof: { postUrn: lj.postUrn } };
  }
  throw new HttpError(404, `Job "${jobId}" not found.`);
}

export async function cancelJob(rawEnv, jobId) {
  const now = nowIso();
  const s = kv(rawEnv);
  const job = await getJob(rawEnv, jobId);
  if (job) {
    await putJob(rawEnv, { ...job, previousState: job.state, state: 'CANCELLED', cancelledAt: now });
  }
  const liJobs = await ytlink.getJobs(rawEnv);
  const lj = liJobs.find((x) => x.id === jobId);
  if (lj && lj.status !== 'published') {
    lj.previousStatus = lj.status;
    lj.status = 'cancelled';
    lj.cancelledAt = now;
    lj.updatedAt = now;
    await s.put(ytlink.KV_JOBS, JSON.stringify(liJobs));
  }
  const q = await igReels.getQueue(rawEnv);
  const iq = q.find((x) => x.id === jobId);
  if (iq && iq.status !== 'published') {
    iq.previousStatus = iq.status;
    iq.status = 'cancelled';
    iq.updatedAt = now;
    await s.put(igReels.KV_QUEUE_KEY, JSON.stringify(q));
  }
  await appendLog(rawEnv, 'system', `Cancelled job ${jobId} (audit record retained).`, { jobId });
  return { ok: true, jobId, state: 'CANCELLED' };
}

// ---------------- Crons ("30 10 * * *" and "5 * * * *") ----------------

/** 16:00 IST ("30 10 * * *"): detect new Shorts on UUSH…, match Drive, seed DETECTED/FETCHED jobs. */
export async function runYoutubeDetectionCron(rawEnv, fetchImpl = fetch) {
  if (!rawEnv.NTS_KV) return { skipped: true, reason: 'no_kv' };
  const pauses = await getPauseFlags(rawEnv);
  if (pauses.youtube) return { skipped: true, reason: 'youtube_paused' };

  const scan = await ytlink.scanNow(rawEnv, fetchImpl);
  const today = toISTParts().dateStr;
  for (const vid of scan.newlyDetected || []) {
    const seen = await ytlink.getSeen(rawEnv);
    const rec = seen[vid];
    if (!rec) continue;
    await putJob(rawEnv, {
      id: `yt_${vid}`,
      istDate: today,
      pipeline: 'yt',
      channel: 'youtube',
      title: rec.title,
      videoId: vid,
      description: rec.description || '',
      publishedAt: rec.publishedAt,
      driveFileId: rec.driveFileId || null,
      state: rec.driveFileId ? 'FETCHED' : 'DETECTED',
    });
  }
  await appendLog(rawEnv, 'cron', `16:00 IST YouTube scan: ${scan.totalKnown} known, ${scan.newlyDetected?.length || 0} new.`, { pipeline: 'yt' });
  return scan;
}

/** 21:35 IST Daily Digest via Telegram (FYI + permalinks only, never an approval gate). */
export async function sendDailyDigest(rawEnv, nowMs = Date.now(), fetchImpl = fetch) {
  const ist = toISTParts(nowMs);
  if (!rawEnv.NTS_KV) return { skipped: true };
  const dedupeKey = `samanvaya/digest:${ist.dateStr}`;
  if (await rawEnv.NTS_KV.get(dedupeKey)) return { skipped: true, reason: 'already_sent' };

  const env = await store.withSettings(rawEnv);
  const logs = await getLogs(rawEnv, ist.dateStr);
  const published = logs.filter((l) => l.level === 'publish' && l.permalink);
  const news = await varta.getTodayNews(rawEnv, ist.dateStr);
  const cost = news.cost || (await twitter.getXCostSummary(rawEnv));

  const lines = published.length
    ? published.map((p) => `• [${String(p.pipeline || '').toUpperCase()}] ${p.message}: ${p.permalink}`).join('\n')
    : '• Nothing published today';

  const msg =
    `*SAMANVAYA Daily Digest (${ist.dateStr} · 21:35 IST)*\n\n` +
    `*Published Today:*\n${lines}\n\n` +
    `*X (VARTA):* ${news.xPost?.permalink ? `Posted (${news.xPost.permalink})` : 'Pending/Skipped'} · Month cost $${cost.costUsd} (${cost.posts}/${cost.monthlyCap})`;

  await sendNotice(env, msg, fetchImpl);
  await rawEnv.NTS_KV.put(dedupeKey, nowIso(), { expirationTtl: 86400 * 7 });
  return { ok: true, sent: true, publishedCount: published.length };
}

/** Hourly tick ("5 * * * *" = hh:35 IST): branches on IST hour & runs 1 step per job. */
export async function runHourlyTick(rawEnv, { nowMs = Date.now(), origin = DEFAULT_ORIGIN } = {}, fetchImpl = fetch) {
  if (!rawEnv.NTS_KV) return { skipped: true, reason: 'no_kv' };
  const opsState = await ops.getOps(rawEnv);
  if (opsState.paused) return { skipped: true, reason: 'ops_paused' };

  const ist = toISTParts(nowMs);
  const pauses = await getPauseFlags(rawEnv);
  const out = { istTime: formatIST(new Date(nowMs).toISOString()), actions: [] };

  // 1. News harvesting & posting (VARTA): 06:35, 07:35, 08:35 harvest; 09:35 post
  if (ist.hour === 6) out.actions.push({ vartaBatch0: await varta.harvestNews(rawEnv, { batch: 0, dateStr: ist.dateStr }, fetchImpl).catch((e) => ({ error: e.message })) });
  if (ist.hour === 7) out.actions.push({ vartaBatch1: await varta.harvestNews(rawEnv, { batch: 1, dateStr: ist.dateStr }, fetchImpl).catch((e) => ({ error: e.message })) });
  if (ist.hour === 8) {
    out.actions.push({ vartaBatch2: await varta.harvestNews(rawEnv, { batch: 2, dateStr: ist.dateStr }, fetchImpl).catch((e) => ({ error: e.message })) });
    out.actions.push({ vartaBlogDraft: await varta.writeAndPostDailyNews(rawEnv, { dateStr: ist.dateStr, dryRun: true }, fetchImpl).catch((e) => ({ error: e.message })) });
    if (!pauses.linkedin) {
      out.actions.push({ liBackfill: await ytlink.ensureWeeklyLinkedInBackfill(rawEnv, nowMs, fetchImpl).catch((e) => ({ error: e.message })) });
    }
  }
  if (ist.hour === 9 && !pauses.x) {
    out.actions.push({ vartaPost: await varta.writeAndPostDailyNews(rawEnv, { dateStr: ist.dateStr }, fetchImpl).catch((e) => ({ error: e.message })) });
  }

  // 2. Token upkeep (IG 7d refresh alert on fail; LI 50/55/58d watchdog)
  await igReels.refreshTokenIfDue(rawEnv, fetchImpl).catch(() => {});

  // 3. Advance non-IG SAMANVAYA state machine jobs (IG Reels is run exclusively by igReels.scheduled below to avoid duplicate publishes)
  const idx = await syncLiveStateToJobs(rawEnv);
  const actionable = idx.filter((j) => j.pipeline !== 'ig' && !['VERIFIED', 'CANCELLED', 'FAILED'].includes(j.state)).slice(0, 4);
  for (const row of actionable) {
    const stepRes = await advanceJobOneStep(rawEnv, row.key, origin, fetchImpl);
    out.actions.push({ jobId: row.id, result: stepRes.advanced ? stepRes.job.state : stepRes.reason || stepRes.error || 'ok' });
  }

  // 4. Existing hourly pipeline runners (paused flags checked inside each)
  if (!pauses.instagram) out.actions.push({ igReels: await igReels.scheduled(rawEnv, fetchImpl).catch((e) => ({ error: e.message })) });
  if (!pauses.linkedin) out.actions.push({ ytlink: await ytlink.hourlyTick(rawEnv, fetchImpl).catch((e) => ({ error: e.message })) });

  // 5. Daily 21:35 IST Telegram Digest
  if (ist.hour >= 21) {
    out.actions.push({ digest: await sendDailyDigest(rawEnv, nowMs, fetchImpl).catch((e) => ({ error: e.message })) });
  }

  await appendLog(rawEnv, 'cron', `SAMANVAYA hh:35 tick complete (${out.actions.length} steps).`);
  return out;
}

export async function runPipeline(rawEnv, { pipeline = 'all', step, origin = DEFAULT_ORIGIN } = {}, fetchImpl = fetch) {
  if (pipeline === 'yt' || step === 'detect') return runYoutubeDetectionCron(rawEnv, fetchImpl);
  if (pipeline === 'x') {
    if (step === 'harvest') return varta.harvestNews(rawEnv, { batch: 'all' }, fetchImpl);
    if (step === 'post') return varta.writeAndPostDailyNews(rawEnv, {}, fetchImpl);
    return varta.harvestNews(rawEnv, { batch: 'all' }, fetchImpl);
  }
  if (pipeline === 'linkedin' && step === 'cancel_old') return cancelOldLinkedIn(rawEnv);
  if (pipeline === 'ig' && step === 'shift_missed') {
    const h = await igReels.checkToken(rawEnv, origin, fetchImpl);
    return igReels.rescheduleMissedAndShiftQueue(rawEnv, { igLive: Boolean(h.igLiveOk) });
  }
  return runHourlyTick(rawEnv, { origin }, fetchImpl);
}

// ---------------- SAMANVAYA MCP Tools Registry ----------------

export const SAMANVAYA_MCP_TOOLS = {
  samanvaya_status: {
    description: 'SAMANVAYA orchestrator status across Instagram, LinkedIn, X (VARTA news), and YouTube Shorts, plus token health and X cost meter.',
    input: {},
    run: async (env) => getStatus(env, publicBase(env) || DEFAULT_ORIGIN),
  },
  samanvaya_run: {
    description: 'Advance SAMANVAYA pipeline one step or run a specific pipeline action (ig, linkedin, x, yt, all).',
    input: {
      pipeline: z.enum(['all', 'ig', 'linkedin', 'x', 'yt']).optional().default('all'),
      step: z.string().max(60).optional(),
    },
    run: async (env, a) => runPipeline(env, { pipeline: a.pipeline, step: a.step, origin: publicBase(env) || DEFAULT_ORIGIN }),
  },
  samanvaya_pause: {
    description: 'Pause a publishing channel immediately via pause:<channel> kill switch.',
    input: { channel: z.enum(['instagram', 'linkedin', 'x', 'youtube', 'all']) },
    run: async (env, a) => ({ ok: true, pauses: await setChannelPaused(env, a.channel, true) }),
  },
  samanvaya_resume: {
    description: 'Resume a publishing channel via pause:<channel>=false.',
    input: { channel: z.enum(['instagram', 'linkedin', 'x', 'youtube', 'all']) },
    run: async (env, a) => ({ ok: true, pauses: await setChannelPaused(env, a.channel, false) }),
  },
  samanvaya_cancel: {
    description: 'Cancel a queued/scheduled SAMANVAYA job (retains audit record; never deletes history).',
    input: { jobId: z.string().min(2).max(100) },
    run: async (env, a) => cancelJob(env, a.jobId),
  },
  samanvaya_calendar: {
    description: 'Get the unified next-14-days publishing calendar (IST) across Instagram Reels, LinkedIn, and X.',
    input: { days: z.number().int().min(1).max(30).optional().default(14) },
    run: async (env, a) => getCalendar(env, a.days),
  },
  samanvaya_proof: {
    description: 'Return the stored live platform permalink (PROOF) and metadata for a published SAMANVAYA job.',
    input: { jobId: z.string().min(2).max(100) },
    run: async (env, a) => getProof(env, a.jobId),
  },
};
