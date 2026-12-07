// Unit & integration tests for SAMANVAYA Orchestrator, Task 1 Cancellation, IG Login 7d refresh,
// VARTA News Clustering/Validation, X Single-Flight Refresh Lock, and One-Step-Per-Tick State Machine.

import test from 'node:test';
import assert from 'node:assert/strict';
import site from '../site.mjs';
import { TOOLS } from '../tools.mjs';
import * as samanvaya from '../samanvaya.mjs';
import * as varta from '../varta.mjs';
import * as twitter from '../twitter.mjs';
import * as igReels from '../ig-reels.mjs';
import * as hamsa from '../hamsa.mjs';
import * as store from '../store.mjs';

function makeKV() {
  const m = new Map();
  return {
    m,
    async get(k, t) {
      if (!m.has(k)) return null;
      return t === 'json' ? JSON.parse(m.get(k)) : m.get(k);
    },
    async put(k, v) {
      m.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    },
    async delete(k) {
      m.delete(k);
    },
  };
}

function makeEnv(extra = {}) {
  return {
    DEV_TOKEN: 'Nts@2026_test_token',
    GDRIVE_API_KEY: 'AIzaSyTestDriveKey1234567890123456',
    REELS_SIGNING_KEY: '0123456789abcdef0123456789abcdef',
    IG_ACCESS_TOKEN: 'IGAAtest_ig_token_1234567890abcdefghijklmnopqrstuvwxyz',
    IG_USER_ID: '17841420276355296',
    LI_ACCESS_TOKEN: 'AQV_test_linkedin_token_1234567890',
    TWITTER_CLIENT_ID: 'x_client_test_123',
    TWITTER_REFRESH_TOKEN: 'rt_initial_1',
    TELEGRAM_BOT_TOKEN: '123456789:ABCDEFGH_test_bot_token_12345',
    TELEGRAM_CHAT_ID: '999999',
    NTS_KV: makeKV(),
    ASSETS: { fetch: () => new Response('spa') },
    ...extra,
  };
}

test('SAMANVAYA: all 7 samanvaya_* MCP tools are registered without approval gates', async () => {
  const names = [
    'samanvaya_status',
    'samanvaya_run',
    'samanvaya_pause',
    'samanvaya_resume',
    'samanvaya_cancel',
    'samanvaya_calendar',
    'samanvaya_proof',
  ];
  for (const n of names) {
    assert.ok(TOOLS[n], `Missing MCP tool ${n}`);
    assert.ok(!TOOLS[n].sensitive, `${n} must be 100% automated (not sensitive)`);
  }

  // Verify over /mcp Streamable HTTP
  const env = makeEnv();
  const r = await site.fetch(
    new Request('https://nts.test/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${env.DEV_TOKEN}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'samanvaya_pause', arguments: { channel: 'linkedin' } },
      }),
    }),
    env,
    {}
  );
  const d = await r.json();
  assert.equal(d.result.structuredContent.approvalRequired, undefined);
  assert.equal(d.result.structuredContent.pauses.linkedin, true);
});

test('SAMANVAYA Task 1: cancelOldLinkedIn pauses LinkedIn & cancels work, ytlink, quiz, and samanvaya LinkedIn items without deleting history', async () => {
  const env = makeEnv();
  await env.NTS_KV.put(
    'work',
    JSON.stringify({
      items: [
        { id: 'w_1', channel: 'LinkedIn', status: 'waiting', title: 'Draft 1' },
        { id: 'w_2', channel: 'LinkedIn', status: 'ready', postedUrl: 'https://linkedin.com/feed/1', title: 'Already posted' },
        { id: 'w_3', channel: 'Instagram', status: 'waiting', title: 'IG draft' },
      ],
    })
  );
  await env.NTS_KV.put(
    'ytlink/jobs',
    JSON.stringify([
      { id: 'ytl_1', kind: 'li_story', status: 'published', permalink: 'https://linkedin.com/1' },
      { id: 'ytl_2', kind: 'li_interview', status: 'queued' },
    ])
  );
  await env.NTS_KV.put(
    'quiz/state',
    JSON.stringify({
      posts: [{ id: 'qp_1', publishing_status: 'scheduled' }, { id: 'qp_2', publishing_status: 'published' }],
    })
  );
  await samanvaya.putJob(env, { id: 'li_job_old', istDate: '2026-12-07', pipeline: 'linkedin', channel: 'linkedin', title: 'Old LI', state: 'SCHEDULED' });

  const res = await samanvaya.cancelOldLinkedIn(env);
  assert.equal(res.pauseLinkedin, true);
  assert.equal(res.cancelledCount, 4); // w_1, ytl_2, qp_1, li_job_old
  assert.equal(await env.NTS_KV.get('pause:linkedin'), 'true');

  // History retained (not deleted)
  const workAfter = await env.NTS_KV.get('work', 'json');
  assert.equal(workAfter.items.length, 3);
  assert.equal(workAfter.items.find((x) => x.id === 'w_1').status, 'cancelled');
  assert.equal(workAfter.items.find((x) => x.id === 'w_2').status, 'ready');
});

test('SAMANVAYA State Machine: strictly advances 1 step per tick, checks pause flags, and enforces permalink proof', async () => {
  const env = makeEnv();
  await env.NTS_KV.put('ig/meta', JSON.stringify({ id: '17841420276355296', refreshedAt: new Date().toISOString() }));
  await env.NTS_KV.put('ig_reels/queue', JSON.stringify([
    { id: 'r_sm', order: 1, title: 'SM Short', youtubeId: 'v_sm', driveFileId: 'drv_sm', coverFileId: 'cov_sm', caption: 'Valid caption #ai', publishAtUTC: new Date(Date.now() - 60_000).toISOString(), status: 'queued' },
  ]));

  const mockFetch = async (u) => {
    const s = String(u);
    if (s.includes('googleapis.com/drive/v3/files?')) {
      return new Response(JSON.stringify({ files: [{ id: 'drv_sm', name: 'NTS011_sm-short.mp4', createdTime: new Date().toISOString() }] }));
    }
    if (s.includes('graph.instagram.com/17841420276355296/media_publish')) return new Response(JSON.stringify({ id: 'med_1' }));
    if (s.includes('graph.instagram.com/17841420276355296/media')) return new Response(JSON.stringify({ id: 'cont_1' }));
    if (s.includes('fields=status_code')) return new Response(JSON.stringify({ status_code: 'FINISHED' }));
    if (s.includes('fields=permalink')) return new Response(JSON.stringify({ permalink: 'https://www.instagram.com/reel/Proof1/' }));
    if (s.includes('api.telegram.org')) return new Response(JSON.stringify({ ok: true }));
    throw new Error('Unexpected fetch: ' + s);
  };

  let job = await samanvaya.putJob(env, {
    id: 'r_sm',
    istDate: '2026-12-07',
    pipeline: 'ig',
    channel: 'instagram',
    title: 'SM Short',
    videoId: 'v_sm',
    description: '#NTS011',
    state: 'DETECTED',
  });

  // Tick 1: DETECTED -> FETCHED
  let step = await samanvaya.advanceJobOneStep(env, job.key, 'https://nts.test', mockFetch);
  assert.equal(step.job.state, 'FETCHED');

  // Tick 2: FETCHED -> UNDERSTOOD
  step = await samanvaya.advanceJobOneStep(env, job.key, 'https://nts.test', mockFetch);
  assert.equal(step.job.state, 'UNDERSTOOD');

  // Tick 3: UNDERSTOOD -> CAPTIONED
  step = await samanvaya.advanceJobOneStep(env, job.key, 'https://nts.test', mockFetch);
  assert.equal(step.job.state, 'CAPTIONED');

  // Tick 4: CAPTIONED -> SCHEDULED
  step = await samanvaya.advanceJobOneStep(env, job.key, 'https://nts.test', mockFetch);
  assert.equal(step.job.state, 'SCHEDULED');

  // Pause flag stops publish step right before calling API
  await samanvaya.setChannelPaused(env, 'instagram', true);
  step = await samanvaya.advanceJobOneStep(env, job.key, 'https://nts.test', mockFetch);
  assert.equal(step.skipped, true);
  assert.equal(step.reason, 'pause:instagram');

  // Resume & publish -> PUBLISHED -> VERIFIED with proof
  await samanvaya.setChannelPaused(env, 'instagram', false);
  // Make publishAtUTC due now
  const cur = await samanvaya.getJob(env, job.key);
  await samanvaya.putJob(env, { ...cur, publishAtUTC: new Date(Date.now() - 10_000).toISOString() });

  step = await samanvaya.advanceJobOneStep(env, job.key, 'https://nts.test', mockFetch);
  assert.equal(step.job.state, 'PUBLISHED');
  assert.equal(step.job.permalink, 'https://www.instagram.com/reel/Proof1/');

  step = await samanvaya.advanceJobOneStep(env, job.key, 'https://nts.test', mockFetch);
  assert.equal(step.job.state, 'VERIFIED');
  const proof = await samanvaya.getProof(env, 'r_sm');
  assert.equal(proof.permalink, 'https://www.instagram.com/reel/Proof1/');
});

test('Task 2 IG Login: auto-detects IGAA -> graph.instagram.com and alerts Telegram ONLY if 7-day refresh fails', async () => {
  const env = makeEnv();
  await store.saveSetting(env, { name: 'IG_ACCESS_TOKEN', value: 'IGAAtest_new_token_1234567890abcdefghijklmnopqrstuvwxyz' });
  const meta = await env.NTS_KV.get('ig/meta', 'json');
  assert.equal(meta.mode, 'ig');
  assert.equal(meta.host, 'https://graph.instagram.com');

  // Make token >7d old
  await env.NTS_KV.put('ig/meta', JSON.stringify({ ...meta, refreshedAt: new Date(Date.now() - 8 * 86400_000).toISOString() }));
  const alerts = [];
  const failFetch = async (u, init) => {
    const s = String(u);
    if (s.includes('api.telegram.org')) {
      alerts.push(JSON.parse(init.body).text);
      return new Response(JSON.stringify({ ok: true }));
    }
    return new Response(JSON.stringify({ error: { message: 'Token expired' } }), { status: 400 });
  };
  await assert.rejects(() => igReels.refreshTokenIfDue(env, failFetch), /refresh failed/i);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /Refresh Failed/i);
});

test('Task 3 IG Queue shift: missed #01 before 22:00 IST with live token schedules now; otherwise shifts queue by 1 Mon-Thu slot', async () => {
  const env = makeEnv();
  await igReels.seedApprovedTen(env);
  // 2026-12-07 20:45 IST (15:15 UTC): live token -> reel_01 scheduled immediately
  const before22 = Date.parse('2026-12-07T15:15:00Z');
  const liveShift = await igReels.rescheduleMissedAndShiftQueue(env, { igLive: true, nowMs: before22 });
  assert.equal(liveShift.queue[0].id, 'reel_01');
  assert.equal(Date.parse(liveShift.queue[0].publishAtUTC), before22);

  // Without live token -> shifts #01 to Tue 08 Dec 19:35 IST (2026-12-08T14:05:00Z)
  const offlineShift = await igReels.rescheduleMissedAndShiftQueue(env, { igLive: false, nowMs: before22 });
  assert.equal(offlineShift.queue[0].publishAtUTC, '2026-12-08T14:05:00Z');
  assert.equal(offlineShift.queue[1].publishAtUTC, '2026-12-09T15:05:00Z'); // SQL at 20:35 IST
});

test('Task 7 X OAuth single-flight refresh lock prevents concurrent refresh token clobbering', async () => {
  const env = makeEnv({ TWITTER_REFRESH_TOKEN: undefined });
  await store.saveSetting(env, { name: 'TWITTER_REFRESH_TOKEN', value: 'rt_initial_token_1234567890' });
  await env.NTS_KV.put('x/oauth/meta', JSON.stringify({ id: 'u1', username: 'NTS_Nikhil', exp: Date.now() - 1000 }));
  let calls = 0;
  const at1 = 'at_rotated_access_token_123456';
  const rt1 = 'rt_rotated_refresh_token_12345';
  const mockFetch = async (u) => {
    if (String(u).includes('/2/oauth2/token')) {
      calls++;
      await new Promise((r) => setTimeout(r, 30));
      return new Response(JSON.stringify({ access_token: at1, refresh_token: rt1, expires_in: 7200 }));
    }
    throw new Error('unexpected');
  };

  const [t1, t2] = await Promise.all([twitter.refreshAccessToken(env, mockFetch), twitter.refreshAccessToken(env, mockFetch)]);
  assert.equal(calls, 1);
  assert.equal(t1, at1);
  assert.equal(t2, at1);
  const merged = await store.withSettings(env);
  assert.equal(merged.TWITTER_REFRESH_TOKEN, rt1);
});

test('Task 7 VARTA News: clusters by canonical URL & Jaccard >= 0.6, enforces <=3/topic & >=2 India, and strictly validates X draft', async () => {
  const now = Date.now();
  const articles = [
    { title: 'Anthropic launches Claude developer skills for enterprise teams', url: 'https://techcrunch.com/2026/12/07/claude-skills/?utm_source=x', source: 'TechCrunch', authority: 1.3, topic: 'ai', publishedAt: new Date(now - 3600_000).toISOString() },
    { title: 'Anthropic launches Claude developer skills for enterprise teams', url: 'https://theverge.com/2026/claude-skills', source: 'The Verge', authority: 1.2, topic: 'ai', publishedAt: new Date(now - 7200_000).toISOString() },
    { title: 'Bengaluru SaaS startups raise funding to scale AI SQL copilots in India', url: 'https://inc42.com/buzz/bengaluru-saas-ai', source: 'Inc42', authority: 1.2, indiaRelevant: true, publishedAt: new Date(now - 3600_000).toISOString() },
    { title: 'Hiring rebound for Indian data analysts proficient in PostgreSQL', url: 'https://economictimes.indiatimes.com/tech/sql-hiring', source: 'Economic Times Tech', authority: 1.25, indiaRelevant: true, publishedAt: new Date(now - 5400_000).toISOString() },
  ];
  const ranked = varta.clusterAndRankNews(articles, now);
  assert.equal(ranked.length, 3); // 2 Anthropic stories clustered into 1
  assert.equal(ranked[0].distinctSources, 2);
  assert.ok(ranked.filter((r) => r.indiaRelevant).length >= 2);

  // Validators: forbid URLs, banned words, invented stats, >2 emojis, >2 hashtags
  const cluster = { title: 'Bengaluru SaaS startups grow 40% hiring data engineers', summary: 'Report shows hiring growth in India.', source: 'Inc42' };
  assert.equal(varta.validateXNewsDraft('Great read https://inc42.com #AI', cluster).ok, false);
  assert.equal(varta.validateXNewsDraft("In today's fast-paced world startups grow (via Inc42). #AI", cluster).ok, false);
  assert.equal(varta.validateXNewsDraft('This is a game-changer for startups (via Inc42). #AI', cluster).ok, false);
  assert.equal(varta.validateXNewsDraft('Bengaluru startups 🚀🔥🎯 grow 40% (via Inc42). #AI', cluster).ok, false);
  assert.equal(varta.validateXNewsDraft('Hiring jumped 99% across firms (via Inc42). #AI', cluster).ok, false); // 99 not in inputs
  assert.equal(varta.validateXNewsDraft('Bengaluru startups see 40% growth hiring engineers (via Inc42). Practical skills beat hype—are you hiring? #AI #IndiaTech', cluster).ok, true);
});

test('Task 7 Update X Blog: thread splitter (<=270 chars, no mid-word breaks), Premium detection, and partial-failure cleanup', async () => {
  // 1. Thread splitter: strictly <= 270 chars, numbered 1/6..6/6, never breaks words
  const longSec = 'engineering workflow automation reliability accountability benchmarking '.repeat(6).trim();
  const thread = varta.splitBlogToThread([longSec, 'What happened via Reuters', 'Why Indian builders care', 'My take with reason', '• Item A (via Inc42)\n• Item B (via BBC)', 'Your move? #AI #Startups'], 6);
  assert.equal(thread.length, 6);
  thread.forEach((p, idx) => {
    assert.ok(p.length <= 270, `Part ${idx + 1} too long: ${p.length}`);
    assert.ok(p.startsWith(`${idx + 1}/6\n`), `Missing numbering ${idx + 1}/6`);
  });
  // Verify no truncated mid-word cut before ellipsis
  const body1 = thread[0].split('\n')[1];
  if (body1.endsWith('…')) {
    const lastWordBeforeEllipsis = body1.slice(0, -1).split(' ').pop();
    assert.ok(['engineering', 'workflow', 'automation', 'reliability', 'accountability', 'benchmarking'].includes(lastWordBeforeEllipsis), `Unexpected mid-word break: ${lastWordBeforeEllipsis}`);
  }

  // 2. Premium subscription_type branch -> long_post vs Free -> thread_6
  const env = makeEnv({ TWITTER_ACCESS_TOKEN: 'at_live_test_token_1234567890' });
  await env.NTS_KV.put('x/oauth/meta', JSON.stringify({ id: 'u1', username: 'NTS_Nikhil', exp: Date.now() + 3600_000 }));
  const subPrem = await twitter.detectSubscriptionFormat(env, async () => new Response(JSON.stringify({ data: { username: 'NTS_Nikhil', subscription_type: 'PremiumPlus' } })));
  assert.equal(subPrem.format, 'long_post');
  const subFree = await twitter.detectSubscriptionFormat(env, async () => new Response(JSON.stringify({ data: { username: 'NTS_Nikhil', subscription_type: 'None' } })));
  assert.equal(subFree.format, 'thread_6');

  // 3. Partial-failure cleanup: retry once, stop thread, delete posted tweets if < 3 succeeded
  const postedIds = [];
  const deletedIds = [];
  let failAttempts = 0;
  const mockThreadFetch = async (u, init = {}) => {
    const url = String(u);
    if (init.method === 'DELETE') {
      deletedIds.push(url.split('/').pop());
      return new Response(JSON.stringify({ data: { deleted: true } }));
    }
    if (url.endsWith('/2/tweets') && init.method === 'POST') {
      const body = JSON.parse(init.body);
      if (body.text.startsWith('3/6')) {
        failAttempts++;
        return new Response(JSON.stringify({ detail: 'Rate limit test error' }), { status: 429 });
      }
      const id = `tw_${postedIds.length + 1}`;
      postedIds.push(id);
      return new Response(JSON.stringify({ data: { id, text: body.text } }));
    }
    throw new Error('Unexpected ' + url);
  };

  await assert.rejects(
    () => twitter.publishThread(env, { parts: ['1/6 a', '2/6 b', '3/6 c', '4/6 d', '5/6 e', '6/6 f'], forbidUrls: true }, mockThreadFetch),
    /2 partial posts deleted/i
  );
  assert.equal(failAttempts, 2); // retried part 3/6 once
  assert.deepEqual(deletedIds, ['tw_1', 'tw_2']); // cleaned up <3 partial posts
});

test('Task 4B MAYA IG caption forbids YouTube links and #shorts', () => {
  assert.throws(() => igReels.validateCaption('Check https://youtube.com/shorts/abc #sql', { strict: true }), /YouTube links/i);
  assert.throws(() => igReels.validateCaption('Great tip #shorts #sql', { strict: true }), /#shorts/i);
  const generated = hamsa.draftIgCaptionFromBrief({
    topic: 'SQL Anti Join',
    hooks: ['Never use NOT IN with NULL values in SQL'],
    hinglish_line: 'Interview mein yeh galti mat karna.',
    key_steps: ['Use NOT EXISTS', 'Test NULL cases'],
    keywords: ['sql', 'shorts', 'dataanalyst'],
  });
  assert.doesNotMatch(generated, /#shorts\b|youtube\.com|youtu\.be/i);
});
