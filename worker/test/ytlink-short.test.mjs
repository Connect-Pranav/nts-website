// Unit tests for MCP YT/Link Short (ytlink-short.mjs, hamsa.mjs, linkedin-video.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as ytlink from '../ytlink-short.mjs';
import * as hamsa from '../hamsa.mjs';
import * as liVideo from '../linkedin-video.mjs';
import * as ops from '../ops.mjs';
import { TOOLS } from '../tools.mjs';
import site from '../site.mjs';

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
    LI_ACCESS_TOKEN: 'AQV_test_linkedin_token_1234567890',
    IG_ACCESS_TOKEN: 'IGAAtest_ig_token_1234567890abcdefghijklmnopqrstuvwxyz',
    NTS_KV: makeKV(),
    ASSETS: { fetch: () => new Response('spa') },
    ...extra,
  };
}

test('MCP YT/Link Short: all ytlink_* tools are registered in TOOLS via SHORTS_MCP_TOOLS', () => {
  const names = [
    'ytlink_status',
    'ytlink_scan_now',
    'ytlink_get_calendar',
    'ytlink_get_brief',
    'ytlink_regenerate_brief',
    'ytlink_draft_linkedin',
    'ytlink_publish_now',
    'ytlink_reschedule',
    'ytlink_veto',
    'ytlink_pause',
    'ytlink_resume',
  ];
  for (const n of names) {
    assert.ok(TOOLS[n], `Missing MCP tool ${n}`);
    assert.equal(typeof TOOLS[n].run, 'function');
  }
});

test('MCP YT/Link Short: IST <-> UTC scheduler slot math & collision avoidance', () => {
  // Parse explicit IST into UTC
  assert.equal(ytlink.parseISTToUTC('2026-12-10 08:30'), '2026-12-10T03:00:00Z');
  assert.equal(ytlink.parseISTToUTC('2026-12-07 19:35'), '2026-12-07T14:05:00Z');

  // Mon 2026-12-07 10:00 UTC (15:30 IST) -> IG Claude AI goes Mon 19:35 IST (14:05 UTC)
  const monMorningUtc = Date.parse('2026-12-07T10:00:00Z');
  const ig1 = ytlink.nextFreeInstagramSlot('claude_ai', [], monMorningUtc);
  assert.equal(ig1, '2026-12-07T14:05:00Z');

  // If Mon is taken, SQL skips to Tue 20:35 IST (15:05 UTC)
  const ig2 = ytlink.nextFreeInstagramSlot('sql', [{ publishAtUTC: ig1, status: 'queued' }], monMorningUtc);
  assert.equal(ig2, '2026-12-08T15:05:00Z');

  // LinkedIn Video: next Wed 08:30 IST (2026-12-09 03:00 UTC), overflow to Sat 10:00 IST (2026-12-12 04:30 UTC)
  const lv1 = ytlink.nextFreeLinkedInVideoSlot([], monMorningUtc);
  assert.equal(lv1, '2026-12-09T03:00:00Z');
  const lv2 = ytlink.nextFreeLinkedInVideoSlot([{ kind: 'li_video', publishAtUTC: lv1, status: 'queued' }], monMorningUtc);
  assert.equal(lv2, '2026-12-12T04:30:00Z');

  // LinkedIn Text: Mon 09:00 IST (story) -> next Mon 2026-12-14 03:30 UTC; Thu 19:00 IST (interview) -> 2026-12-10 13:30 UTC
  const ls1 = ytlink.nextFreeLinkedInTextSlot('li_story', [], monMorningUtc);
  assert.equal(ls1, '2026-12-14T03:30:00Z');
  const li1 = ytlink.nextFreeLinkedInTextSlot('li_interview', [], monMorningUtc);
  assert.equal(li1, '2026-12-10T13:30:00Z');
});

test('MCP YT/Link Short: Drive matching via #NTSxxx tag and normalized title similarity + 72h', () => {
  const files = [
    { id: 'f_tag', name: 'NTS042_sql-window-rank.mp4', createdTime: '2026-12-01T10:00:00Z' },
    { id: 'f_sim', name: 'Window Functions SQL Ranking Trick.mp4', createdTime: '2026-12-05T12:00:00Z' },
    { id: 'f_old', name: 'Window Functions SQL Ranking Trick.mp4', createdTime: '2026-11-20T12:00:00Z' },
  ];

  const byTag = ytlink.matchShortToDriveFile(
    { videoId: 'x1', title: 'Anything', description: 'Learn rank #NTS042 today', publishedAt: '2026-12-05T10:00:00Z' },
    files
  );
  assert.equal(byTag?.file.id, 'f_tag');

  const bySim = ytlink.matchShortToDriveFile(
    { videoId: 'x2', title: 'SQL Window Ranking Trick Explained', description: 'No code tag', publishedAt: '2026-12-05T10:00:00Z' },
    files.slice(1)
  );
  assert.equal(bySim?.file.id, 'f_sim');
});

test('MCP YT/Link Short: detection seeds 10 existing Shorts and fans out only matched new Shorts', async () => {
  const env = makeEnv();
  const mockFetch = async (u) => {
    const s = String(u);
    if (s.includes('playlistItems')) {
      return new Response(JSON.stringify({
        items: [
          // Existing seeded Short -> should NOT re-fan-out
          { snippet: { title: 'Anthropic: Stop Building AI Agents', description: '', publishedAt: '2026-11-23T00:00:00Z' }, contentDetails: { videoId: 'vQb105ZeyS0' } },
          // Brand new Short #NTS042
          { snippet: { title: 'SQL Window RANK vs DENSE_RANK', description: 'Master ranking #NTS042', publishedAt: '2026-12-05T10:00:00Z' }, contentDetails: { videoId: 'NEW_VID_042' } },
        ],
      }));
    }
    if (s.includes('drive/v3/files')) {
      return new Response(JSON.stringify({
        files: [{ id: 'drv_042', name: 'NTS042_sql-window-rank.mp4', size: '5000000', createdTime: '2026-12-05T09:00:00Z', mimeType: 'video/mp4' }],
      }));
    }
    throw new Error('Unexpected fetch: ' + s);
  };

  const scan = await ytlink.scanNow(env, mockFetch);
  assert.equal(scan.totalKnown, 11);
  assert.deepEqual(scan.newlyDetected, ['NEW_VID_042']);
  assert.equal(scan.fannedOut.length, 1);
  assert.equal(scan.fannedOut[0].matchVia, 'tag:NTS042');
  assert.equal(scan.fannedOut[0].igQueued, true);
  assert.equal(scan.fannedOut[0].liJobs, 3); // li_video + li_story + li_interview
});

test('HAMSA & MAYA: validates hook length, single Hinglish line, max 3 hashtags, no links/markdown/invented numbers', () => {
  const brief = {
    videoId: 'v1',
    topic: 'SQL Deduplication',
    category: 'sql',
    key_steps: ['ROW_NUMBER() OVER (PARTITION BY device ORDER BY ts DESC)', 'Filter rn = 1'],
    common_mistake: 'Missing tie-breaker',
    interview_question: 'How do you dedupe?',
    worked_answer: 'SELECT * FROM t WHERE rn = 1',
    hooks: ['Stop losing interview points on duplicate rows.'],
    hinglish_line: 'Interview mein yeh pattern har baar aata hai.',
    keywords: ['sql', 'sqlinterview', 'dataanalytics'],
  };

  const good = `Stop losing interview points on duplicate rows.\n\nUse ROW_NUMBER() OVER (PARTITION BY device ORDER BY ts DESC).\n\nInterview mein yeh pattern har baar aata hai.\n\nWhat tie-breaker column do you pick in production?\n\nFull Short on YouTube: @NikhilsTechStudio\n#sql #sqlinterview #dataanalytics`;
  assert.equal(hamsa.validateMayaPost(good, brief).ok, true);

  const tooManyTags = good + ' #extra';
  assert.equal(hamsa.validateMayaPost(tooManyTags, brief).ok, false);

  const hasUrl = good.replace('Full Short on YouTube: @NikhilsTechStudio', 'https://youtube.com/@NikhilsTechStudio');
  assert.equal(hamsa.validateMayaPost(hasUrl, brief).ok, false);

  const inventedNum = good.replace('duplicate rows.', 'duplicate rows with 99% accuracy.');
  assert.equal(hamsa.validateMayaPost(inventedNum, brief).ok, false);
});

test('LinkedIn Video Chunk Machine: init, max 10 parts/tick resume, ETag order, expiry restart, finalize, publish', async () => {
  const env = makeEnv();
  await env.NTS_KV.put('li/oauth/meta', JSON.stringify({ sub: 'member_123', name: 'Nikhil', exp: Date.now() + 30 * 86400_000 }));

  // Test 12 parts (> MAX_PARTS_PER_TICK=10) so it requires 2 upload ticks + 1 finalize tick + 1 publish tick
  const instructions = Array.from({ length: 12 }, (_, i) => ({
    uploadUrl: `https://li.upload/part/${i}`,
    firstByte: i * 100,
    lastByte: (i + 1) * 100 - 1,
  }));

  const calls = { putOrder: [], finalizedParts: null, postPayload: null, headersSeen: null };
  const mockFetch = async (u, init = {}) => {
    const s = String(u);
    if (s.includes('fields=size')) {
      return new Response(JSON.stringify({ size: '1200', name: 'video.mp4', mimeType: 'video/mp4' }));
    }
    if (s.includes('action=initializeUpload')) {
      calls.headersSeen = init.headers;
      return new Response(JSON.stringify({
        value: {
          video: 'urn:li:video:v_123',
          uploadToken: 'tok_abc',
          uploadInstructions: instructions,
          uploadUrlsExpireAt: Date.now() + 3600_000,
        },
      }));
    }
    if (s.startsWith('https://li.upload/part/')) {
      const idx = s.split('/').pop();
      calls.putOrder.push(Number(idx));
      return new Response('', { status: 200, headers: { ETag: `"etag-${idx}"` } });
    }
    if (s.includes('drive/v3/files/')) {
      return new Response(new Uint8Array(100), { status: 206 });
    }
    if (s.includes('action=finalizeUpload')) {
      const b = JSON.parse(init.body);
      calls.finalizedParts = b.finalizeUploadRequest.uploadedPartIds;
      return new Response('{}', { status: 200 });
    }
    if (s.includes('/rest/videos/urn%3Ali%3Avideo%3Av_123')) {
      return new Response(JSON.stringify({ status: 'AVAILABLE' }));
    }
    if (s.includes('/rest/posts')) {
      calls.postPayload = JSON.parse(init.body);
      return new Response('', { status: 201, headers: { 'x-restli-id': 'urn:li:share:777' } });
    }
    throw new Error('Unexpected fetch: ' + s);
  };

  let job = { id: 'ytl_vid_1', kind: 'li_video', title: 'Test Video', text: 'Caption here', driveFileId: 'drv_12', uploadState: null };

  // Tick 1: initialize
  const t1 = await liVideo.advanceVideoJob(env, job, mockFetch);
  assert.equal(t1.phase, 'initialized');
  assert.equal(calls.headersSeen['linkedin-version'], '202611');
  assert.equal(calls.headersSeen['x-restli-protocol-version'], '2.0.0');

  // Tick 2: uploads first 10 parts (0..9)
  job = { ...job, ...t1 };
  const t2 = await liVideo.advanceVideoJob(env, job, mockFetch);
  assert.equal(t2.uploadState.nextPart, 10);
  assert.equal(t2.uploadState.etags.length, 10);

  // Check expiry restart: if expiresAt is in the past before finalization -> re-initializes
  const expiredJob = { ...job, uploadState: { ...t2.uploadState, expiresAt: Date.now() - 1000 } };
  const tExp = await liVideo.advanceVideoJob(env, expiredJob, mockFetch);
  assert.equal(tExp.phase, 'initialized');
  assert.equal(tExp.uploadState.nextPart, 0);

  // Tick 3 (resuming t2 without expiry): uploads parts 10..11 and finalizes on tick 4
  const t3 = await liVideo.advanceVideoJob(env, { ...job, ...t2 }, mockFetch);
  assert.equal(t3.status, 'finalized');
  assert.deepEqual(calls.putOrder, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.equal(calls.finalizedParts.length, 12);
  assert.equal(calls.finalizedParts[11], '"etag-11"');

  // Tick 4: polls AVAILABLE -> publishes /rest/posts
  const t4 = await liVideo.advanceVideoJob(env, { ...job, ...t3 }, mockFetch);
  assert.equal(t4.status, 'published');
  assert.equal(t4.permalink, 'https://www.linkedin.com/feed/update/urn:li:share:777/');
  assert.equal(calls.postPayload.content.media.id, 'urn:li:video:v_123');
});

test('MCP YT/Link Short: veto, Telegram /veto webhook, and ops pause skip', async () => {
  const env = makeEnv({ TELEGRAM_BOT_TOKEN: '12345:ABCDEF', TELEGRAM_CHAT_ID: '111' });
  await ytlink.saveJobs(env, [
    { id: 'ytl_stop_1', kind: 'li_story', videoId: 'v1', title: 'Stoppable', status: 'queued', publishAtUTC: new Date(Date.now() - 60_000).toISOString(), text: 'hi' },
  ]);

  // Pause skips job runner
  await ops.setOps(env, { paused: true });
  const pausedRun = await ytlink.runJobRunner(env);
  assert.deepEqual(pausedRun, { skipped: true, reason: 'ops_paused' });

  // Resume then veto via Telegram webhook
  await ops.setOps(env, { paused: false });
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, result: { message_id: 2 } }));
  try {
    const wh = await site.fetch(
      new Request('https://nts.test/api/telegram/webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: { from: { id: 111 }, text: '/veto ytl_stop_1' } }),
      }),
      env,
      {}
    );
    const body = await wh.json();
    assert.equal(body.vetoed, 'ytl_stop_1');
  } finally {
    globalThis.fetch = origFetch;
  }

  // Vetoed job is skipped by job runner
  const idleRun = await ytlink.runJobRunner(env);
  assert.deepEqual(idleRun, { idle: true });
});
