// SAMANVAYA Live — Default Landing Console & "Desk to Desk" Motion Pipeline Animation (Task 8)
import { useCallback, useEffect, useRef, useState } from 'react';
import { MotionConfig, motion } from 'motion/react';
import {
  ArrowsClockwise,
  ArrowSquareOut,
  CheckCircle,
  Clock,
  FolderOpen,
  Newspaper,
  Pause,
  Play,
  Prohibit,
  WarningCircle,
} from '@phosphor-icons/react';
import type { Api } from './shared';
import { ago, when } from './shared';

type JobRow = {
  key: string;
  id: string;
  pipeline: 'ig' | 'linkedin' | 'x' | 'yt';
  channel: string;
  istDate: string;
  title: string;
  state: string;
  desk: string;
  videoId: string | null;
  driveFileId: string | null;
  publishAtUTC: string | null;
  publishAtIST: string | null;
  permalink: string | null;
  blogFormat?: string | null;
  partsStatus?: Array<{ index: number; label: string; status: string; url?: string | null }> | null;
  retryCount: number;
  lastError: string | null;
  enteredStepAt: string;
  updatedAt: string;
};

type NewsItem = {
  id: string;
  title: string;
  url: string;
  source: string;
  topic: string;
  indiaRelevant: boolean;
  distinctSources: number;
  score: number;
  publishedAt: string;
};

type XBlogData = {
  date: string;
  format: string;
  subscriptionType?: string;
  parts: string[];
  text: string;
  sources: string[];
  charCounts?: number[];
  estimatedCostUsd: number;
  storyTitle: string;
  generatedAt?: string;
  permalink?: string | null;
  partsStatus?: Array<{ index: number; label: string; status: string; url?: string | null }>;
};

type SamanvayaStatus = {
  orchestrator: string;
  crons: string[];
  istNow: string;
  pauses: Record<'instagram' | 'linkedin' | 'x' | 'youtube', boolean>;
  channels: {
    instagram: { paused: boolean; connected: boolean; tokenType: string; username: string | null; expiresAt: string | null; error: string | null };
    linkedin: { paused: boolean; connected: boolean; name: string | null; expiresAt: string | null };
    x: { paused: boolean; connected: boolean; mode: string; username: string | null; cost: { posts: number; costUsd: number; monthlyCap: number; month: string } | null };
    youtube: { paused: boolean; apiKeyConfigured: boolean; driveKeyConfigured: boolean };
  };
  jobs: JobRow[];
  news: {
    date: string;
    items: NewsItem[];
    xPost: XBlogData | null;
    xBlogPreview?: XBlogData | null;
    updatedAt: string | null;
    batchesRun: string[];
    cost?: { posts: number; costUsd: number; monthlyCap: number; month: string };
  };
  logs: Array<{ id: string; at: string; istTime: string; level: string; message: string; pipeline: string | null; permalink: string | null }>;
};

type CalendarEntry = {
  jobId: string;
  channel: string;
  type: string;
  title: string;
  publishAtUTC: string;
  publishAtIST: string;
  status: string;
  permalink: string | null;
  preview: string;
};

const VIDEO_DESKS = [
  { id: 'detect', label: 'Detect', agent: 'ytlink' },
  { id: 'drive', label: 'Drive', agent: 'Sync' },
  { id: 'understand', label: 'Understand', agent: 'HAMSA' },
  { id: 'caption', label: 'Caption', agent: 'MAYA' },
  { id: 'schedule', label: 'Schedule', agent: 'SAMANVAYA' },
  { id: 'publish', label: 'Publish', agent: 'IG / LI / X' },
] as const;

const NEWS_DESKS = [
  { id: 'harvest', label: 'Harvest', agent: 'VARTA' },
  { id: 'rank', label: 'Rank', agent: 'Top-10' },
  { id: 'write', label: 'Write', agent: 'MAYA' },
  { id: 'post', label: 'Post', agent: 'X / @NTS' },
] as const;

function channelLabel(pipeline: string) {
  if (pipeline === 'ig') return 'Instagram';
  if (pipeline === 'linkedin') return 'LinkedIn';
  if (pipeline === 'x') return 'X';
  return 'YouTube';
}

function statusTone(state: string): 'ok' | 'warn' | 'bad' | 'live' | 'idle' {
  if (state === 'PUBLISHED' || state === 'VERIFIED') return 'ok';
  if (state === 'FAILED') return 'bad';
  if (state === 'CANCELLED') return 'idle';
  if (state === 'SCHEDULED') return 'live';
  return 'warn';
}

export function SamanvayaLive({ api }: { api: Api }) {
  const [data, setData] = useState<SamanvayaStatus | null>(null);
  const [calendar, setCalendar] = useState<CalendarEntry[]>([]);
  const [calFilter, setCalFilter] = useState<'all' | 'Instagram Reels' | 'LinkedIn' | 'X'>('all');
  const [igTokenInput, setIgTokenInput] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'bad' } | null>(null);
  const [stampedDesks, setStampedDesks] = useState<Record<string, number>>({});
  const prevDesksRef = useRef<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const [st, cal] = await Promise.all([
        api<SamanvayaStatus>('/api/dev/samanvaya/status'),
        api<{ entries: CalendarEntry[] }>('/api/dev/samanvaya/calendar?days=14'),
      ]);
      // Trigger stamp animation on desks receiving a newly moved job
      const stamps: Record<string, number> = {};
      const nextMap: Record<string, string> = {};
      for (const j of st.jobs || []) {
        nextMap[j.id] = j.desk;
        if (prevDesksRef.current[j.id] && prevDesksRef.current[j.id] !== j.desk) {
          stamps[`${j.pipeline}:${j.desk}`] = Date.now();
        }
      }
      prevDesksRef.current = nextMap;
      if (Object.keys(stamps).length) setStampedDesks((s) => ({ ...s, ...stamps }));
      setData(st);
      setCalendar(cal.entries || []);
    } catch (e) {
      setNotice({ text: (e as Error).message, tone: 'bad' });
    }
  }, [api]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 10_000); // 10-second live polling per Task 8
    return () => clearInterval(timer);
  }, [load]);

  const runAct = async (key: string, fn: () => Promise<unknown>, okText?: string) => {
    setBusy(key);
    setNotice(null);
    try {
      await fn();
      if (okText) setNotice({ text: okText, tone: 'ok' });
      await load();
    } catch (e) {
      setNotice({ text: (e as Error).message, tone: 'bad' });
    } finally {
      setBusy('');
    }
  };

  if (!data) {
    return notice ? <p className="dx-err">{notice.text}</p> : <div className="dx-skel" aria-label="Loading SAMANVAYA Live" />;
  }

  const videoJobs = data.jobs.filter((j) => j.pipeline !== 'x' && j.state !== 'CANCELLED').slice(0, 14);
  const xJobs = data.jobs.filter((j) => j.pipeline === 'x' && j.state !== 'CANCELLED').slice(0, 4);
  const xCost = data.channels.x.cost || data.news?.cost || { posts: 0, costUsd: 0, monthlyCap: 35, month: '' };
  const filteredCal = calendar.filter((e) => calFilter === 'all' || e.channel === calFilter);

  const renderLane = (
    title: string,
    subtitle: string,
    desks: ReadonlyArray<{ id: string; label: string; agent: string }>,
    jobs: JobRow[],
    laneKey: string
  ) => (
    <section className="sv-panel" aria-label={title}>
      <header className="sv-panel__head">
        <div>
          <h2>{title}</h2>
          <p className="sv-muted">{subtitle}</p>
        </div>
        <span className="dx-mono sv-muted">{jobs.length} active file folders</span>
      </header>
      <div className="sv-desks" style={{ gridTemplateColumns: `repeat(${desks.length}, minmax(148px, 1fr))` }}>
        {desks.map((desk, idx) => {
          const occupying = jobs.filter((j) => j.desk === desk.id);
          const hasFailed = occupying.some((j) => j.state === 'FAILED');
          const stampKey = Object.keys(stampedDesks).find((k) => k.endsWith(`:${desk.id}`));
          return (
            <motion.div
              key={desk.id}
              className={`sv-desk ${hasFailed ? 'is-failed' : ''}`}
              animate={
                hasFailed
                  ? { x: [0, -5, 5, -3, 3, 0] }
                  : stampKey
                    ? { scale: [1, 1.03, 1] }
                    : undefined
              }
              transition={{ duration: 0.32 }}
            >
              <div className="sv-desk__head">
                <span className="dx-mono sv-desk__num">0{idx + 1}</span>
                <div>
                  <strong>{desk.label}</strong>
                  <span className="dx-mono sv-muted">{desk.agent}</span>
                </div>
                <span className="dx-mono sv-desk__cnt">{occupying.length}</span>
              </div>
              <div className="sv-desk__slot">
                {occupying.map((job) => {
                  const isFailed = job.state === 'FAILED';
                  const isPublished = (job.state === 'PUBLISHED' || job.state === 'VERIFIED') && Boolean(job.permalink);
                  return (
                    <motion.article
                      key={job.id}
                      layoutId={`folder-${laneKey}-${job.id}`}
                      className={`sv-folder ${isFailed ? 'is-failed' : isPublished ? 'is-ok' : ''}`}
                      animate={isFailed ? { x: [0, -4, 4, -2, 2, 0] } : undefined}
                      transition={{ type: 'spring', stiffness: 320, damping: 28 }}
                    >
                      <div className="sv-folder__top">
                        <span className="sv-folder__tag">
                          <FolderOpen size={13} aria-hidden="true" />
                          <span>{channelLabel(job.pipeline)}</span>
                        </span>
                        <span className={`sv-state sv-state--${statusTone(job.state)}`}>{job.state}</span>
                      </div>
                      <p className="sv-folder__title" title={job.title}>
                        {job.title}
                      </p>
                      <div className="sv-folder__meta dx-mono">
                        <span>{job.id}</span>
                        <span>
                          <Clock size={11} aria-hidden="true" /> {ago(job.enteredStepAt)}
                        </span>
                      </div>
                      {job.publishAtIST && !isPublished && (
                        <p className="dx-mono sv-folder__sched">Slot: {job.publishAtIST}</p>
                      )}
                      {job.pipeline === 'x' && job.partsStatus?.length ? (
                        <div className="sv-parts-row">
                          {job.partsStatus.map((ps) => (
                            <span key={ps.index} className={`sv-part-chip sv-state--${ps.status === 'published' ? 'ok' : ps.status === 'failed' ? 'bad' : 'live'}`}>
                              {ps.label}
                            </span>
                          ))}
                        </div>
                      ) : null}
                      {job.pipeline === 'x' && (data.news?.xPost?.parts?.[0] || data.news?.xBlogPreview?.parts?.[0]) ? (
                        <p className="sv-x-snippet">{(data.news?.xPost?.parts?.[0] || data.news?.xBlogPreview?.parts?.[0] || '').slice(0, 120)}…</p>
                      ) : null}
                      {isFailed && job.lastError && (
                        <p className="sv-folder__err" role="alert">
                          <WarningCircle size={13} /> {job.lastError}
                        </p>
                      )}
                      {isPublished && job.permalink && (
                        <a className="sv-folder__proof" href={job.permalink} target="_blank" rel="noreferrer">
                          <CheckCircle size={13} weight="fill" /> Published ✓ — open on {channelLabel(job.pipeline)} <ArrowSquareOut size={12} />
                        </a>
                      )}
                      {!isPublished && (
                        <div className="sv-folder__actions">
                          <button
                            type="button"
                            className="dx-btn sv-btn-xs"
                            disabled={busy === `cancel:${job.id}`}
                            onClick={() => runAct(`cancel:${job.id}`, () => api(`/api/dev/samanvaya/cancel/${encodeURIComponent(job.id)}`, { method: 'POST', body: '{}' }), `Cancelled ${job.id}`)}
                          >
                            <Prohibit size={12} /> Cancel
                          </button>
                        </div>
                      )}
                    </motion.article>
                  );
                })}
                {!occupying.length && <p className="sv-empty-desk">Idle</p>}
              </div>
            </motion.div>
          );
        })}
      </div>
    </section>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="sv-page">
        {/* Operations Toolbar */}
        <section className="sv-toolbar">
          <div className="sv-toolbar__left">
            <div className="sv-crons dx-mono">
              <span>Crons: <code>5 * * * *</code> (hh:35 IST)</span>
              <span><code>30 10 * * *</code> (16:00 IST YT Sync)</span>
              <span>Now: {data.istNow}</span>
            </div>
          </div>
          <div className="sv-toolbar__actions">
            <button
              type="button"
              className="dx-btn dx-btn--primary"
              disabled={busy === 'run_step'}
              onClick={() => runAct('run_step', () => api('/api/dev/samanvaya/run', { method: 'POST', body: JSON.stringify({ pipeline: 'all' }) }), 'Executed 1 hourly SAMANVAYA tick.')}
            >
              <Play size={14} weight="fill" /> {busy === 'run_step' ? 'Running…' : 'Run 1 Tick'}
            </button>
            <button
              type="button"
              className="dx-btn"
              disabled={busy === 'yt_detect'}
              onClick={() => runAct('yt_detect', () => api('/api/dev/samanvaya/run', { method: 'POST', body: JSON.stringify({ pipeline: 'yt', step: 'detect' }) }), 'YouTube detection run complete.')}
            >
              YT Scan
            </button>
            <button
              type="button"
              className="dx-btn"
              disabled={busy === 'news_harvest'}
              onClick={() => runAct('news_harvest', () => api('/api/dev/samanvaya/news/harvest', { method: 'POST', body: JSON.stringify({ batch: 'all' }) }), 'VARTA Top-10 news harvested and ranked.')}
            >
              <Newspaper size={14} /> {busy === 'news_harvest' ? 'Harvesting…' : 'Harvest News'}
            </button>
            <button type="button" className="dx-btn" onClick={load}>
              <ArrowsClockwise size={14} /> Refresh (10s)
            </button>
          </div>
        </section>

        {notice && (
          <div className={`sv-notice ${notice.tone === 'ok' ? 'is-ok' : 'is-bad'}`} role="status">
            {notice.tone === 'ok' ? <CheckCircle size={16} /> : <WarningCircle size={16} />}
            <span>{notice.text}</span>
          </div>
        )}

        {/* Channel Kill Switches & Token Status */}
        <section className="sv-channels" aria-label="Channels and kill switches">
          {(
            [
              {
                id: 'instagram',
                name: 'Instagram Reels',
                paused: data.channels.instagram.paused,
                ok: data.channels.instagram.connected,
                statusText: data.channels.instagram.connected
                  ? `Connected (@${data.channels.instagram.username || 'nikhil_techstudio'}) · ${data.channels.instagram.tokenType}`
                  : data.channels.instagram.error || 'Token needed (paste IGAA… below)',
                meta: data.channels.instagram.expiresAt ? `Expires ${when(data.channels.instagram.expiresAt)}` : '7-day auto refresh',
              },
              {
                id: 'linkedin',
                name: 'LinkedIn (Mon Video · Wed Text)',
                paused: data.channels.linkedin.paused,
                ok: data.channels.linkedin.connected,
                statusText: data.channels.linkedin.connected ? `Connected (${data.channels.linkedin.name || 'Member'})` : 'Not connected',
                meta: data.channels.linkedin.expiresAt ? `Valid until ${when(data.channels.linkedin.expiresAt)}` : 'API 202611 · OAuth 60d',
              },
              {
                id: 'x',
                name: 'X (VARTA Daily News)',
                paused: data.channels.x.paused,
                ok: data.channels.x.connected,
                statusText: data.channels.x.connected ? `Connected (@${data.channels.x.username || 'NTS'})` : 'Connect X OAuth 2.0 PKCE',
                meta: `Mode: ${data.channels.x.mode} · $${xCost.costUsd.toFixed(3)} (${xCost.posts}/${xCost.monthlyCap} mo)`,
              },
              {
                id: 'youtube',
                name: 'YouTube + Drive Sync',
                paused: data.channels.youtube.paused,
                ok: data.channels.youtube.apiKeyConfigured && data.channels.youtube.driveKeyConfigured,
                statusText: `YT API: ${data.channels.youtube.apiKeyConfigured ? 'Ready' : 'Missing'} · Drive Key: ${data.channels.youtube.driveKeyConfigured ? 'Ready' : 'Missing'}`,
                meta: 'Daily 15:45 IST PC + 16:00 IST Worker',
              },
            ] as const
          ).map((ch) => (
            <div key={ch.id} className="sv-ch-card">
              <div className="sv-ch-card__top">
                <strong>{ch.name}</strong>
                <span className={`sv-state sv-state--${ch.paused ? 'bad' : ch.ok ? 'ok' : 'warn'}`}>
                  {ch.paused ? 'PAUSED' : ch.ok ? 'ACTIVE' : 'SETUP'}
                </span>
              </div>
              <p className="sv-ch-card__status">{ch.statusText}</p>
              <div className="sv-ch-card__foot">
                <span className="dx-mono sv-muted">{ch.meta}</span>
                <button
                  type="button"
                  className="dx-btn sv-btn-xs"
                  disabled={busy === `toggle:${ch.id}`}
                  onClick={() => runAct(`toggle:${ch.id}`, () => api(`/api/dev/samanvaya/${ch.paused ? 'resume' : 'pause'}`, { method: 'POST', body: JSON.stringify({ channel: ch.id }) }), `${ch.name} ${ch.paused ? 'resumed' : 'paused'}.`)}
                >
                  {ch.paused ? <><Play size={12} /> Resume</> : <><Pause size={12} /> Pause</>}
                </button>
              </div>
              {ch.id === 'instagram' && (
                <form
                  className="sv-ig-paste"
                  onSubmit={(e) => {
                    e.preventDefault();
                    runAct('ig_tok', () => api('/api/dev/samanvaya/ig/token', { method: 'POST', body: JSON.stringify({ token: igTokenInput }) }).then(() => setIgTokenInput('')), 'Instagram token saved & host auto-detected.');
                  }}
                >
                  <input
                    type="password"
                    className="dx-input"
                    placeholder="Paste IGAA… or EAA… token"
                    value={igTokenInput}
                    onChange={(e) => setIgTokenInput(e.target.value)}
                    aria-label="Paste Instagram access token"
                  />
                  <button type="submit" className="dx-btn sv-btn-xs" disabled={!igTokenInput.trim() || busy === 'ig_tok'}>
                    Save
                  </button>
                </form>
              )}
            </div>
          ))}
        </section>

        {/* Lane 1: 6 Desks Video & Social */}
        {renderLane(
          'Video & Social Pipeline (Desk to Desk)',
          'Detect (ytlink) -> Drive (Sync) -> Understand (HAMSA) -> Caption (MAYA) -> Schedule (SAMANVAYA) -> Publish (IG / LinkedIn / X)',
          VIDEO_DESKS,
          videoJobs,
          'video'
        )}

        {/* Lane 2: 4 Desks X Daily News */}
        {renderLane(
          'Daily News Blog Pipeline — VARTA to X (06:35–09:35 IST)',
          'Harvest (VARTA: GDELT + HN + Publisher RSS) -> Rank (Top-10, >=2 India) -> Write (6-Part Thread / Premium Blog, 0 URLs) -> Post (1/6 Proof)',
          NEWS_DESKS,
          xJobs,
          'news'
        )}

        {/* Today's X Blog Card */}
        {(() => {
          const activeBlog = data.news?.xPost || data.news?.xBlogPreview;
          const isLive = Boolean(data.news?.xPost?.permalink);
          const formatLabel =
            activeBlog?.format === 'long_post'
              ? 'Long Post (900–1500 chars · Premium)'
              : activeBlog?.format === 'thread_3'
                ? '3-Part Thread (Cap Fallback)'
                : '6-Part Thread (<=270 chars/part · Free)';
          return (
            <section className="sv-panel" aria-label="Today's X Blog">
              <header className="sv-panel__head">
                <div>
                  <h2>Today&apos;s X Blog ({data.news?.date})</h2>
                  <p className="sv-muted">
                    {activeBlog ? `${formatLabel} · ${activeBlog.parts.length} post(s) · Est. $${activeBlog.estimatedCostUsd.toFixed(3)}/day (~$${(activeBlog.estimatedCostUsd * 30).toFixed(2)}/mo)` : 'Auto-detects Premium vs 6-part thread at 09:35 IST daily.'}
                  </p>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <span className="dx-mono sv-muted">Month cost: ${xCost.costUsd.toFixed(3)} ({xCost.posts}/{xCost.monthlyCap})</span>
                  {isLive && data.news?.xPost?.permalink ? (
                    <a href={data.news.xPost.permalink} target="_blank" rel="noreferrer" className="sv-proof-link">
                      Published ✓ — open post 1/{activeBlog?.parts?.length || 6} <ArrowSquareOut size={13} />
                    </a>
                  ) : (
                    <span className={`sv-state sv-state--${activeBlog ? 'live' : 'warn'}`}>
                      {activeBlog ? 'Dry-Run Ready (09:35 IST)' : 'Not Generated Yet'}
                    </span>
                  )}
                  <button
                    type="button"
                    className="dx-btn dx-btn--primary"
                    disabled={busy === 'blog_dryrun'}
                    onClick={() => runAct('blog_dryrun', () => api('/api/dev/samanvaya/news/post', { method: 'POST', body: JSON.stringify({ dryRun: true }) }), 'Generated Today’s X Blog dry-run preview (not posted to X).')}
                  >
                    {busy === 'blog_dryrun' ? 'Generating…' : 'Generate Dry-Run Preview'}
                  </button>
                </div>
              </header>
              {activeBlog ? (
                <>
                  <div className="sv-blog-parts">
                    {activeBlog.parts.map((part, idx) => (
                      <div key={idx} className="sv-blog-part">
                        <div className="sv-blog-part__head dx-mono">
                          <span>Part {idx + 1}/{activeBlog.parts.length}</span>
                          <span>{part.length}/{activeBlog.format === 'long_post' ? 1500 : 270} chars</span>
                        </div>
                        <pre className="sv-blog-part__body">{part}</pre>
                      </div>
                    ))}
                  </div>
                  <div className="sv-blog-foot dx-mono sv-muted">
                    <span>Sources named: {(activeBlog.sources || []).join(', ') || '—'}</span>
                    <span>Zero URLs ($0.015/post) · Max 200 posts/mo cap</span>
                  </div>
                </>
              ) : (
                <p className="nc-empty">Click Harvest News then Generate Dry-Run Preview to inspect today’s 6-part X blog without posting.</p>
              )}
            </section>
          );
        })()}

        {/* Two-column lower telemetry: Top-10 News & 14-Day Calendar */}
        <div className="sv-grid-2">
          <section className="sv-panel">
            <header className="sv-panel__head">
              <div>
                <h2>Today&apos;s Top-10 Global &amp; India News ({data.news?.date})</h2>
                <p className="sv-muted">GDELT + HN + TechCrunch / Verge / BBC / ET Tech / Inc42 / YourStory</p>
              </div>
              <span className="dx-mono sv-muted">{data.news?.items?.length || 0} / 10</span>
            </header>
            {data.news?.xPost && (
              <div className="sv-xpost">
                <div className="sv-xpost__head">
                  <strong>Posted on X</strong>
                  {data.news.xPost.permalink ? (
                    <a href={data.news.xPost.permalink} target="_blank" rel="noreferrer" className="sv-proof-link">
                      View Proof <ArrowSquareOut size={12} />
                    </a>
                  ) : null}
                </div>
                <p>{data.news.xPost.text}</p>
              </div>
            )}
            {data.news?.items?.length ? (
              <div className="sv-table-wrap">
                <table className="sv-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Topic</th>
                      <th>Story &amp; Source</th>
                      <th>Score</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.news.items.map((n, i) => (
                      <tr key={n.id}>
                        <td className="dx-mono">{i + 1}</td>
                        <td>
                          <span className="sv-topic">{n.topic}</span>
                          {n.indiaRelevant && <span className="sv-india">IN</span>}
                        </td>
                        <td>
                          <a href={n.url} target="_blank" rel="noreferrer" className="sv-news-link">
                            {n.title}
                          </a>
                          <div className="dx-mono sv-muted">{n.source} · {n.distinctSources} src</div>
                        </td>
                        <td className="dx-mono">{n.score.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="nc-empty">No news harvested for today yet. Click Harvest News above or wait for 06:35 IST tick.</p>
            )}
          </section>

          <section className="sv-panel">
            <header className="sv-panel__head">
              <div>
                <h2>14-Day Publishing Calendar (IST)</h2>
                <p className="sv-muted">Unified schedule across Instagram Reels, LinkedIn, and X</p>
              </div>
              <select
                className="dx-input nc-select"
                value={calFilter}
                onChange={(e) => setCalFilter(e.target.value as any)}
                aria-label="Filter calendar by channel"
              >
                <option value="all">All ({calendar.length})</option>
                <option value="Instagram Reels">Instagram Reels</option>
                <option value="LinkedIn">LinkedIn</option>
                <option value="X">X</option>
              </select>
            </header>
            {filteredCal.length ? (
              <div className="sv-table-wrap">
                <table className="sv-table">
                  <thead>
                    <tr>
                      <th>Time (IST)</th>
                      <th>Channel</th>
                      <th>Job</th>
                      <th>Status / Proof</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCal.slice(0, 24).map((c) => (
                      <tr key={`${c.channel}-${c.jobId}-${c.publishAtUTC}`}>
                        <td className="dx-mono">{c.publishAtIST}</td>
                        <td>{c.channel}</td>
                        <td>
                          <div>{c.title}</div>
                          <div className="dx-mono sv-muted">{c.jobId}</div>
                        </td>
                        <td>
                          <span className={`sv-state sv-state--${c.status === 'published' ? 'ok' : c.status === 'failed' ? 'bad' : 'live'}`}>
                            {c.status}
                          </span>
                          {c.permalink && (
                            <div>
                              <a href={c.permalink} target="_blank" rel="noreferrer" className="sv-proof-link">
                                Open <ArrowSquareOut size={11} />
                              </a>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="nc-empty">No scheduled slots in the next 14 days yet. Run YT Scan or Seed 10 Reels to populate.</p>
            )}
          </section>
        </div>

        {/* Append-only Daily Log */}
        <section className="sv-panel">
          <header className="sv-panel__head">
            <div>
              <h2>Daily Operations Log</h2>
              <p className="sv-muted">Append-only audit stream (IST timestamps)</p>
            </div>
            <span className="dx-mono sv-muted">{data.logs?.length || 0} entries</span>
          </header>
          {data.logs?.length ? (
            <ul className="sv-loglist dx-mono">
              {data.logs.slice(0, 15).map((l) => (
                <li key={l.id}>
                  <span className="sv-muted">{l.istTime}</span>
                  <span className={`sv-state sv-state--${l.level === 'error' ? 'bad' : l.level === 'publish' ? 'ok' : 'idle'}`}>{l.level}</span>
                  <span>{l.message}</span>
                  {l.permalink && (
                    <a href={l.permalink} target="_blank" rel="noreferrer" className="sv-proof-link">
                      proof <ArrowSquareOut size={11} />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="nc-empty">No SAMANVAYA log entries recorded today yet. Click Run 1 Tick or Harvest News above.</p>
          )}
        </section>
      </div>
    </MotionConfig>
  );
}
