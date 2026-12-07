#!/usr/bin/env node
// Local helper for Antigravity Daily X Blog automation (zero-cost browser posting between 09:00-10:30 IST).
// Usage:
//   node scripts/varta_x_blog.mjs --get
//   node scripts/varta_x_blog.mjs --mark-posted https://x.com/.../status/...

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as varta from '../worker/varta.mjs';
import * as samanvaya from '../worker/samanvaya.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CWD = path.resolve(__dirname, '..');
const WRANGLER = path.join(CWD, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const NS = 'dcd99cdbd0bb4404971f268068727af0';

function kvGetRaw(key) {
  try {
    return execFileSync(process.execPath, [WRANGLER, 'kv', 'key', 'get', key, '--namespace-id', NS, '--remote'], { cwd: CWD, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    return null;
  }
}

function kvPutRaw(key, val) {
  const tmp = path.join(CWD, '.wrangler', `tmp_xblog_${key.replace(/[^a-z0-9]/gi, '_')}.json`);
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  fs.writeFileSync(tmp, typeof val === 'string' ? val : JSON.stringify(val), 'utf8');
  execFileSync(process.execPath, [WRANGLER, 'kv', 'key', 'put', key, '--path', tmp, '--namespace-id', NS, '--remote'], { cwd: CWD, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try { fs.unlinkSync(tmp); } catch {}
}

function makeShimEnv() {
  const mem = new Map();
  for (const k of ['work', 'varta/recent_posts', 'samanvaya/index', `news:${varta.istDateStr()}`]) {
    const raw = kvGetRaw(k);
    if (raw !== null) mem.set(k, raw);
  }
  return {
    mem,
    env: {
      X_MODE: 'browser',
      NTS_KV: {
        async get(k, t) {
          if (!mem.has(k)) return null;
          return t === 'json' ? JSON.parse(mem.get(k)) : mem.get(k);
        },
        async put(k, v) {
          mem.set(k, typeof v === 'string' ? v : JSON.stringify(v));
        },
        async delete(k) {
          mem.delete(k);
        },
      },
    },
  };
}

const args = process.argv.slice(2);
const markIdx = args.indexOf('--mark-posted');
const dateStr = varta.istDateStr();
const newsKey = `news:${dateStr}`;
const { mem, env } = makeShimEnv();

if (markIdx >= 0) {
  const permalink = String(args[markIdx + 1] || '').trim();
  if (!/^https:\/\/(x|twitter)\.com\//i.test(permalink)) {
    console.error('Provide a valid https://x.com/... status URL after --mark-posted');
    process.exit(1);
  }
  const dayNews = (await env.NTS_KV.get(newsKey, 'json')) || { date: dateStr, items: [] };
  const preview = dayNews.xBlogPreview || { date: dateStr, format: 'thread_6', parts: [], text: '', sources: [] };
  const tweetId = (permalink.match(/status\/(\d+)/) || [])[1] || null;
  dayNews.xPost = {
    ...preview,
    permalink,
    tweetId,
    partsStatus: (preview.parts || ['1/6']).map((_, idx, arr) => ({ index: idx + 1, label: `${idx + 1}/${arr.length}`, status: 'published', url: idx === 0 ? permalink : null })),
    mode: 'browser',
    estimatedCostUsd: 0,
    postedAt: new Date().toISOString(),
  };
  await env.NTS_KV.put(newsKey, JSON.stringify(dayNews));
  const recent = (await env.NTS_KV.get('varta/recent_posts', 'json')) || [];
  if (preview.text) {
    recent.unshift({ text: preview.text, at: new Date().toISOString(), date: dateStr });
    await env.NTS_KV.put('varta/recent_posts', JSON.stringify(recent.slice(0, 20)));
    kvPutRaw('varta/recent_posts', mem.get('varta/recent_posts'));
  }
  await samanvaya.syncLiveStateToJobs(env);
  await samanvaya.appendLog(env, 'publish', `X Daily Blog posted via Antigravity Browser: ${permalink}`, { pipeline: 'x', jobId: `varta_${dateStr}`, permalink });
  kvPutRaw(newsKey, mem.get(newsKey));
  if (mem.has('samanvaya/index')) kvPutRaw('samanvaya/index', mem.get('samanvaya/index'));
  const vartaJobKey = `job:${dateStr}:x:varta_${dateStr}`;
  if (mem.has(vartaJobKey)) kvPutRaw(vartaJobKey, mem.get(vartaJobKey));
  const logKey = `log:${dateStr}`;
  if (mem.has(logKey)) kvPutRaw(logKey, mem.get(logKey));
  console.log(JSON.stringify({ status: 'MARKED_POSTED', date: dateStr, permalink, costUsd: 0 }, null, 2));
  process.exit(0);
}

let dayNews = await env.NTS_KV.get(newsKey, 'json');
if (dayNews?.xPost?.permalink) {
  console.log(JSON.stringify({ status: 'ALREADY_POSTED', date: dateStr, permalink: dayNews.xPost.permalink }, null, 2));
  process.exit(0);
}

if (!dayNews?.items?.length || !dayNews?.xBlogPreview?.parts?.length) {
  await varta.harvestNews(env, { batch: 'all', dateStr });
  await varta.writeAndPostDailyNews(env, { dateStr, dryRun: true });
  await samanvaya.syncLiveStateToJobs(env);
  dayNews = await env.NTS_KV.get(newsKey, 'json');
  kvPutRaw(newsKey, mem.get(newsKey));
  if (mem.has('samanvaya/index')) kvPutRaw('samanvaya/index', mem.get('samanvaya/index'));
}

console.log(JSON.stringify({
  status: 'READY_TO_POST',
  date: dateStr,
  format: dayNews.xBlogPreview?.format || 'thread_6',
  parts: dayNews.xBlogPreview?.parts || [],
  sources: dayNews.xBlogPreview?.sources || [],
  storyTitle: dayNews.xBlogPreview?.storyTitle || '',
  estimatedApiSavedUsd: dayNews.xBlogPreview?.estimatedCostUsd || 0.09,
}, null, 2));
