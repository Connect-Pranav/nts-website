// Dev Mode: token-gated console for the NTS agents that manage LinkedIn, Instagram and YouTube.
// Auth: Authorization: Bearer <DEV_TOKEN> (Worker secret, 8+ characters). Constant-time compare.
// Agents only draft text here. They cannot publish, spend money or touch any other project.
import { AGENTS, DEPARTMENTS } from './team.mjs';
import { HttpError, json, safeEqual, clientIp } from './util.mjs';
import { generate, engineStatus } from './providers.mjs';
import * as store from './store.mjs';
import * as work from './work.mjs';
import { generateImage } from './image.mjs';
import * as signals from './signals.mjs';
import * as analytics from './analytics.mjs';
import * as ops from './ops.mjs';
import * as brain from './brain.mjs';
import * as integ from './integrations.mjs';
import * as yt from './youtube.mjs';
import * as li from './linkedin.mjs';
import * as ig from './instagram.mjs';
import * as autoreply from './autoreply.mjs';
import * as quiz from './quiz-campaign.mjs';
import * as telegram from './telegram.mjs';
import * as twitter from './twitter.mjs';
import * as ytShorts from './yt-shorts.mjs';
import * as canva from './canva.mjs';
import * as igReels from './ig-reels.mjs';
import * as ytlink from './ytlink-short.mjs';
import * as hamsa from './hamsa.mjs';
import * as liVideo from './linkedin-video.mjs';
import * as samanvaya from './samanvaya.mjs';
import * as varta from './varta.mjs';
import { TOOLS, callTool } from './tools.mjs';

// Best-effort, per-isolate limits (no database needed). Cloudflare also rate-limits at the edge.
const fails = new Map();
const runs = new Map();
function bump(map, key, windowMs) {
  const now = Date.now();
  const e = map.get(key);
  if (!e || now - e.t > windowMs) {
    map.set(key, { t: now, n: 1 });
    return 1;
  }
  e.n += 1;
  return e.n;
}

export function authorize(env, request) {
  if (!env.DEV_TOKEN || env.DEV_TOKEN.length < 8) throw new HttpError(503, 'Dev mode is locked: set a DEV_TOKEN secret (8+ characters) on the Worker.');
  const ip = clientIp(request);
  const f = fails.get(ip);
  if (f && f.n >= 10 && Date.now() - f.t < 15 * 60_000) throw new HttpError(429, 'Too many wrong tokens. Try again in 15 minutes.');
  const h = request.headers.get('authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!token || !safeEqual(token, env.DEV_TOKEN)) {
    bump(fails, ip, 15 * 60_000);
    throw new HttpError(401, 'Invalid dev token.');
  }
  fails.delete(ip);
}

/** Only the agents NTS needs (registry entries with dev: true). Orchestration runs behind the scenes. */
export function catalogue() {
  return AGENTS.map((a) => ({ id: a.id, name: a.name, team: a.dept, teamName: DEPARTMENTS[a.dept], role: `${a.code} agent`, code: a.code, mission: a.job, covers: a.covers, tools: a.tools, ntsRole: null, approvalRequired: a.approval, enabled: true }));
}

async function body(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, 'Body must be JSON.');
  }
}

export async function handle(rawEnv, request, url, ctx) {
  authorize(rawEnv, request);
  const env = await store.withSettings(rawEnv);
  const path = url.pathname;
  const method = request.method;

  if (path === '/api/dev/session' && method === 'POST') return json({ ok: true, engines: engineStatus(env), agents: catalogue().length });
  if (path === '/api/dev/agents' && method === 'GET') return json({ agents: catalogue(), engines: engineStatus(env) });

  // Settings
  if (path === '/api/dev/settings' && method === 'GET') return json({ settings: await store.listSettings(rawEnv), engines: engineStatus(env) });
  if (path === '/api/dev/settings' && method === 'POST') {
    const settings = await store.saveSetting(rawEnv, await body(request));
    return json({ settings, engines: engineStatus(await store.withSettings(rawEnv)) });
  }
  const del = path.match(/^\/api\/dev\/settings\/([A-Z_]{3,40})$/);
  if (del && method === 'DELETE') {
    const settings = await store.deleteSetting(rawEnv, del[1]);
    return json({ settings, engines: engineStatus(await store.withSettings(rawEnv)) });
  }
  if (path === '/api/dev/settings/test' && method === 'POST') {
    const { engine } = await body(request);
    if (!['gemini', 'groq', 'cloud'].includes(engine)) throw new HttpError(400, 'engine must be gemini, groq or cloud.');
    if (!engineStatus(env)[engine].configured) throw new HttpError(409, `${engine} key is not set.`);
    const r = await generate(env, { system: 'Reply with exactly: OK', prompt: 'Connection test', maxTokens: 20, only: engine });
    return json({ ok: true, engine: r.engine, model: r.model, latencyMs: r.latencyMs, reply: r.text.slice(0, 40) });
  }

  // Brain
  if (path === '/api/dev/brain' && method === 'GET') return json(await store.getBrain(rawEnv));
  if (path === '/api/dev/brain' && method === 'PUT') return json(await store.setKnowledge(rawEnv, await body(request)));
  if (path === '/api/dev/brain/reset' && method === 'POST') return json(await store.resetKnowledge(rawEnv));
  if (path === '/api/dev/brain/notes' && method === 'POST') return json(await store.addNote(rawEnv, await body(request)));
  const dn = path.match(/^\/api\/dev\/brain\/notes\/(note_[a-z0-9]{10,40})$/);
  if (dn && method === 'DELETE') return json(await store.deleteNote(rawEnv, dn[1]));
  if (path === '/api/dev/brain/rules' && method === 'POST') return json(await store.addRule(rawEnv, await body(request)));
  const dr = path.match(/^\/api\/dev\/brain\/rules\/(\d{1,2})$/);
  if (dr && method === 'DELETE') return json(await store.deleteRule(rawEnv, dr[1]));
  if (path === '/api/dev/brain/feedback' && method === 'DELETE') return json(await store.clearFeedback(rawEnv));

  // Image generation (Gemini Flash Image -> Workers AI -> Pollinations)
  if (path === '/api/dev/image' && method === 'POST') {
    if (bump(runs, `img:${clientIp(request)}`, 60_000) > 8) throw new HttpError(429, 'Slow down: 8 images a minute.');
    return json(await generateImage(env, await body(request)));
  }

  // NTS COMMAND: Master Brain, operations, approvals
  if (path === '/api/dev/command' && method === 'POST') {
    if (bump(runs, `cmd:${clientIp(request)}`, 60_000) > 6) throw new HttpError(429, 'At most 6 commands a minute.');
    return brain.streamCommand(rawEnv, (await body(request))?.text, ctx);
  }
  if (path === '/api/dev/commands' && method === 'GET') return json({ commands: await brain.commands(rawEnv) });
  if (path === '/api/dev/ops' && method === 'GET') return json(await ops.getOps(rawEnv));
  if (path === '/api/dev/ops' && method === 'POST') return json(await ops.setOps(rawEnv, await body(request)));
  if (path === '/api/dev/tasks' && method === 'GET') return json({ tasks: await ops.tasks(rawEnv) });
  if (path === '/api/dev/tasks' && method === 'POST') return json({ task: await ops.createTask(rawEnv, { ...(await body(request)), status: 'backlog' }) });
  const tk = path.match(/^\/api\/dev\/tasks\/(t_[a-z0-9]{10,40})(?:\/(approve|reject))?$/);
  if (tk && tk[2] && method === 'POST') return json({ task: await brain.decideTask(rawEnv, tk[1], tk[2], (await body(request))?.reason) });
  if (tk && !tk[2] && method === 'POST') return json({ task: await ops.updateTask(rawEnv, tk[1], await body(request)) });
  if (path === '/api/dev/events' && method === 'GET') return json({ events: await ops.events(rawEnv, 60) });
  if (path === '/api/dev/overview' && method === 'GET') return json(await overview(rawEnv, env));
  if (path === '/api/dev/memory/search' && method === 'GET') return json({ results: await store.searchMemory(rawEnv, url.searchParams.get('q') || '', 30) });
  if (path === '/api/dev/tools' && method === 'GET') return json({ tools: Object.entries(TOOLS).map(([n, t]) => ({ name: n, description: t.description, args: Object.keys(t.input), sensitive: Boolean(t.sensitive) })) });
  if (path === '/api/dev/tool' && method === 'POST') {
    const b = await body(request);
    if (!TOOLS[b?.name]) throw new HttpError(404, 'Unknown tool.');
    if (TOOLS[b.name].sensitive) throw new HttpError(403, 'Sensitive tool: use the Approvals center.');
    return json(await callTool(rawEnv, b.name, b.args || {}, { title: b.title || b.name, via: 'dashboard' }));
  }
  if (path === '/api/dev/social' && method === 'GET') return json({ comments: (await rawEnv.NTS_KV.get('social/comments', 'json')) || [], youtube: Boolean(env.YOUTUBE_API_KEY), instagram: Boolean(env.IG_ACCESS_TOKEN), policy: await autoreply.getPolicy(rawEnv) });
  if (path === '/api/dev/social/policy' && method === 'POST') {
    const p = await autoreply.setPolicy(rawEnv, (await body(request))?.auto);
    return json({ policy: p, run: p.auto ? await autoreply.run(rawEnv) : null });
  }
  const sc = path.match(/^\/api\/dev\/social\/([\w-]{2,80})$/);
  if (sc && method === 'POST') {
    const b = await body(request);
    const list = (await rawEnv.NTS_KV.get('social/comments', 'json')) || [];
    const c = list.find((x) => x.id === sc[1]);
    if (!c) throw new HttpError(404, 'Comment not found.');
    if (typeof b?.reply === 'string') c.reply = b.reply.slice(0, 600);
    if (['pending', 'approved', 'replied', 'ignored', 'escalated'].includes(b?.status)) c.status = b.status;
    await rawEnv.NTS_KV.put('social/comments', JSON.stringify(list));
    if (b?.status) await ops.log(rawEnv, 'social', `Comment by ${c.author}: ${b.status}`);
    return json({ comment: c });
  }
  if (path === '/api/dev/instagram' && method === 'GET') return json(await ig.status(rawEnv, url.origin));
  if (path === '/api/dev/instagram/connect' && method === 'POST') return json(await ig.start(rawEnv, url.origin));
  if (path === '/api/dev/instagram' && method === 'DELETE') return json(await ig.disconnect(rawEnv));
  if (path === '/api/dev/instagram/analytics' && method === 'GET') return json(await ig.analytics(rawEnv));

  // IG Reels Autopilot
  if (path === '/api/dev/ig-reels/queue' && method === 'GET') {
    return json({ queue: await igReels.getQueue(rawEnv), ops: await ops.getOps(rawEnv) });
  }
  if (path === '/api/dev/ig-reels/seed' && method === 'POST') {
    return json(await igReels.seedApprovedTen(rawEnv));
  }
  if (path === '/api/dev/ig-reels/health' && method === 'GET') {
    return json(await igReels.checkToken(rawEnv, url.origin));
  }
  if (path === '/api/dev/ig-reels/item' && method === 'POST') {
    return json({ item: await igReels.addItem(rawEnv, await body(request)) });
  }
  const igReelsPatch = path.match(/^\/api\/dev\/ig-reels\/item\/([A-Za-z0-9_-]{2,60})$/);
  if (igReelsPatch && method === 'PATCH') {
    return json({ item: await igReels.updateItem(rawEnv, igReelsPatch[1], await body(request)) });
  }
  const igReelsPub = path.match(/^\/api\/dev\/ig-reels\/publish\/([A-Za-z0-9_-]{2,60})$/);
  if (igReelsPub && method === 'POST') {
    return json(await igReels.publishNow(rawEnv, igReelsPub[1], url.origin));
  }
  const igReelsProxy = path.match(/^\/api\/dev\/ig-reels\/test-proxy\/([A-Za-z0-9_-]{2,60})$/);
  if (igReelsProxy && method === 'POST') {
    return json(await igReels.testProxyForItem(rawEnv, igReelsProxy[1], url.origin));
  }
  if (path === '/api/dev/linkedin' && method === 'GET') return json(await li.status(rawEnv, url.origin));
  if (path === '/api/dev/linkedin/connect' && method === 'POST') return json(await li.start(rawEnv, url.origin));
  if (path === '/api/dev/linkedin/DELETE' || (path === '/api/dev/linkedin' && method === 'DELETE')) return json(await li.disconnect(rawEnv));
  const lp = path.match(/^\/api\/dev\/linkedin\/publish\/(w_[a-z0-9]{10,40})$/);
  if (lp && method === 'POST') return json(await li.publish(rawEnv, lp[1]));

  // X (Twitter) Workspace API
  if (path === '/api/dev/x' && method === 'GET') return json(await twitter.status(rawEnv, url.origin));
  if (path === '/api/dev/x/connect' && method === 'POST') return json(await twitter.start(rawEnv, url.origin));
  if (path === '/api/dev/x' && method === 'DELETE') return json(await twitter.disconnect(rawEnv));
  if (path === '/api/dev/x/feed' && method === 'GET') return json(await twitter.getFeed(rawEnv, { tab: url.searchParams.get('tab') || 'for_you' }));
  if (path === '/api/dev/x/trends' && method === 'GET') return json({ trends: twitter.TRENDING_TOPICS, suggestions: twitter.SUGGESTED_ACCOUNTS });
  if (path === '/api/dev/x/publish' && method === 'POST') {
    const b = await body(request);
    if (b?.scheduledFor) return json(await twitter.schedulePost(rawEnv, b));
    if (b?.simulate) return json(await twitter.simulatePost(rawEnv, b));
    return json(await twitter.publishTweet(rawEnv, b));
  }
  const xp = path.match(/^\/api\/dev\/x\/publish\/(w_[a-z0-9]{10,40})$/);
  if (xp && method === 'POST') return json(await twitter.publishWorkItem(rawEnv, xp[1]));
  if (path === '/api/dev/x/generate' && method === 'POST') {
    const b = await body(request);
    const agentName = b?.agent || 'LAKSHMI';
    const topic = b?.topic || 'SQL query optimization tips';
    const type = b?.type || 'post';

    let prompt = '';
    if (type === 'hook') {
      prompt = `Act as AGNI, NTS Hook Specialist. Generate 3 compelling, punchy X/Twitter opening hooks (under 140 chars each) for a post on: "${topic}". Format as 3 bullet points.`;
    } else if (type === 'thread') {
      prompt = `Act as VYASA, NTS Thread Specialist. Write a high-value 3-part educational X/Twitter thread about: "${topic}". Each tweet must be under 260 chars. Format: 1/3, 2/3, 3/3.`;
    } else if (type === 'reply') {
      prompt = `Act as REPLY agent for NTS COMMAND. Draft a thoughtful, technical reply (under 240 chars) to this post: "${topic}".`;
    } else {
      prompt = `Act as LAKSHMI, NTS Social Media Manager. Write an engaging technical X/Twitter post (under 260 chars) on: "${topic}". Include 2 relevant hashtags like #SQL #TechCareers.`;
    }

    const res = await generate(env, prompt, { agent: agentName, maxTokens: 400 });
    return json({ result: res.text, agent: agentName, type });
  }
  if (path === '/api/dev/youtube' && method === 'GET') return json(await yt.status(rawEnv, url.origin));
  if (path === '/api/dev/youtube/connect' && method === 'POST') return json(await yt.start(rawEnv, url.origin));
  if (path === '/api/dev/youtube' && method === 'DELETE') return json(await yt.disconnect(rawEnv));
  const pub = path.match(/^\/api\/dev\/social\/([\w-]{2,80})\/publish$/);
  if (pub && method === 'POST') return json(await yt.publishReply(rawEnv, pub[1], (await body(request))?.reply));
  if (path === '/api/dev/leads' && method === 'POST') return json(await signals.addLead(rawEnv, await body(request)));

  // Signals (lead scraper + sources) and SOMA analytics
  if (path === '/api/dev/signals' && method === 'GET') return json(await signals.overview(rawEnv));
  if (path === '/api/dev/signals/scan' && method === 'POST') {
    if (bump(runs, `scan:${clientIp(request)}`, 60_000) > 3) throw new HttpError(429, 'Scan at most 3 times a minute.');
    await signals.scrape(rawEnv);
    return json(await signals.overview(rawEnv));
  }
  const ld = path.match(/^\/api\/dev\/signals\/leads\/([a-z]{2}_[A-Za-z0-9_-]{1,40})$/);
  if (ld && method === 'POST') {
    await signals.setLeadState(rawEnv, ld[1], (await body(request))?.state);
    return json(await signals.overview(rawEnv));
  }
  if (path === '/api/dev/analytics' && method === 'GET') return json(await analytics.report(rawEnv, { force: url.searchParams.get('refresh') === '1' }));
  if (path === '/api/dev/analytics/insights' && method === 'POST') {
    if (bump(runs, `ins:${clientIp(request)}`, 60_000) > 3) throw new HttpError(429, 'At most 3 analyses a minute.');
    return json(await analytics.report(rawEnv, { force: true, insights: true }));
  }

  // Work board: the agent team cycle (think -> plan -> execute -> learn)
  if (path === '/api/dev/work' && method === 'GET') return json(await work.getWork(rawEnv));
  if (path === '/api/dev/work/cycle' && method === 'POST') {
    if (bump(runs, clientIp(request), 60_000) > 20) throw new HttpError(429, 'Slow down: 20 runs a minute in dev mode.');
    const b = await body(request);
    return json(await work.runCycle(rawEnv, { focus: typeof b?.focus === 'string' ? b.focus : '', by: 'owner' }));
  }
  if (path === '/api/dev/work/autopilot' && method === 'POST') return json(await work.setAutopilot(rawEnv, (await body(request))?.on));
  const wi = path.match(/^\/api\/dev\/work\/(w_[a-z0-9]{10,40})(?:\/(approve|reject))?$/);
  if (wi && wi[2] && method === 'POST') return json(await work.decide(rawEnv, wi[1], wi[2], (await body(request))?.reason));
  if (wi && !wi[2] && method === 'DELETE') return json(await work.removeItem(rawEnv, wi[1]));
  if (wi && !wi[2] && method === 'POST') return json(await work.updateItem(rawEnv, wi[1], await body(request)));

  // LinkedIn 30-Day Quiz Campaign (NTS COMMAND V2.0)
  if (path.startsWith('/api/dev/quiz/')) {
    const qdb = quiz.getDb(rawEnv);
    if (path === '/api/dev/quiz/campaigns' && method === 'GET') return json({ campaigns: await quiz.listCampaigns(qdb) });
    if (path === '/api/dev/quiz/campaign/init' && method === 'POST') return json(await quiz.initDefaultCampaign(qdb, rawEnv));
    if (path === '/api/dev/quiz/campaign' && method === 'POST') return json(await quiz.createCampaign(qdb, rawEnv, await body(request)));
    const qca = path.match(/^\/api\/dev\/quiz\/campaign\/([a-z0-9_-]{4,40})\/analytics$/);
    if (qca && method === 'GET') return json(await quiz.campaignAnalytics(qdb, qca[1]));
    const qall = path.match(/^\/api\/dev\/quiz\/campaign\/([a-z0-9_-]{4,40})\/approve-all$/);
    if (qall && method === 'POST') return json(await quiz.approveAll(qdb, rawEnv, qall[1]));
    const qc = path.match(/^\/api\/dev\/quiz\/campaign\/([a-z0-9_-]{4,40})$/);
    if (qc && method === 'GET') return json(await quiz.getCampaign(qdb, qc[1]));
    const qpapp = path.match(/^\/api\/dev\/quiz\/post\/([a-z0-9_-]{4,40})\/approve$/);
    if (qpapp && method === 'POST') return json(await quiz.approvePost(qdb, rawEnv, qpapp[1]));
    const qprej = path.match(/^\/api\/dev\/quiz\/post\/([a-z0-9_-]{4,40})\/reject$/);
    if (qprej && method === 'POST') return json(await quiz.rejectPost(qdb, qprej[1], (await body(request))?.reason));
    const qpres = path.match(/^\/api\/dev\/quiz\/post\/([a-z0-9_-]{4,40})\/reschedule$/);
    if (qpres && method === 'POST') return json(await quiz.reschedulePost(qdb, qpres[1], (await body(request))?.scheduledAt));
    const qp = path.match(/^\/api\/dev\/quiz\/post\/([a-z0-9_-]{4,40})$/);
    if (qp && method === 'POST') return json(await quiz.updatePost(qdb, qp[1], await body(request)));
    const qcm = path.match(/^\/api\/dev\/quiz\/comment\/([a-z0-9_-]{4,40})\/posted$/);
    if (qcm && method === 'POST') return json(await quiz.markCommentPosted(qdb, qcm[1]));
    if (path === '/api/dev/quiz/sync' && method === 'POST') return json(await quiz.syncPublishStatus(qdb, rawEnv));
  }

  // Telegram Approvals & Notifications (NTS COMMAND V2.0)
  if (path === '/api/dev/telegram/status' && method === 'GET') return json(await telegram.getTelegramStatus(env));
  if (path === '/api/dev/telegram/test' && method === 'POST') return json(await telegram.testTelegram(env, (await body(request))?.chatId));
  if (path === '/api/dev/telegram/simulate' && method === 'POST') return json(await telegram.simulateApprovalTest(rawEnv, await body(request)));
  if (path === '/api/dev/telegram/logs' && method === 'GET') return json({ logs: (await rawEnv.NTS_KV.get('telegram/audit_logs', 'json')) || [] });

  // YT Shorts Generator API (Module: nts-yt-shorts-generator)
  if (path === '/api/dev/shorts/items' && method === 'GET') return json({ items: await ytShorts.getShortsItems(rawEnv) });
  const sItem = path.match(/^\/api\/dev\/shorts\/item\/([a-z0-9_-]{4,60})$/);
  if (sItem && method === 'GET') {
    const item = await ytShorts.getShortItem(rawEnv, sItem[1]);
    if (!item) throw new HttpError(404, 'Short not found.');
    return json({ item });
  }
  if (path === '/api/dev/shorts/save' && method === 'POST') {
    return json(await ytShorts.saveContent(rawEnv, await body(request)));
  }
  if (sItem && method === 'DELETE') {
    return json(await ytShorts.deleteShortItem(rawEnv, sItem[1]));
  }
  if (path === '/api/dev/shorts/idea' && method === 'POST') {
    return json(await ytShorts.generateShortIdea(rawEnv, await body(request)));
  }
  if (path === '/api/dev/shorts/script' && method === 'POST') {
    return json(await ytShorts.generateShortScript(rawEnv, await body(request)));
  }
  if (path === '/api/dev/shorts/storyboard' && method === 'POST') {
    return json(await ytShorts.generateStoryboard(rawEnv, await body(request)));
  }
  if (path === '/api/dev/shorts/package' && method === 'POST') {
    return json(await ytShorts.generateProductionPackage(rawEnv, await body(request)));
  }
  const sPub = path.match(/^\/api\/dev\/shorts\/publish\/([a-z0-9_-]{4,60})$/);
  if (sPub && method === 'POST') {
    const b = await body(request);
    return json(await ytShorts.publishShort(rawEnv, { id: sPub[1], approved: b?.approved ?? true, scheduled_at: b?.scheduled_at }));
  }
  const sDeliver = path.match(/^\/api\/dev\/shorts\/deliver\/([a-z0-9_-]{4,60})$/);
  if (sDeliver && method === 'POST') {
    return json(await ytShorts.deliverShortVideo(rawEnv, sDeliver[1]));
  }
  if (path === '/api/dev/shorts/daily-cycle' && method === 'POST') {
    return json(await ytShorts.runDailyShortsCycle(rawEnv));
  }
  if (path === '/api/dev/shorts/calendar' && method === 'GET') {
    return json({ calendar: await ytShorts.getShortsCalendar(rawEnv) });
  }
  if (path === '/api/dev/shorts/canva/status' && method === 'GET') {
    return json(await canva.getCanvaStatus(rawEnv));
  }
  if (path === '/api/dev/shorts/canva/generate' && method === 'POST') {
    return json(await canva.generateCanvaDesignSpec(rawEnv, await body(request)));
  }
  if (path === '/api/dev/canva/status' && method === 'GET') {
    return json(await canva.getCanvaStatus(rawEnv));
  }
  if (path === '/api/dev/canva/design' && method === 'POST') {
    return json(await canva.createVideoDesign(rawEnv, await body(request)));
  }
  if (path === '/api/dev/canva/export' && method === 'POST') {
    return json(await canva.exportVideo(rawEnv, await body(request)));
  }
  const cExp = path.match(/^\/api\/dev\/canva\/export\/([a-z0-9_-]{4,60})$/);
  if (cExp && method === 'GET') {
    return json(await canva.getExportStatus(rawEnv, { exportId: cExp[1] }));
  }

  // MCP YT/Link Short (/api/dev/ytlink/*)
  if (path === '/api/dev/ytlink/status' && method === 'GET') {
    return json(await ytlink.getStatus(rawEnv));
  }
  if (path === '/api/dev/ytlink/scan' && method === 'POST') {
    return json(await ytlink.scanNow(rawEnv));
  }
  if (path === '/api/dev/ytlink/calendar' && method === 'GET') {
    return json(await ytlink.getCalendar(rawEnv, Number(url.searchParams.get('days') || 14)));
  }
  if (path === '/api/dev/ytlink/seed-briefs' && method === 'POST') {
    return json(await ytlink.seedAllBriefsAndBackfill(rawEnv));
  }
  const ytBrReg = path.match(/^\/api\/dev\/ytlink\/brief\/([A-Za-z0-9_-]{3,40})\/regenerate$/);
  if (ytBrReg && method === 'POST') {
    return json(await ytlink.YTLINK_MCP_TOOLS.ytlink_regenerate_brief.run(rawEnv, { videoId: ytBrReg[1] }));
  }
  const ytBr = path.match(/^\/api\/dev\/ytlink\/brief\/([A-Za-z0-9_-]{3,40})$/);
  if (ytBr && method === 'GET') {
    return json(await ytlink.YTLINK_MCP_TOOLS.ytlink_get_brief.run(rawEnv, { videoId: ytBr[1] }));
  }
  if (path === '/api/dev/ytlink/draft' && method === 'POST') {
    return json(await ytlink.YTLINK_MCP_TOOLS.ytlink_draft_linkedin.run(rawEnv, await body(request)));
  }
  const ytPub = path.match(/^\/api\/dev\/ytlink\/publish\/([A-Za-z0-9_-]{2,80})$/);
  if (ytPub && method === 'POST') {
    return json(await ytlink.publishJobNow(rawEnv, ytPub[1], url.origin));
  }
  const ytResch = path.match(/^\/api\/dev\/ytlink\/reschedule\/([A-Za-z0-9_-]{2,80})$/);
  if (ytResch && method === 'POST') {
    return json(await ytlink.rescheduleJob(rawEnv, ytResch[1], (await body(request))?.publishAtIST));
  }
  const ytVeto = path.match(/^\/api\/dev\/ytlink\/veto\/([A-Za-z0-9_-]{2,80})$/);
  if (ytVeto && method === 'POST') {
    return json(await ytlink.vetoJob(rawEnv, ytVeto[1]));
  }
  if (path === '/api/dev/ytlink/dry-run-video' && method === 'POST') {
    return json(await liVideo.dryRunVideoUpload(rawEnv, (await body(request))?.driveFileId));
  }

  // SAMANVAYA Orchestrator + VARTA Daily News (/api/dev/samanvaya/*)
  if (path === '/api/dev/samanvaya/status' && method === 'GET') {
    return json(await samanvaya.getStatus(rawEnv, url.origin));
  }
  if (path === '/api/dev/samanvaya/run' && method === 'POST') {
    const b = await body(request);
    return json(await samanvaya.runPipeline(rawEnv, { pipeline: b?.pipeline || 'all', step: b?.step, origin: url.origin }));
  }
  if (path === '/api/dev/samanvaya/pause' && method === 'POST') {
    const b = await body(request);
    return json({ ok: true, pauses: await samanvaya.setChannelPaused(rawEnv, b?.channel || 'all', true) });
  }
  if (path === '/api/dev/samanvaya/resume' && method === 'POST') {
    const b = await body(request);
    return json({ ok: true, pauses: await samanvaya.setChannelPaused(rawEnv, b?.channel || 'all', false) });
  }
  const samCancel = path.match(/^\/api\/dev\/samanvaya\/cancel\/([A-Za-z0-9_:-]{2,100})$/);
  if (samCancel && method === 'POST') {
    return json(await samanvaya.cancelJob(rawEnv, samCancel[1]));
  }
  if (path === '/api/dev/samanvaya/cancel-old-linkedin' && method === 'POST') {
    return json(await samanvaya.cancelOldLinkedIn(rawEnv));
  }
  if (path === '/api/dev/samanvaya/calendar' && method === 'GET') {
    return json(await samanvaya.getCalendar(rawEnv, Number(url.searchParams.get('days') || 14)));
  }
  const samProof = path.match(/^\/api\/dev\/samanvaya\/proof\/([A-Za-z0-9_:-]{2,100})$/);
  if (samProof && method === 'GET') {
    return json(await samanvaya.getProof(rawEnv, samProof[1]));
  }
  if (path === '/api/dev/samanvaya/news' && method === 'GET') {
    return json(await varta.getTodayNews(rawEnv));
  }
  if (path === '/api/dev/samanvaya/news/harvest' && method === 'POST') {
    const b = await body(request);
    return json(await varta.harvestNews(rawEnv, { batch: b?.batch ?? 'all' }));
  }
  if (path === '/api/dev/samanvaya/news/post' && method === 'POST') {
    const b = await body(request);
    return json(await varta.writeAndPostDailyNews(rawEnv, { dryRun: Boolean(b?.dryRun) }));
  }
  if (path === '/api/dev/samanvaya/ig/token' && method === 'POST') {
    const b = await body(request);
    const val = String(b?.token || '').trim();
    if (!val) throw new HttpError(400, 'Paste an IGAA… or EAA… token.');
    await store.saveSetting(rawEnv, { name: 'IG_ACCESS_TOKEN', value: val });
    return json(await igReels.checkToken(rawEnv, url.origin));
  }

  // Run an agent (with the Brain)
  const m = path.match(/^\/api\/dev\/agents\/([a-z0-9_]{2,64})\/run$/);
  if (m && method === 'POST') {
    const agent = catalogue().find((a) => a.id === m[1]);
    if (!agent) throw new HttpError(404, 'Unknown agent.');
    if (bump(runs, clientIp(request), 60_000) > 20) throw new HttpError(429, 'Slow down: 20 runs a minute in dev mode.');
    const b = await body(request);
    const task = typeof b?.task === 'string' ? b.task.trim() : '';
    if (task.length < 3 || task.length > 4000) throw new HttpError(400, 'Task must be 3 to 4000 characters.');
    const system = `${await store.brainContext(rawEnv)}

You are the ${agent.name} for NIKHILs TECH STUDIO (agent id ${agent.id}). Channels: LinkedIn (Nikhil Kumar), Instagram @nikhil_techstudio, YouTube @NikhilsTechStudio.
Your job: ${agent.mission}
Rules: produce the deliverable as text only. You cannot publish, post, spend money, deploy or contact anyone. Flag anything that would need human approval${agent.approvalRequired.length ? ` (${agent.approvalRequired.join(', ')})` : ''}. Separate facts from assumptions; never invent numbers or sources.`;
    const r = await generate(env, { system, prompt: task, maxTokens: 2500 });
    return json({ agent: agent.id, text: r.text, engine: r.engine, model: r.model, inputTokens: r.inputTokens, outputTokens: r.outputTokens, latencyMs: r.latencyMs, costUsd: r.costUsd });
  }
  throw new HttpError(404, 'Not found.');
}

/** Overview numbers: every value is counted from stored records or live integrations; null = not connected. */
async function overview(rawEnv, env) {
  const [tasks, w, sig, o, ev, snaps, cmds, usage] = await Promise.all([ops.tasks(rawEnv), work.getWork(rawEnv), signals.getSignals(rawEnv), ops.getOps(rawEnv), ops.events(rawEnv, 12), rawEnv.NTS_KV.get('an/snaps', 'json'), brain.commands(rawEnv), ops.usage(rawEnv)]);
  const eng = engineStatus(env);
  const week = Date.now() - 7 * 86400_000;
  const integrations = [
    ['AI engine', Object.values(eng).some((e) => e.configured)],
    ['YouTube API', Boolean(env.YOUTUBE_API_KEY)],
    ['GitHub', Boolean(env.GITHUB_TOKEN)],
    ['Sarvam voice', Boolean(env.SARVAM_API_KEY)],
    ['Instagram', Boolean(env.IG_ACCESS_TOKEN)],
    ['LinkedIn publishing', false],
  ];
  const running = new Set(tasks.filter((t) => t.status === 'in_progress' && t.agent).map((t) => t.agent));
  const lastRun = (id) => tasks.find((t) => t.agent === id);
  return {
    ops: o,
    kpis: {
      agents: AGENTS.length,
      runningTasks: tasks.filter((t) => t.status === 'in_progress').length,
      completed: tasks.filter((t) => t.status === 'completed').length + w.items.filter((i) => i.status === 'ready').length,
      completedWeek: tasks.filter((t) => t.status === 'completed' && Date.parse(t.updatedAt) >= week).length,
      newLeads: sig.leads.filter((l) => l.state === 'new').length,
      approvals: w.items.filter((i) => i.status === 'waiting').length + tasks.filter((t) => t.status === 'waiting').length,
      readyToPost: w.items.filter((i) => i.status === 'ready').length,
      deployments: null,
    },
    health: {
      brain: Object.values(eng).some((e) => e.configured),
      engines: Object.entries(eng).filter(([, e]) => e.configured).map(([k]) => k),
      runtime: true,
      integrations: { on: integrations.filter(([, x]) => x).length, total: integrations.length, list: integrations.map(([name, on]) => ({ name, on })) },
      automation: o.paused ? 'paused' : o.mode,
    },
    agents: AGENTS.map((a) => {
      const t = lastRun(a.id);
      return { id: a.id, name: a.name, code: a.code, dept: DEPARTMENTS[a.dept], job: a.job, status: running.has(a.id) ? 'running' : t?.status === 'failed' ? 'failed' : 'idle', last: t ? { title: t.title, status: t.status, at: t.updatedAt } : null };
    }),
    activity: ev,
    workflows: [
      ...cmds.slice(0, 4).map((c) => ({ id: c.id, name: c.outcome || c.text.slice(0, 60), kind: 'command', status: c.status, done: c.steps.filter((s) => ['completed', 'failed'].includes(s.status)).length, total: c.steps.length, at: c.at })),
      ...(w.last ? [{ id: 'cycle', name: `Team cycle: ${w.last.topic}`, kind: 'cycle', status: 'completed', done: w.last.count, total: w.last.count, at: w.last.at }] : []),
    ].slice(0, 5),
    growth: (snaps || []).filter((s) => Date.parse(s.fetchedAt) >= Date.now() - 8 * 86400_000).reverse().map((s) => ({ at: s.fetchedAt, subscribers: s.channel?.subscribers ?? null, views: s.channel?.totalViews ?? null })),
    usage,
  };
}
