// MCP YT/Link Short — Multi-Channel YouTube Shorts -> Google Drive -> IG Reels + LinkedIn Video/Text Orchestrator
// Display name: "MCP YT/Link Short" | Module: ytlink-short.mjs | Tool prefix: ytlink_* | KV prefix: ytlink/

import { z } from 'zod';
import { HttpError, nowIso, newId } from './util.mjs';
import * as store from './store.mjs';
import * as ops from './ops.mjs';
import * as igReels from './ig-reels.mjs';
import * as hamsa from './hamsa.mjs';
import * as liVideo from './linkedin-video.mjs';
import { sendNotice } from './telegram.mjs';
import { engineStatus } from './providers.mjs';

export const DISPLAY_NAME = 'MCP YT/Link Short';
export const KV_SEEN = 'ytlink/seen';
export const KV_JOBS = 'ytlink/jobs';
export const KV_META = 'ytlink/meta';

export const DRIVE_FINAL_VIDEOS_FOLDER = '1iPltnBqBuVtjViP7ONSmf_q8l0_Bgv7J';
export const YT_SHORTS_PLAYLIST = 'UUSHqixOpHN_JHVwo6KWbnrf9g';
export const YT_UPLOADS_PLAYLIST = 'UUqixOpHN_JHVwo6KWbnrf9g';
const DEFAULT_ORIGIN = 'https://nts-website.pravanigroup.workers.dev';
const IST_OFFSET_MS = 5.5 * 3600_000;

export const EXISTING_TEN_SHORTS = [
  { videoId: 'vQb105ZeyS0', order: 1, title: 'Anthropic: Stop Building AI Agents', driveFileId: '19-OTgOu4BPE_OTNpC2INitFz6guT7-TO', coverFileId: '1hCY2LYnoi3FMoQBbM5lPTr2oiVygb_10', category: 'claude_ai' },
  { videoId: 'OCQj3ploPJQ', order: 2, title: 'SQL Pattern 1: Deduplication', driveFileId: '12vFow63qxxs6boBqh55tCSIzQUwmaYg1', coverFileId: '1igUy2NtQcycb0pxTOKw8-52RFJnjjQb9', category: 'sql' },
  { videoId: 'HV4icmNsn2s', order: 3, title: 'Stop Using Claude AI Like Google', driveFileId: '1dbAj3gQlAbzgTkVFKZhg3wrxm3t9R6Ti', coverFileId: '1YMpHmg5MQynaZPL5T29pvpYTQIM3RmRK', category: 'claude_ai' },
  { videoId: 'luYwYCwmpTI', order: 4, title: 'SQL Pattern 2: Running Total', driveFileId: '1qojjghPmWGUDu_TWgy-ux5Jm0AnliWOB', coverFileId: '1Hs42DcGssYqQojZXdSvrQZjCSG4o9fA0', category: 'sql' },
  { videoId: 'gGkv_e8I_ZA', order: 5, title: "If You Still Write Meeting Notes, You're the Bottleneck", driveFileId: '1ynwEGCh2QtRFZ2hcyLIuKJ94UzJQMMIv', coverFileId: '1VC9CJCYWJGZuV6RNZ_8tta2Wt-BhUljH', category: 'claude_ai' },
  { videoId: 'dMzE0H1mzP8', order: 6, title: 'SQL Pattern 3: Month-over-Month Growth', driveFileId: '1t-AKXsBNZiVFepxZHqf1rU84gEe2z_gp', coverFileId: '1gfYBimV50UwUHHqKbIDPGNax5dj9j2KR', category: 'sql' },
  { videoId: '18KOGQn8QYM', order: 7, title: 'Code Review ka kaam AI ne le liya', driveFileId: '1CSOTio7DD8AC3aHjKRTIWB0Cwfzumt2d', coverFileId: '1xRl_vebrscrjpwkjYgk9EPZNzkmQ6lON', category: 'claude_ai' },
  { videoId: '2M8yplcsnrM', order: 8, title: 'SQL NULL Trap: NOT IN returned 0 rows', driveFileId: '1WQylAnyiV4CMzWFac2pXQEjqNumyxPep', coverFileId: '1iq4ETq8jJsCGfgaxKeWowix8DskQ6tVW', category: 'sql' },
  { videoId: 'K4NIX1-VThA', order: 9, title: 'Ad Cost Doubled? Ask Claude These 4 Prompts', driveFileId: '1qozPG49LN82hPPG_jFACNzYOJpdeQIFr', coverFileId: '1uuWsY9KAM_I3V1C90i8ueSpyRuS1QZ-x', category: 'claude_ai' },
  { videoId: 'mYvzQswRok4', order: 10, title: "Anthropic's New AI Policy: Don't Be Cruel to Claude?", driveFileId: '1VgKDP8jU7IOY2Z0e7cGMAAueTOUFRrEO', coverFileId: '14j00nDb6Qmhu1YLKO8aY0WjxaVznKR9I', category: 'claude_ai' },
];

// ---------------- IST <-> UTC Pure Slot Math ----------------

export function toIST(utcMs) {
  const d = new Date(utcMs + IST_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    dayOfWeek: d.getUTCDay(), // 0=Sun .. 6=Sat
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    dateStr: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`,
  };
}

export function fromIST(year, month, day, hour, minute) {
  const utcMs = Date.UTC(year, month - 1, day, hour, minute, 0) - IST_OFFSET_MS;
  return new Date(utcMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function parseISTToUTC(input) {
  const s = String(input || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (m) {
    return fromIST(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]));
  }
  const parsed = Date.parse(s);
  if (Number.isNaN(parsed)) throw new HttpError(400, `Invalid IST date/time "${s}". Use YYYY-MM-DD HH:MM.`);
  return new Date(parsed).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function formatIST(utcIso) {
  if (!utcIso) return '—';
  const ms = Date.parse(utcIso);
  if (Number.isNaN(ms)) return String(utcIso);
  return new Date(ms).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }) + ' IST';
}

function hasDateCollision(existingList, candidateUtcIso, field = 'publishAtUTC') {
  const candDate = toIST(Date.parse(candidateUtcIso)).dateStr;
  return existingList.some((x) => {
    if (x.status === 'vetoed' || x.status === 'failed') return false;
    const ms = Date.parse(x[field] || '');
    return !Number.isNaN(ms) && toIST(ms).dateStr === candDate;
  });
}

/** Instagram: Mon–Thu only; 19:35 IST for Claude/AI, 20:35 IST for SQL; never collide with queued items. */
export function nextFreeInstagramSlot(category, existingQueue = [], nowMs = Date.now()) {
  const targetHour = category === 'sql' ? 20 : 19;
  const targetMin = 35;
  for (let offset = 0; offset < 90; offset++) {
    const ist = toIST(nowMs + offset * 86400_000);
    if (ist.dayOfWeek < 1 || ist.dayOfWeek > 4) continue; // Mon-Thu only
    const candidateIso = fromIST(ist.year, ist.month, ist.day, targetHour, targetMin);
    if (Date.parse(candidateIso) <= nowMs + 10 * 60_000) continue;
    if (!hasDateCollision(existingQueue, candidateIso)) return candidateIso;
  }
  return fromIST(2026, 12, 28, targetHour, targetMin);
}

/** LinkedIn Video: Next Wednesday 08:30 IST; overflow to Saturday 10:00 IST, then roll forward. */
export function nextFreeLinkedInVideoSlot(existingJobs = [], nowMs = Date.now()) {
  const active = existingJobs.filter((j) => j.kind === 'li_video' && j.status !== 'vetoed');
  for (let offset = 0; offset < 120; offset++) {
    const ist = toIST(nowMs + offset * 86400_000);
    if (ist.dayOfWeek !== 3 && ist.dayOfWeek !== 6) continue; // Wed or Sat
    const h = ist.dayOfWeek === 3 ? 8 : 10;
    const m = ist.dayOfWeek === 3 ? 30 : 0;
    const candidateIso = fromIST(ist.year, ist.month, ist.day, h, m);
    if (Date.parse(candidateIso) <= nowMs + 10 * 60_000) continue;
    if (!hasDateCollision(active, candidateIso)) return candidateIso;
  }
  return fromIST(2026, 12, 16, 8, 30);
}

/** LinkedIn Text Posts: Mon 09:00 IST (story) or Thu 19:00 IST (interview). */
export function nextFreeLinkedInTextSlot(kind, existingJobs = [], nowMs = Date.now()) {
  const targetDow = kind === 'li_interview' ? 4 : 1; // 1=Mon, 4=Thu
  const targetHour = kind === 'li_interview' ? 19 : 9;
  const active = existingJobs.filter((j) => j.kind === kind && j.status !== 'vetoed');
  for (let offset = 0; offset < 120; offset++) {
    const ist = toIST(nowMs + offset * 86400_000);
    if (ist.dayOfWeek !== targetDow) continue;
    const candidateIso = fromIST(ist.year, ist.month, ist.day, targetHour, 0);
    if (Date.parse(candidateIso) <= nowMs + 10 * 60_000) continue;
    if (!hasDateCollision(active, candidateIso)) return candidateIso;
  }
  return fromIST(2026, 12, 14, targetHour, 0);
}

// ---------------- KV State Helpers ----------------

export async function getSeen(rawEnv) {
  return (rawEnv.NTS_KV && (await rawEnv.NTS_KV.get(KV_SEEN, 'json'))) || {};
}

export async function saveSeen(rawEnv, seen) {
  if (rawEnv.NTS_KV) await rawEnv.NTS_KV.put(KV_SEEN, JSON.stringify(seen));
  return seen;
}

export async function getJobs(rawEnv) {
  const list = (rawEnv.NTS_KV && (await rawEnv.NTS_KV.get(KV_JOBS, 'json'))) || [];
  return [...list].sort((a, b) => Date.parse(a.publishAtUTC || 0) - Date.parse(b.publishAtUTC || 0));
}

export async function saveJobs(rawEnv, jobs) {
  const sorted = [...jobs].sort((a, b) => Date.parse(a.publishAtUTC || 0) - Date.parse(b.publishAtUTC || 0));
  if (rawEnv.NTS_KV) await rawEnv.NTS_KV.put(KV_JOBS, JSON.stringify(sorted.slice(0, 200)));
  return sorted;
}

export async function getMeta(rawEnv) {
  return (rawEnv.NTS_KV && (await rawEnv.NTS_KV.get(KV_META, 'json'))) || { watchdogSent: {} };
}

export async function saveMeta(rawEnv, meta) {
  if (rawEnv.NTS_KV) await rawEnv.NTS_KV.put(KV_META, JSON.stringify(meta));
  return meta;
}

export async function ensureSeeded(rawEnv) {
  const seen = await getSeen(rawEnv);
  let changed = false;
  for (const s of EXISTING_TEN_SHORTS) {
    if (!seen[s.videoId]) {
      seen[s.videoId] = {
        videoId: s.videoId,
        title: s.title,
        description: `Existing NTS Short #${String(s.order).padStart(2, '0')} (${s.category})`,
        publishedAt: '2026-11-23T00:00:00Z',
        driveFileId: s.driveFileId,
        coverFileId: s.coverFileId,
        driveFileName: `IG_REEL_${String(s.order).padStart(2, '0')}.mp4`,
        tag: `NTS${String(s.order).padStart(3, '0')}`,
        detectedAt: '2026-12-05T00:00:00Z',
        matchedAt: '2026-12-05T00:00:00Z',
        isSeeded: true,
      };
      changed = true;
    }
  }
  if (changed) await saveSeen(rawEnv, seen);
  return seen;
}

// ---------------- YouTube Detection & Drive Matching ----------------

function parseDurationSeconds(iso) {
  const m = String(iso || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return 0;
  return (Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0);
}

const decodeXml = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

function parseFeedEntries(xml) {
  return [...String(xml || '').matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => ({
    videoId: (e.match(/<yt:videoId>([A-Za-z0-9_-]{11})<\/yt:videoId>/) || [])[1],
    title: decodeXml((e.match(/<title>([^<]*)<\/title>/) || [])[1] || ''),
    description: decodeXml((e.match(/<media:description>([\s\S]*?)<\/media:description>/) || [])[1] || ''),
    publishedAt: (e.match(/<published>([^<]+)<\/published>/) || [])[1] || nowIso(),
  })).filter((x) => x.videoId);
}

export async function fetchLatestShorts(env, fetchImpl = fetch) {
  const apiKey = env.YOUTUBE_API_KEY || env.GDRIVE_API_KEY;
  // 1. Primary: YouTube Data API v3 on Shorts-only playlist (1 quota unit)
  if (apiKey) {
    try {
      const u = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&playlistId=${YT_SHORTS_PLAYLIST}&maxResults=15&key=${encodeURIComponent(apiKey)}`;
      const r = await fetchImpl(u);
      if (r.ok) {
        const d = await r.json();
        const items = (d.items || []).map((i) => ({
          videoId: i.contentDetails?.videoId || i.snippet?.resourceId?.videoId,
          title: i.snippet?.title || '',
          description: i.snippet?.description || '',
          publishedAt: i.contentDetails?.videoPublishedAt || i.snippet?.publishedAt || nowIso(),
        })).filter((x) => x.videoId);
        if (items.length) return { source: 'youtube_api_uush', items };
      }
    } catch {
      /* fallback to RSS */
    }
  }

  // 2. Fallback 1: Shorts playlist RSS feed (0 quota)
  try {
    const r = await fetchImpl(`https://www.youtube.com/feeds/videos.xml?playlist_id=${YT_SHORTS_PLAYLIST}`);
    if (r.ok) {
      const items = parseFeedEntries(await r.text());
      if (items.length) return { source: 'youtube_rss_uush', items };
    }
  } catch {
    /* fallback to UU + videos.list duration <= 180s */
  }

  // 3. Fallback 2: All-uploads playlist UU... + videos.list duration <= 180s
  if (apiKey) {
    const u = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&playlistId=${YT_UPLOADS_PLAYLIST}&maxResults=15&key=${encodeURIComponent(apiKey)}`;
    const r = await fetchImpl(u);
    if (r.ok) {
      const d = await r.json();
      const ids = (d.items || []).map((i) => i.contentDetails?.videoId).filter(Boolean);
      if (ids.length) {
        const vu = `https://www.googleapis.com/youtube/v3/videos?part=contentDetails,snippet&id=${ids.join(',')}&key=${encodeURIComponent(apiKey)}`;
        const vr = await fetchImpl(vu);
        if (vr.ok) {
          const vd = await vr.json();
          const items = (vd.items || [])
            .filter((v) => parseDurationSeconds(v.contentDetails?.duration) <= 180)
            .map((v) => ({
              videoId: v.id,
              title: v.snippet?.title || '',
              description: v.snippet?.description || '',
              publishedAt: v.snippet?.publishedAt || nowIso(),
            }));
          return { source: 'youtube_api_uu_filtered', items };
        }
      }
    }
  }
  return { source: 'none', items: [] };
}

export async function listDriveInbox(env, fetchImpl = fetch) {
  if (!env.GDRIVE_API_KEY) return [];
  const q = encodeURIComponent(`'${DRIVE_FINAL_VIDEOS_FOLDER}' in parents and trashed=false`);
  const u = `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime+desc&pageSize=50&fields=files(id,name,size,createdTime,mimeType)&key=${encodeURIComponent(env.GDRIVE_API_KEY)}`;
  const r = await fetchImpl(u);
  if (!r.ok) return [];
  const d = await r.json().catch(() => ({}));
  return (d.files || []).filter((f) => /\.mp4$/i.test(f.name || '') || /video\//i.test(f.mimeType || ''));
}

function normTokens(s) {
  return new Set(String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2));
}

function titleSimilarity(a, b) {
  const ta = normTokens(a);
  const tb = normTokens(b);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter += 1;
  return inter / (ta.size + tb.size - inter);
}

export function extractNtsCode(text) {
  const m = String(text || '').match(/#(NTS\d{2,4})\b/i) || String(text || '').match(/^(NTS\d{2,4})_/i);
  return m ? m[1].toUpperCase() : null;
}

export function matchShortToDriveFile(shortItem, driveFiles = []) {
  const tag = extractNtsCode(shortItem.description) || extractNtsCode(shortItem.title);
  if (tag) {
    const exact = driveFiles.find((f) => String(f.name || '').toUpperCase().startsWith(`${tag}_`));
    if (exact) return { file: exact, via: `tag:${tag}` };
  }
  const ytMs = Date.parse(shortItem.publishedAt || '');
  let best = null;
  let bestScore = 0;
  for (const f of driveFiles) {
    const fMs = Date.parse(f.createdTime || '');
    if (!Number.isNaN(ytMs) && !Number.isNaN(fMs) && Math.abs(fMs - ytMs) > 72 * 3600_000) continue;
    const score = titleSimilarity(shortItem.title, String(f.name || '').replace(/^NTS\d+_/i, '').replace(/\.mp4$/i, ''));
    if (score >= 0.45 && score > bestScore) {
      best = f;
      bestScore = score;
    }
  }
  return best ? { file: best, via: `similarity:${bestScore.toFixed(2)}` } : null;
}

// ---------------- Fan-out & Weekly Backfill ----------------

function buildIgCaptionFromBrief(brief) {
  const hook = brief.hooks?.[0] || brief.topic;
  const steps = (brief.key_steps || []).slice(0, 3).map((s) => `• ${s}`).join('\n');
  const tags = (brief.keywords || ['ai', 'sql', 'nts']).slice(0, 5).map((k) => `#${String(k).replace(/[^a-zA-Z0-9_]/g, '')}`).join(' ');
  return `${hook}\n\n${brief.hinglish_line}\n\n${steps}\n\nSave this & follow @nikhil_techstudio.\n${tags}`.slice(0, 2200);
}

export async function fanOutShort(rawEnv, record, fetchImpl = fetch) {
  const brief = await hamsa.analyzeShort(rawEnv, record, { fetchImpl });
  const queue = await igReels.getQueue(rawEnv);
  const jobs = await getJobs(rawEnv);
  const created = { brief, igItem: null, liJobs: [] };

  // a. Instagram queue item (if not already present for this YouTube ID)
  if (!queue.some((q) => q.youtubeId === record.videoId) && record.driveFileId) {
    const publishAtUTC = nextFreeInstagramSlot(brief.category, queue);
    created.igItem = await igReels.addItem(rawEnv, {
      id: `reel_${record.videoId}`,
      title: brief.topic || record.title,
      youtubeId: record.videoId,
      driveFileId: record.driveFileId,
      coverFileId: record.coverFileId || '',
      caption: buildIgCaptionFromBrief(brief),
      publishAtUTC,
    });
  }

  // b. LinkedIn native video (Wed 08:30 IST, overflow Sat 10:00 IST)
  if (record.driveFileId && !jobs.some((j) => j.kind === 'li_video' && j.videoId === record.videoId)) {
    const captionDraft = await hamsa.draftLinkedInAngle(rawEnv, brief, 'caption', fetchImpl);
    const publishAtUTC = nextFreeLinkedInVideoSlot(jobs);
    const vidJob = {
      id: newId('ytl'),
      kind: 'li_video',
      videoId: record.videoId,
      title: brief.topic || record.title,
      status: 'queued',
      publishAtUTC,
      text: captionDraft.text,
      driveFileId: record.driveFileId,
      uploadState: null,
      postUrn: null,
      permalink: null,
      previewSentAt: null,
      attempts: 0,
      lastError: null,
      updatedAt: nowIso(),
    };
    jobs.push(vidJob);
    created.liJobs.push(vidJob);
  }

  // c. Two LinkedIn text angles: Mon 09:00 IST (story) & Thu 19:00 IST (interview)
  for (const [kind, angle] of [['li_story', 'story'], ['li_interview', 'interview']]) {
    if (jobs.some((j) => j.kind === kind && j.videoId === record.videoId)) continue;
    const draft = await hamsa.draftLinkedInAngle(rawEnv, brief, angle, fetchImpl);
    const publishAtUTC = nextFreeLinkedInTextSlot(kind, jobs);
    const txtJob = {
      id: newId('ytl'),
      kind,
      videoId: record.videoId,
      title: `${brief.topic || record.title} (${angle})`,
      status: 'queued',
      publishAtUTC,
      text: draft.text,
      driveFileId: null,
      uploadState: null,
      postUrn: null,
      permalink: null,
      previewSentAt: null,
      attempts: 0,
      lastError: null,
      updatedAt: nowIso(),
    };
    jobs.push(txtJob);
    created.liJobs.push(txtJob);
  }

  await saveJobs(rawEnv, jobs);
  await ops.log(rawEnv, 'shorts', `${DISPLAY_NAME}: fanned out "${record.title}" (${created.liJobs.length} LinkedIn jobs)`);
  return created;
}

/** Ensure 2 LinkedIn text posts/week (Mon 09:00 IST story + Thu 19:00 IST interview) using unused briefs if no new Short arrived. */
export async function ensureWeeklyLinkedInBackfill(rawEnv, nowMs = Date.now(), fetchImpl = fetch) {
  const seen = await ensureSeeded(rawEnv);
  const jobs = await getJobs(rawEnv);
  const created = [];

  for (const [kind, angle] of [['li_story', 'story'], ['li_interview', 'interview']]) {
    const slotIso = nextFreeLinkedInTextSlot(kind, jobs, nowMs);
    const slotMs = Date.parse(slotIso);
    // Only pre-fill upcoming slots within the next 10 days if that specific week/slot isn't already covered
    if (slotMs - nowMs > 10 * 86400_000) continue;
    const usedIds = new Set(jobs.filter((j) => j.kind === kind && j.status !== 'vetoed').map((j) => j.videoId));
    const candidate = Object.values(seen).find((s) => !usedIds.has(s.videoId));
    if (!candidate) continue;

    const brief = (await hamsa.getBrief(rawEnv, candidate.videoId)) || (await hamsa.analyzeShort(rawEnv, candidate, { fetchImpl }));
    const draft = await hamsa.draftLinkedInAngle(rawEnv, brief, angle, fetchImpl);
    const job = {
      id: newId('ytl'),
      kind,
      videoId: candidate.videoId,
      title: `${brief.topic || candidate.title} (${angle})`,
      status: 'queued',
      publishAtUTC: slotIso,
      text: draft.text,
      driveFileId: null,
      uploadState: null,
      postUrn: null,
      permalink: null,
      previewSentAt: null,
      attempts: 0,
      lastError: null,
      updatedAt: nowIso(),
    };
    jobs.push(job);
    created.push(job);
  }

  if (created.length) await saveJobs(rawEnv, jobs);
  return created;
}

// ---------------- Scan, Cron Runners, Telegram Previews, Watchdogs ----------------

export async function scanNow(rawEnv, fetchImpl = fetch) {
  const env = await store.withSettings(rawEnv);
  const seen = await ensureSeeded(rawEnv);
  const meta = await getMeta(rawEnv);

  const detected = await fetchLatestShorts(env, fetchImpl);
  const driveFiles = await listDriveInbox(env, fetchImpl);

  const newlyDetected = [];
  const fannedOut = [];
  const waitingDrive = [];

  for (const s of detected.items) {
    if (!seen[s.videoId]) {
      seen[s.videoId] = {
        ...s,
        tag: extractNtsCode(s.description) || extractNtsCode(s.title),
        driveFileId: null,
        coverFileId: null,
        driveFileName: null,
        detectedAt: nowIso(),
        matchedAt: null,
        isSeeded: false,
      };
      newlyDetected.push(s.videoId);
    }

    const rec = seen[s.videoId];
    if (!rec.driveFileId && !rec.isSeeded) {
      const m = matchShortToDriveFile(rec, driveFiles);
      if (m) {
        rec.driveFileId = m.file.id;
        rec.driveFileName = m.file.name;
        rec.matchedAt = nowIso();
        rec.matchVia = m.via;
        await saveSeen(rawEnv, seen);
        const res = await fanOutShort(rawEnv, rec, fetchImpl);
        fannedOut.push({ videoId: rec.videoId, matchVia: m.via, liJobs: res.liJobs.length, igQueued: Boolean(res.igItem) });
      } else {
        waitingDrive.push(rec.videoId);
      }
    }
  }

  await saveSeen(rawEnv, seen);
  meta.lastScanAt = nowIso();
  meta.lastScanSource = detected.source;
  await saveMeta(rawEnv, meta);

  return {
    ok: true,
    displayName: DISPLAY_NAME,
    source: detected.source,
    totalKnown: Object.keys(seen).length,
    newlyDetected,
    fannedOut,
    waitingDrive,
    driveInboxCount: driveFiles.length,
  };
}

async function sendPrePublishPreviews(rawEnv, jobs, igQueue, nowMs, fetchImpl) {
  const env = await store.withSettings(rawEnv);
  let changed = false;
  for (const job of jobs) {
    if (job.status !== 'queued' || job.previewSentAt) continue;
    const due = Date.parse(job.publishAtUTC || '');
    if (Number.isNaN(due) || due - nowMs > 65 * 60_000) continue;
    const preview = String(job.text || '').slice(0, 260);
    await sendNotice(
      env,
      `*${DISPLAY_NAME}* — Auto-publishing LinkedIn (${job.kind}) at *${formatIST(job.publishAtUTC)}* — reply \`/veto ${job.id}\` to stop.\n\n*Title:* ${job.title}\n\`\`\`\n${preview}\n\`\`\``,
      fetchImpl
    );
    job.previewSentAt = nowIso();
    changed = true;
  }
  if (changed) await saveJobs(rawEnv, jobs);

  // Also preview IG items within 65 min
  let igChanged = false;
  for (const item of igQueue) {
    if (item.status !== 'queued' && item.status !== 'container_created') continue;
    if (item.previewSentAt) continue;
    const due = Date.parse(item.publishAtUTC || '');
    if (Number.isNaN(due) || due - nowMs > 65 * 60_000) continue;
    await sendNotice(
      env,
      `*${DISPLAY_NAME}* — Auto-publishing IG Reel at *${formatIST(item.publishAtUTC)}* — reply \`/veto ${item.id}\` to stop.\n\n*Title:* ${item.title}\n\`\`\`\n${String(item.caption || '').slice(0, 240)}\n\`\`\``,
      fetchImpl
    );
    item.previewSentAt = nowIso();
    igChanged = true;
  }
  if (igChanged && rawEnv.NTS_KV) await rawEnv.NTS_KV.put(igReels.KV_QUEUE_KEY, JSON.stringify(igQueue));
}

async function runWatchdogsAndDigest(rawEnv, nowMs = Date.now(), fetchImpl = fetch) {
  const env = await store.withSettings(rawEnv);
  const meta = await getMeta(rawEnv);
  meta.watchdogSent = meta.watchdogSent || {};

  // 1. LinkedIn token 60-day watchdog at day 50, 55, 58 (remaining <= 10, <= 5, <= 2 days)
  const liMeta = rawEnv.NTS_KV ? await rawEnv.NTS_KV.get('li/oauth/meta', 'json') : null;
  if (env.LI_ACCESS_TOKEN && liMeta?.exp) {
    const remDays = Math.floor((liMeta.exp - nowMs) / 86400_000);
    const dayAge = 60 - remDays;
    for (const mark of [50, 55, 58]) {
      const k = `li_day_${mark}_${liMeta.exp}`;
      if (dayAge >= mark && !meta.watchdogSent[k]) {
        await sendNotice(env, `*${DISPLAY_NAME} Watchdog* — LinkedIn token is at day *${dayAge}/60* (${remDays}d left). Tap to reconnect: ${DEFAULT_ORIGIN}/dev`, fetchImpl);
        meta.watchdogSent[k] = nowIso();
      }
    }
  }

  // 2. Drive missing > 48h watchdog
  const seen = await getSeen(rawEnv);
  for (const rec of Object.values(seen)) {
    if (rec.isSeeded || rec.driveFileId || !rec.detectedAt) continue;
    const ageH = (nowMs - Date.parse(rec.detectedAt)) / 3600_000;
    const k = `drive_missing_${rec.videoId}`;
    if (ageH >= 48 && !meta.watchdogSent[k]) {
      await sendNotice(env, `*${DISPLAY_NAME} Watchdog* — Short "${rec.title}" (\`${rec.videoId}\`) has no Drive file in FINAL_VIDEOS after 48h.`, fetchImpl);
      meta.watchdogSent[k] = nowIso();
    }
  }

  // 3. Daily 21:00 IST digest
  const ist = toIST(nowMs);
  if (ist.hour >= 21 && meta.lastDigestDate !== ist.dateStr) {
    const jobs = await getJobs(rawEnv);
    const igQueue = await igReels.getQueue(rawEnv);
    const todayPublished = [
      ...jobs.filter((j) => j.status === 'published' && j.updatedAt?.startsWith(ist.dateStr)),
      ...igQueue.filter((q) => q.status === 'published' && q.updatedAt?.startsWith(ist.dateStr)),
    ];
    const links = todayPublished.map((p) => `• ${p.title}: ${p.permalink || 'published'}`).join('\n') || '• None posted today';
    await sendNotice(
      env,
      `*${DISPLAY_NAME} Daily Digest (${ist.dateStr})*\nDetected Shorts: ${Object.keys(seen).length}\nQueued LinkedIn Jobs: ${jobs.filter((j) => j.status === 'queued').length}\nQueued IG Reels: ${igQueue.filter((q) => q.status === 'queued').length}\n\n*Posted Today:*\n${links}`,
      fetchImpl
    );
    meta.lastDigestDate = ist.dateStr;
  }

  await saveMeta(rawEnv, meta);
}

/** 5-minute fast job-runner cron ("*\/5 * * * *"): exits after 1 KV read when idle! */
export async function runJobRunner(rawEnv, fetchImpl = fetch) {
  if (!rawEnv.NTS_KV) return { skipped: true, reason: 'no_kv' };
  const opsState = await ops.getOps(rawEnv);
  if (opsState.paused) return { skipped: true, reason: 'ops_paused' };

  const jobs = await rawEnv.NTS_KV.get(KV_JOBS, 'json');
  if (!Array.isArray(jobs) || !jobs.length) return { idle: true };

  const nowMs = Date.now();
  const activeWork = jobs.filter(
    (j) =>
      j.status === 'uploading' ||
      j.status === 'finalized' ||
      (j.status === 'queued' && Date.parse(j.publishAtUTC || '') <= nowMs)
  );
  if (!activeWork.length) return { idle: true };

  const env = await store.withSettings(rawEnv);
  const results = [];

  for (const job of activeWork.slice(0, 2)) {
    const idx = jobs.findIndex((x) => x.id === job.id);
    if (idx < 0) continue;
    try {
      if (job.kind === 'li_video') {
        const res = await liVideo.advanceVideoJob(rawEnv, jobs[idx], fetchImpl);
        jobs[idx] = {
          ...jobs[idx],
          status: res.status,
          uploadState: res.uploadState,
          postUrn: res.postUrn || jobs[idx].postUrn,
          permalink: res.permalink || jobs[idx].permalink,
          lastError: null,
          updatedAt: nowIso(),
        };
        if (res.status === 'published') {
          await sendNotice(env, `*${DISPLAY_NAME}* — Published LinkedIn Video!\n*Title:* ${jobs[idx].title}\n*Link:* ${jobs[idx].permalink}`, fetchImpl);
        }
        results.push({ id: job.id, status: res.status, phase: res.phase });
      } else {
        const res = await liVideo.publishTextPost(rawEnv, jobs[idx], fetchImpl);
        jobs[idx] = {
          ...jobs[idx],
          status: 'published',
          postUrn: res.postUrn,
          permalink: res.permalink,
          lastError: null,
          updatedAt: nowIso(),
        };
        await sendNotice(env, `*${DISPLAY_NAME}* — Published LinkedIn Post!\n*Title:* ${jobs[idx].title}\n*Link:* ${jobs[idx].permalink}`, fetchImpl);
        results.push({ id: job.id, status: 'published' });
      }
    } catch (err) {
      const attempts = (jobs[idx].attempts || 0) + 1;
      jobs[idx] = {
        ...jobs[idx],
        attempts,
        lastError: err.message,
        status: attempts >= 3 ? 'failed' : jobs[idx].status,
        updatedAt: nowIso(),
      };
      await ops.log(rawEnv, 'error', `${DISPLAY_NAME}: job ${job.id} error — ${err.message}`);
      if (attempts >= 3) {
        await sendNotice(env, `*${DISPLAY_NAME} Failed*\n*Job:* ${jobs[idx].title} (\`${job.id}\`)\n*Error:* ${err.message}`, fetchImpl);
      }
      results.push({ id: job.id, error: err.message });
    }
  }

  await saveJobs(rawEnv, jobs);
  const meta = await getMeta(rawEnv);
  meta.lastJobRunnerAt = nowIso();
  await saveMeta(rawEnv, meta);
  return { ok: true, processed: results };
}

/** Hourly tick ("5 * * * *"): runs cheap detection (08:05 UTC & hourly), backfill, previews, and watchdogs/digest. */
export async function hourlyTick(rawEnv, fetchImpl = fetch) {
  if (!rawEnv.NTS_KV) return { skipped: true, reason: 'no_kv' };
  const opsState = await ops.getOps(rawEnv);
  if (opsState.paused) return { skipped: true, reason: 'ops_paused' };

  const nowMs = Date.now();
  const scan = await scanNow(rawEnv, fetchImpl).catch((e) => ({ error: e.message }));
  await ensureWeeklyLinkedInBackfill(rawEnv, nowMs, fetchImpl).catch((e) => console.log('[ytlink] backfill:', e.message));

  const jobs = await getJobs(rawEnv);
  const igQueue = await igReels.getQueue(rawEnv);
  await sendPrePublishPreviews(rawEnv, jobs, igQueue, nowMs, fetchImpl);
  await runWatchdogsAndDigest(rawEnv, nowMs, fetchImpl);

  const meta = await getMeta(rawEnv);
  meta.lastCronAt = nowIso();
  await saveMeta(rawEnv, meta);
  return { ok: true, scan };
}

// ---------------- Operations & Diagnostics ----------------

export async function getStatus(rawEnv, fetchImpl = fetch) {
  const env = await store.withSettings(rawEnv);
  const opsState = await ops.getOps(rawEnv);
  const seen = await ensureSeeded(rawEnv);
  const jobs = await getJobs(rawEnv);
  const igQueue = await igReels.getQueue(rawEnv);
  const meta = await getMeta(rawEnv);
  const liMeta = rawEnv.NTS_KV ? await rawEnv.NTS_KV.get('li/oauth/meta', 'json') : null;
  const igMeta = rawEnv.NTS_KV ? await rawEnv.NTS_KV.get('ig/meta', 'json') : null;
  const engines = engineStatus(env);

  return {
    displayName: DISPLAY_NAME,
    youtubeKeyConfigured: Boolean(env.YOUTUBE_API_KEY || env.GDRIVE_API_KEY),
    driveKeyConfigured: Boolean(env.GDRIVE_API_KEY),
    geminiConfigured: engines.gemini.configured,
    workersAiConfigured: Boolean(env.AI),
    linkedinConnected: Boolean(env.LI_ACCESS_TOKEN && liMeta?.sub && (!liMeta.exp || liMeta.exp > Date.now())),
    linkedinExpiresAt: liMeta?.exp ? new Date(liMeta.exp).toISOString() : null,
    instagramConnected: Boolean(env.IG_ACCESS_TOKEN),
    instagramExpiresAt: igMeta?.exp ? new Date(igMeta.exp).toISOString() : null,
    paused: Boolean(opsState.paused),
    lastScanAt: meta.lastScanAt || null,
    lastCronAt: meta.lastCronAt || null,
    lastJobRunnerAt: meta.lastJobRunnerAt || null,
    knownShortsCount: Object.keys(seen).length,
    linkedinJobsCount: jobs.length,
    igQueueCount: igQueue.length,
  };
}

export async function getCalendar(rawEnv, days = 14) {
  const seen = await ensureSeeded(rawEnv);
  const jobs = await getJobs(rawEnv);
  const igQueue = await igReels.getQueue(rawEnv);
  const nowMs = Date.now();
  const maxMs = nowMs + days * 86400_000;

  const entries = [
    ...igQueue.map((q) => ({
      jobId: q.id,
      channel: 'Instagram Reels',
      type: 'reel',
      videoId: q.youtubeId,
      title: q.title,
      publishAtUTC: q.publishAtUTC,
      publishAtIST: formatIST(q.publishAtUTC),
      status: q.status,
      permalink: q.permalink || null,
      preview: String(q.caption || '').slice(0, 140),
    })),
    ...jobs.map((j) => ({
      jobId: j.id,
      channel: 'LinkedIn',
      type: j.kind,
      videoId: j.videoId,
      title: j.title,
      publishAtUTC: j.publishAtUTC,
      publishAtIST: formatIST(j.publishAtUTC),
      status: j.status,
      permalink: j.permalink || null,
      preview: String(j.text || '').slice(0, 140),
    })),
  ]
    .filter((e) => {
      const ms = Date.parse(e.publishAtUTC || '');
      return !Number.isNaN(ms) && ms <= maxMs + 30 * 86400_000; // include full upcoming queue + 14-day window
    })
    .sort((a, b) => Date.parse(a.publishAtUTC) - Date.parse(b.publishAtUTC));

  return {
    displayName: DISPLAY_NAME,
    windowDays: days,
    seen: Object.values(seen),
    entries,
  };
}

export async function seedAllBriefsAndBackfill(rawEnv, fetchImpl = fetch) {
  const seen = await ensureSeeded(rawEnv);
  const briefs = [];
  for (const s of Object.values(seen)) {
    const b = await hamsa.analyzeShort(rawEnv, s, { fetchImpl });
    briefs.push(b);
  }
  const backfill = await ensureWeeklyLinkedInBackfill(rawEnv, Date.now(), fetchImpl);
  return { ok: true, briefsCount: briefs.length, backfillCreated: backfill.length, briefs };
}

export async function publishJobNow(rawEnv, jobId, origin, fetchImpl = fetch) {
  const jobs = await getJobs(rawEnv);
  const idx = jobs.findIndex((j) => j.id === jobId);
  if (idx >= 0) {
    const job = jobs[idx];
    if (job.status === 'vetoed') throw new HttpError(409, 'Job was vetoed.');
    if (job.kind === 'li_video') {
      const res = await liVideo.advanceVideoJob(rawEnv, job, fetchImpl);
      jobs[idx] = { ...job, status: res.status, uploadState: res.uploadState, postUrn: res.postUrn || job.postUrn, permalink: res.permalink || job.permalink, updatedAt: nowIso() };
      await saveJobs(rawEnv, jobs);
      return { channel: 'LinkedIn', ...res, job: jobs[idx] };
    }
    const res = await liVideo.publishTextPost(rawEnv, job, fetchImpl);
    jobs[idx] = { ...job, status: 'published', postUrn: res.postUrn, permalink: res.permalink, updatedAt: nowIso() };
    await saveJobs(rawEnv, jobs);
    return { channel: 'LinkedIn', ...res, job: jobs[idx] };
  }
  // Fall back to IG queue ID
  return { channel: 'Instagram', ...(await igReels.publishNow(rawEnv, jobId, origin || DEFAULT_ORIGIN, fetchImpl)) };
}

export async function rescheduleJob(rawEnv, jobId, publishAtIST) {
  const utcIso = parseISTToUTC(publishAtIST);
  const jobs = await getJobs(rawEnv);
  const idx = jobs.findIndex((j) => j.id === jobId);
  if (idx >= 0) {
    jobs[idx] = { ...jobs[idx], publishAtUTC: utcIso, previewSentAt: null, updatedAt: nowIso() };
    await saveJobs(rawEnv, jobs);
    await ops.log(rawEnv, 'shorts', `${DISPLAY_NAME}: rescheduled ${jobId} to ${formatIST(utcIso)}`);
    return { channel: 'LinkedIn', job: jobs[idx], publishAtIST: formatIST(utcIso) };
  }
  const item = await igReels.updateItem(rawEnv, jobId, { publishAtUTC: utcIso });
  return { channel: 'Instagram', job: item, publishAtIST: formatIST(utcIso) };
}

export async function vetoJob(rawEnv, jobId) {
  const jobs = await getJobs(rawEnv);
  const idx = jobs.findIndex((j) => j.id === jobId);
  if (idx >= 0) {
    jobs[idx] = { ...jobs[idx], status: 'vetoed', updatedAt: nowIso() };
    await saveJobs(rawEnv, jobs);
    await ops.log(rawEnv, 'approval', `${DISPLAY_NAME}: vetoed job ${jobId}`);
    return { vetoed: true, channel: 'LinkedIn', job: jobs[idx] };
  }
  const igQueue = await igReels.getQueue(rawEnv);
  if (igQueue.some((q) => q.id === jobId)) {
    const item = await igReels.updateItem(rawEnv, jobId, { status: 'vetoed' });
    await ops.log(rawEnv, 'approval', `${DISPLAY_NAME}: vetoed IG reel ${jobId}`);
    return { vetoed: true, channel: 'Instagram', job: item };
  }
  throw new HttpError(404, `Job ${jobId} not found.`);
}

// ---------------- MCP TOOLS (merged into SHORTS_MCP_TOOLS) ----------------

export const YTLINK_MCP_TOOLS = {
  ytlink_status: {
    description: `${DISPLAY_NAME}: Health check for YouTube key, Drive key, Gemini/Workers AI, LinkedIn & IG tokens, cron runs, and pause state.`,
    input: {},
    run: async (env) => getStatus(env),
  },
  ytlink_scan_now: {
    description: `${DISPLAY_NAME}: Detect latest Shorts from YouTube, match Drive FINAL_VIDEOS files, and fan out new Shorts to IG + LinkedIn.`,
    input: {},
    run: async (env) => scanNow(env),
  },
  ytlink_get_calendar: {
    description: `${DISPLAY_NAME}: Next 14 days unified schedule (IST) across Instagram Reels and LinkedIn video/text posts.`,
    input: { days: z.number().int().min(1).max(60).optional() },
    run: async (env, a) => getCalendar(env, a.days ?? 14),
  },
  ytlink_get_brief: {
    description: `${DISPLAY_NAME}: Read stored HAMSA structured brief JSON for a YouTube Short videoId.`,
    input: { videoId: z.string().min(3).max(40) },
    run: async (env, a) => {
      const seen = await ensureSeeded(env);
      const brief = await hamsa.getBrief(env, a.videoId);
      if (brief) return { brief };
      if (!seen[a.videoId]) throw new HttpError(404, `Brief and Short ${a.videoId} not found.`);
      return { brief: await hamsa.analyzeShort(env, seen[a.videoId]) };
    },
  },
  ytlink_regenerate_brief: {
    description: `${DISPLAY_NAME}: Force-regenerate HAMSA structured brief for a YouTube Short using Gemini/Whisper fallback chain.`,
    input: { videoId: z.string().min(3).max(40) },
    run: async (env, a) => {
      const seen = await ensureSeeded(env);
      const meta = seen[a.videoId] || { videoId: a.videoId, title: a.videoId };
      return { brief: await hamsa.analyzeShort(env, meta, { force: true }) };
    },
  },
  ytlink_draft_linkedin: {
    description: `${DISPLAY_NAME}: Have MAYA draft a rule-validated LinkedIn angle ('caption', 'story', or 'interview') from HAMSA's brief.`,
    input: { videoId: z.string().min(3).max(40), angle: z.enum(['caption', 'story', 'interview']) },
    run: async (env, a) => {
      const seen = await ensureSeeded(env);
      const meta = seen[a.videoId] || { videoId: a.videoId, title: a.videoId };
      const brief = (await hamsa.getBrief(env, a.videoId)) || (await hamsa.analyzeShort(env, meta));
      return hamsa.draftLinkedInAngle(env, brief, a.angle);
    },
  },
  ytlink_publish_now: {
    description: `${DISPLAY_NAME}: Advance or publish a scheduled LinkedIn or IG Reel job immediately.`,
    input: { jobId: z.string().min(2).max(80) },
    run: async (env, a) => publishJobNow(env, a.jobId, DEFAULT_ORIGIN),
  },
  ytlink_reschedule: {
    description: `${DISPLAY_NAME}: Reschedule a LinkedIn or IG Reel job using IST time ('YYYY-MM-DD HH:MM').`,
    input: { jobId: z.string().min(2).max(80), publishAtIST: z.string().min(8).max(40) },
    run: async (env, a) => rescheduleJob(env, a.jobId, a.publishAtIST),
  },
  ytlink_veto: {
    description: `${DISPLAY_NAME}: Stop/veto a scheduled LinkedIn or IG Reel job so it will not auto-publish.`,
    input: { jobId: z.string().min(2).max(80) },
    run: async (env, a) => vetoJob(env, a.jobId),
  },
  ytlink_pause: {
    description: `${DISPLAY_NAME}: Pause all autonomous publishing (sets ops.paused=true).`,
    input: {},
    run: async (env) => ops.setOps(env, { paused: true }),
  },
  ytlink_resume: {
    description: `${DISPLAY_NAME}: Resume autonomous publishing (sets ops.paused=false).`,
    input: {},
    run: async (env) => ops.setOps(env, { paused: false }),
  },
};
