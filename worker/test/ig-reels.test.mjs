// Unit tests for IG Reels Autopilot (worker/ig-reels.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import site from '../site.mjs';
import * as igReels from '../ig-reels.mjs';
import * as ops from '../ops.mjs';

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
    REELS_SIGNING_KEY: '0123456789abcdef0123456789abcdef',
    GDRIVE_API_KEY: 'AIzaSyTestDriveKey1234567890123456',
    IG_ACCESS_TOKEN: 'IGAAtesttoken1234567890abcdefghijklmnopqrstuvwxyz',
    IG_USER_ID: '17841420276355296',
    NTS_KV: makeKV(),
    ASSETS: { fetch: () => new Response('spa') },
    ...extra,
  };
}

test('IG Reels: HMAC-SHA256 signPayload & verifySignature handle valid, tampered, and expired tokens', async () => {
  const secret = '0123456789abcdef0123456789abcdef';
  const now = 1_800_000_000;
  const exp = now + 3600;
  const sig = await igReels.signPayload(secret, 'reel_01', exp);

  const ok = await igReels.verifySignature(secret, 'reel_01', String(exp), sig, now);
  assert.equal(ok.ok, true);

  const tamperedId = await igReels.verifySignature(secret, 'reel_02', String(exp), sig, now);
  assert.equal(tamperedId.ok, false);

  const tamperedSig = await igReels.verifySignature(secret, 'reel_01', String(exp), 'a'.repeat(64), now);
  assert.equal(tamperedSig.ok, false);

  const expired = await igReels.verifySignature(secret, 'reel_01', String(now - 5), await igReels.signPayload(secret, 'reel_01', now - 5), now);
  assert.equal(expired.ok, false);
});

test('IG Reels: caption enforces <= 2200 chars and <= 5 hashtags', async () => {
  const env = makeEnv();
  await assert.rejects(
    () =>
      igReels.addItem(env, {
        title: 'Too many tags',
        youtubeId: 'abc123',
        driveFileId: 'drive12345',
        coverFileId: 'cov12345',
        caption: 'Hello world #a #b #c #d #e #f',
        publishAtUTC: '2026-12-07T14:05:00Z',
      }),
    /maximum 5 allowed/i
  );

  await assert.rejects(
    () =>
      igReels.addItem(env, {
        title: 'Too long',
        youtubeId: 'abc124',
        driveFileId: 'drive12345',
        coverFileId: 'cov12345',
        caption: 'x'.repeat(2201) + ' #one',
        publishAtUTC: '2026-12-07T14:05:00Z',
      }),
    /2200/i
  );

  const valid = await igReels.addItem(env, {
    id: 'reel_01',
    order: 1,
    title: 'Valid Reel',
    youtubeId: 'vQb105ZeyS0',
    driveFileId: 'drv_01',
    coverFileId: 'cov_01',
    caption: 'Valid caption #one #two #three #four #five',
    publishAtUTC: '2026-12-07T14:05:00Z',
  });
  assert.equal(valid.status, 'queued');
});

test('IG Reels: streaming proxy verifies HMAC and streams Drive response with Range support', async () => {
  const env = makeEnv();
  await igReels.addItem(env, {
    id: 'reel_01',
    order: 1,
    title: 'Proxy Test',
    youtubeId: 'vQb105ZeyS0',
    driveFileId: 'drv_video_123',
    coverFileId: 'drv_cover_123',
    caption: 'Great caption #ai',
    publishAtUTC: '2026-12-07T14:05:00Z',
  });

  const exp = Math.floor(Date.now() / 1000) + 3600;
  const sig = await igReels.signPayload(env.REELS_SIGNING_KEY, 'reel_01', exp);
  const proxyUrl = new URL(`https://nts.test/api/public/reel/reel_01.mp4?exp=${exp}&sig=${sig}`);

  const calls = [];
  const mockFetch = async (u, init) => {
    calls.push({ url: String(u), method: init.method, headers: init.headers });
    return new Response(new Uint8Array([0, 1, 2, 3]), {
      status: 206,
      headers: {
        'content-length': '4',
        'content-range': 'bytes 0-3/100',
      },
    });
  };

  const res = await igReels.handleProxy(env, new Request(proxyUrl.toString(), { headers: { Range: 'bytes=0-3' } }), proxyUrl, 'video', 'reel_01', mockFetch);
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('content-type'), 'video/mp4');
  assert.equal(res.headers.get('accept-ranges'), 'bytes');
  assert.equal(res.headers.get('content-range'), 'bytes 0-3/100');
  assert.equal(calls[0].headers.Range, 'bytes=0-3');
  assert.ok(calls[0].url.includes('drv_video_123?alt=media&key=AIzaSy'));

  // Bad signature returns 403
  const badUrl = new URL(`https://nts.test/api/public/reel/reel_01.mp4?exp=${exp}&sig=${'0'.repeat(64)}`);
  const badRes = await igReels.handleProxy(env, new Request(badUrl.toString()), badUrl, 'video', 'reel_01', mockFetch);
  assert.equal(badRes.status, 403);
});

test('IG Reels: stage -> publish state machine (FINISHED, IN_PROGRESS, ERROR retry once -> failed)', async () => {
  const env = makeEnv({ TELEGRAM_BOT_TOKEN: '123456789:ABCDEFGH', TELEGRAM_CHAT_ID: '999999' });
  await igReels.addItem(env, {
    id: 'reel_sm',
    order: 1,
    title: 'State Machine Reel',
    youtubeId: 'vQb105ZeyS0',
    driveFileId: 'drv_01',
    coverFileId: 'cov_01',
    caption: 'Test #ai',
    publishAtUTC: '2026-12-07T14:05:00Z',
  });

  const graphCalls = [];
  const telegramMsgs = [];
  let containerStatus = 'IN_PROGRESS';
  let containerSeq = 100;

  const mockFetch = async (u, init = {}) => {
    const s = String(u);
    if (s.includes('api.telegram.org')) {
      telegramMsgs.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }));
    }
    graphCalls.push({ url: s, method: init.method || 'GET', body: init.body });
    if (s.includes('/17841420276355296/media_publish')) {
      return new Response(JSON.stringify({ id: 'media_999' }));
    }
    if (s.includes('/17841420276355296/media')) {
      containerSeq += 1;
      return new Response(JSON.stringify({ id: `cont_${containerSeq}` }));
    }
    if (s.includes('fields=status_code')) {
      return new Response(JSON.stringify({ status_code: containerStatus, status: containerStatus === 'ERROR' ? 'Media download failed' : 'ok' }));
    }
    if (s.includes('/media_999')) {
      return new Response(JSON.stringify({ permalink: 'https://www.instagram.com/reel/XYZ/' }));
    }
    throw new Error('Unexpected fetch: ' + s);
  };

  // 1. Stage
  const staged = await igReels.stage(env, 'reel_sm', 'https://nts.test', mockFetch);
  assert.equal(staged.status, 'container_created');
  assert.equal(staged.containerId, 'cont_101');

  // 2. IN_PROGRESS stays container_created
  const inProg = await igReels.publish(env, 'reel_sm', 'https://nts.test', mockFetch);
  assert.equal(inProg.action, 'in_progress');
  assert.equal(inProg.item.status, 'container_created');

  // 3. ERROR retries staging once (attempts=1), then twice (attempts=2), then 3rd time fails
  containerStatus = 'ERROR';
  const r1 = await igReels.publish(env, 'reel_sm', 'https://nts.test', mockFetch);
  assert.equal(r1.action, 'retried_stage');
  assert.equal(r1.item.attempts, 1);
  assert.equal(r1.item.containerId, 'cont_102');

  const r2 = await igReels.publish(env, 'reel_sm', 'https://nts.test', mockFetch);
  assert.equal(r2.action, 'retried_stage');
  assert.equal(r2.item.attempts, 2);
  assert.equal(r2.item.containerId, 'cont_103');

  const r3 = await igReels.publish(env, 'reel_sm', 'https://nts.test', mockFetch);
  assert.equal(r3.action, 'failed');
  assert.equal(r3.item.status, 'failed');
  assert.equal(telegramMsgs.length, 1);

  // 4. Reset to queued -> stage -> FINISHED -> published
  await igReels.updateItem(env, 'reel_sm', { status: 'queued' });
  await igReels.stage(env, 'reel_sm', 'https://nts.test', mockFetch);
  containerStatus = 'FINISHED';
  const pub = await igReels.publish(env, 'reel_sm', 'https://nts.test', mockFetch);
  assert.equal(pub.action, 'published');
  assert.equal(pub.item.status, 'published');
  assert.equal(pub.item.mediaId, 'media_999');
  assert.equal(pub.item.permalink, 'https://www.instagram.com/reel/XYZ/');
  assert.equal(telegramMsgs.length, 2);
});

test('IG Reels: scheduled cron skips when ops paused and enforces max 2 publishes per run', async () => {
  const env = makeEnv();
  await ops.setOps(env, { paused: true });
  const pausedRes = await igReels.scheduled(env);
  assert.deepEqual(pausedRes, { skipped: true, reason: 'ops_paused' });

  await ops.setOps(env, { paused: false });
  await env.NTS_KV.put('ig/meta', JSON.stringify({ id: '17841420276355296', refreshedAt: new Date().toISOString() }));

  const pastDue = new Date(Date.now() - 60_000).toISOString();
  const soonDue = new Date(Date.now() + 30 * 60_000).toISOString();
  const farFuture = new Date(Date.now() + 5 * 3600_000).toISOString();

  await igReels.addItem(env, { id: 'r1', order: 1, title: 'R1', youtubeId: 'y1', driveFileId: 'd1', coverFileId: 'c1', caption: 'C1 #sql', publishAtUTC: pastDue, status: 'container_created', containerId: 'c_1' });
  await igReels.addItem(env, { id: 'r2', order: 2, title: 'R2', youtubeId: 'y2', driveFileId: 'd2', coverFileId: 'c2', caption: 'C2 #sql', publishAtUTC: pastDue, status: 'container_created', containerId: 'c_2' });
  await igReels.addItem(env, { id: 'r3', order: 3, title: 'R3', youtubeId: 'y3', driveFileId: 'd3', coverFileId: 'c3', caption: 'C3 #sql', publishAtUTC: pastDue, status: 'container_created', containerId: 'c_3' });
  await igReels.addItem(env, { id: 'r4', order: 4, title: 'R4', youtubeId: 'y4', driveFileId: 'd4', coverFileId: 'c4', caption: 'C4 #ai', publishAtUTC: soonDue, status: 'queued' });
  await igReels.addItem(env, { id: 'r5', order: 5, title: 'R5', youtubeId: 'y5', driveFileId: 'd5', coverFileId: 'c5', caption: 'C5 #ai', publishAtUTC: farFuture, status: 'queued' });

  const mockFetch = async (u) => {
    const s = String(u);
    if (s.includes('/media_publish')) return new Response(JSON.stringify({ id: 'm_pub' }));
    if (s.includes('/media')) return new Response(JSON.stringify({ id: 'c_new' }));
    if (s.includes('fields=status_code')) return new Response(JSON.stringify({ status_code: 'FINISHED' }));
    if (s.includes('fields=permalink')) return new Response(JSON.stringify({ permalink: 'https://www.instagram.com/reel/P/' }));
    throw new Error('Unexpected ' + s);
  };

  const run = await igReels.scheduled(env, mockFetch);
  assert.equal(run.staged.length, 1);
  assert.equal(run.staged[0], 'r4');
  assert.equal(run.published.length, 2); // capped at 2 publishes per run

  const q = await igReels.getQueue(env);
  assert.equal(q.find((x) => x.id === 'r1').status, 'published');
  assert.equal(q.find((x) => x.id === 'r2').status, 'published');
  assert.equal(q.find((x) => x.id === 'r3').status, 'container_created'); // deferred to next run
  assert.equal(q.find((x) => x.id === 'r4').status, 'container_created');
  assert.equal(q.find((x) => x.id === 'r5').status, 'queued');
});

test('IG Reels: site.mjs routes public proxy paths before SPA fallback', async () => {
  const env = makeEnv();
  await igReels.addItem(env, {
    id: 'reel_01',
    order: 1,
    title: 'Route Test',
    youtubeId: 'vQb105ZeyS0',
    driveFileId: 'drv_01',
    coverFileId: 'cov_01',
    caption: 'Test #ai',
    publishAtUTC: '2026-12-07T14:05:00Z',
  });
  const res = await site.fetch(new Request('https://nts.test/api/public/reel/reel_01.mp4'), env, {});
  assert.equal(res.status, 403); // Hit proxy route, not SPA 'spa' 200
});

test('IG Reels: proxy falls back to public Drive download without GDRIVE_API_KEY and rejects HTML', async () => {
  const env = makeEnv({ GDRIVE_API_KEY: undefined });
  await igReels.addItem(env, {
    id: 'reel_pub',
    order: 1,
    title: 'Public Drive Test',
    youtubeId: 'vQb105ZeyS0',
    driveFileId: 'drv_public_1',
    coverFileId: 'cov_public_1',
    caption: 'Test #ai',
    publishAtUTC: '2026-12-15T14:05:00Z',
  });
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const sig = await igReels.signPayload(env.REELS_SIGNING_KEY, 'reel_pub', exp);
  const proxyUrl = new URL(`https://nts.test/api/public/reel/reel_pub.mp4?exp=${exp}&sig=${sig}`);

  const calls = [];
  const mockFetch = async (u, init) => {
    calls.push({ url: String(u), method: init.method, headers: init.headers });
    return new Response(new Uint8Array([0, 0, 0, 32]), {
      status: 206,
      headers: { 'content-type': 'video/mp4', 'content-length': '4', 'content-range': 'bytes 0-3/500' },
    });
  };
  const res = await igReels.handleProxy(env, new Request(proxyUrl.toString(), { headers: { Range: 'bytes=0-3' } }), proxyUrl, 'video', 'reel_pub', mockFetch);
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('content-type'), 'video/mp4');
  assert.equal(res.headers.get('content-range'), 'bytes 0-3/500');
  assert.ok(calls[0].url.includes('drive.google.com/uc?export=download&confirm=t&id=drv_public_1'));

  const htmlFetch = async () => new Response('<html>quota</html>', { status: 200, headers: { 'content-type': 'text/html' } });
  const badRes = await igReels.handleProxy(env, new Request(proxyUrl.toString()), proxyUrl, 'video', 'reel_pub', htmlFetch);
  assert.equal(badRes.status, 502);
});

test('IG Reels: publishNow polls IN_PROGRESS -> FINISHED and auto-reschedules missed slots', async () => {
  const env = makeEnv();
  const veryLate = new Date(Date.now() - 4 * 3600_000).toISOString();
  await igReels.addItem(env, {
    id: 'reel_poll',
    order: 2,
    title: 'SQL Pattern 1: Deduplication',
    youtubeId: 'OCQj3ploPJQ',
    driveFileId: 'drv_02',
    coverFileId: 'cov_02',
    caption: 'Test #sql',
    publishAtUTC: veryLate,
  });

  // 1. Late item (>90m past slot) is rescheduled to a future Mon-Thu 20:35 IST slot rather than firing off-hour
  const schedRun = await igReels.scheduled(env, async () => { throw new Error('Should not stage future slot'); });
  assert.equal(schedRun.rescheduled.length, 1);
  assert.ok(Date.parse(schedRun.rescheduled[0].publishAtUTC) > Date.now());

  // 2. publishNow polls IN_PROGRESS -> FINISHED in one call
  let pollCount = 0;
  const pollFetch = async (u) => {
    const s = String(u);
    if (s.includes('/17841420276355296/media_publish')) return new Response(JSON.stringify({ id: 'm_poll' }));
    if (s.includes('/17841420276355296/media')) return new Response(JSON.stringify({ id: 'c_poll' }));
    if (s.includes('fields=status_code')) {
      pollCount += 1;
      return new Response(JSON.stringify({ status_code: pollCount < 2 ? 'IN_PROGRESS' : 'FINISHED' }));
    }
    if (s.includes('/m_poll')) return new Response(JSON.stringify({ permalink: 'https://www.instagram.com/reel/POLLOK/' }));
    throw new Error('Unexpected ' + s);
  };
  const pubRes = await igReels.publishNow(env, 'reel_poll', 'https://nts.test', pollFetch, { pollDelayMs: 0, sleep: async () => {} });
  assert.equal(pubRes.action, 'published');
  assert.equal(pubRes.item.permalink, 'https://www.instagram.com/reel/POLLOK/');
  assert.equal(pollCount, 2);
});
