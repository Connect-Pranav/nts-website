// NTS COMMAND Dev Mode — IG Reels Autopilot
// Automated scheduler, Google Drive streaming proxy diagnostics, and Instagram Graph API publishing console.
import { useCallback, useEffect, useState } from 'react';
import {
  ArrowsClockwise,
  ArrowSquareOut,
  CheckCircle,
  Eye,
  InstagramLogo,
  LinkSimple,
  Pause,
  Play,
  Rocket,
  ShieldCheck,
  WarningCircle,
} from '@phosphor-icons/react';
import type { Api, Ops } from './shared';
import { Card, Empty, Pill } from './shared';

export type ReelQueueItem = {
  id: string;
  order: number;
  title: string;
  youtubeId: string;
  driveFileId: string;
  coverFileId: string;
  caption: string;
  publishAtUTC: string;
  status: 'queued' | 'container_created' | 'published' | 'failed';
  containerId: string | null;
  mediaId: string | null;
  permalink: string | null;
  attempts: number;
  lastError: string | null;
  updatedAt: string;
};

export type ReelsHealth = {
  tokenConfigured: boolean;
  tokenType: string;
  igUserId: string;
  igUsername: string | null;
  igLiveOk: boolean;
  igError: string | null;
  expiresAt: string | null;
  refreshedAt: string | null;
  gdriveKeyConfigured: boolean;
  signingKeyConfigured: boolean;
  autopilotPaused: boolean;
  queueCount: number;
  proxyTest?: {
    tested: boolean;
    ok: boolean;
    status?: number;
    contentType?: string | null;
    contentLength?: string | null;
    error?: string;
    sampleId?: string;
  };
};

function fmtIST(iso: string) {
  try {
    return (
      new Date(iso).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }) + ' IST'
    );
  } catch {
    return iso;
  }
}

function statusTone(s: string): 'ok' | 'warn' | 'bad' | 'idle' | 'live' {
  if (s === 'published') return 'ok';
  if (s === 'container_created') return 'live';
  if (s === 'failed') return 'bad';
  return 'warn';
}

function countTags(caption: string) {
  const m = String(caption || '').match(/#[A-Za-z0-9_]+/g);
  return m ? m.length : 0;
}

export function IGReelsAutopilot({ api }: { api: Api }) {
  const [queue, setQueue] = useState<ReelQueueItem[]>([]);
  const [opsState, setOpsState] = useState<Ops>({ mode: 'assisted', paused: false });
  const [health, setHealth] = useState<ReelsHealth | null>(null);
  const [selected, setSelected] = useState<ReelQueueItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'bad' | 'warn' } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [qRes, hRes] = await Promise.all([
        api<{ queue: ReelQueueItem[]; ops: Ops }>('/api/dev/ig-reels/queue'),
        api<ReelsHealth>('/api/dev/ig-reels/health').catch(() => null),
      ]);
      const items = qRes.queue || [];
      setQueue(items);
      if (qRes.ops) setOpsState(qRes.ops);
      setHealth(hRes);
      setSelected((prev) => (prev ? items.find((x) => x.id === prev.id) || items[0] || null : items[0] || null));
    } catch (err: any) {
      setNotice({ text: err.message || 'Failed to load IG Reels queue.', tone: 'bad' });
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const seedTenReels = async () => {
    setBusyId('seed');
    setNotice(null);
    try {
      const res = await api<{ count: number }>('/api/dev/ig-reels/seed', { method: 'POST', body: '{}' });
      setNotice({ text: `Loaded ${res.count} approved IG Reels into queue!`, tone: 'ok' });
      await loadAll();
    } catch (err: any) {
      setNotice({ text: err.message || 'Seed failed.', tone: 'bad' });
    } finally {
      setBusyId(null);
    }
  };

  const togglePause = async () => {
    setBusyId('ops');
    setNotice(null);
    try {
      const nextPaused = !opsState.paused;
      const res = await api<Ops>('/api/dev/ops', {
        method: 'POST',
        body: JSON.stringify({ paused: nextPaused }),
      });
      setOpsState(res);
      setNotice({
        text: res.paused ? 'IG Reels Autopilot paused (global kill switch active).' : 'IG Reels Autopilot resumed.',
        tone: res.paused ? 'warn' : 'ok',
      });
      loadAll();
    } catch (err: any) {
      setNotice({ text: err.message || 'Failed to toggle autopilot.', tone: 'bad' });
    } finally {
      setBusyId(null);
    }
  };

  const publishNow = async (item: ReelQueueItem) => {
    setBusyId(`pub:${item.id}`);
    setNotice(null);
    try {
      const res = await api<{ action: string; item: ReelQueueItem }>(`/api/dev/ig-reels/publish/${item.id}`, {
        method: 'POST',
        body: '{}',
      });
      setNotice({
        text:
          res.action === 'published'
            ? `Published "${item.title}" to Instagram!`
            : res.action === 'in_progress'
              ? `Instagram container ${res.item.containerId} is still processing; next hourly tick will finish publishing.`
              : `Action "${res.action}" completed for "${item.title}" (${res.item.status}).`,
        tone: res.action === 'failed' ? 'bad' : 'ok',
      });
      await loadAll();
    } catch (err: any) {
      setNotice({ text: err.message || 'Publish failed.', tone: 'bad' });
    } finally {
      setBusyId(null);
    }
  };

  const testProxy = async (item: ReelQueueItem) => {
    setBusyId(`proxy:${item.id}`);
    setNotice(null);
    try {
      const res = await api<{ ok: boolean; status: number; contentType: string; contentLength: string }>(`/api/dev/ig-reels/test-proxy/${item.id}`, {
        method: 'POST',
        body: '{}',
      });
      setNotice({
        text: res.ok
          ? `Proxy HEAD OK (${res.status} · ${res.contentType} · ${res.contentLength || 'streaming'} bytes)`
          : `Proxy check returned HTTP ${res.status}`,
        tone: res.ok ? 'ok' : 'bad',
      });
    } catch (err: any) {
      setNotice({ text: err.message || 'Proxy check failed.', tone: 'bad' });
    } finally {
      setBusyId(null);
    }
  };

  const counts = {
    total: queue.length,
    queued: queue.filter((x) => x.status === 'queued').length,
    staged: queue.filter((x) => x.status === 'container_created').length,
    published: queue.filter((x) => x.status === 'published').length,
    failed: queue.filter((x) => x.status === 'failed').length,
  };

  return (
    <div className="pg">
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <p className="ov-muted pg-lead" style={{ margin: 0 }}>
          Zero-cost automated Reels pipeline for <b>@nikhil_techstudio</b> · Streams faststart H.264/AAC MP4s from Google Drive via signed proxy URLs · Pre-approved 10-video schedule (Mon–Thu).
        </p>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="dx-btn" onClick={seedTenReels} disabled={busyId === 'seed'}>
            <Rocket size={15} /> {busyId === 'seed' ? 'Seeding…' : 'Seed 10 Reels'}
          </button>
          <button type="button" className="dx-btn" onClick={loadAll} disabled={loading}>
            <ArrowsClockwise size={15} /> Refresh
          </button>
          <button
            type="button"
            className={`dx-btn ${opsState.paused ? 'dx-btn--primary' : ''}`}
            onClick={togglePause}
            disabled={busyId === 'ops'}
          >
            {opsState.paused ? <Play size={15} weight="fill" /> : <Pause size={15} weight="fill" />}
            {opsState.paused ? 'Resume autopilot' : 'Pause autopilot'}
          </button>
        </div>
      </div>

      {notice && (
        <div
          className="nc-card"
          style={{
            padding: '12px 16px',
            borderColor: notice.tone === 'ok' ? 'var(--nc-ok)' : notice.tone === 'warn' ? 'var(--nc-gold)' : 'var(--nc-bad)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
          }}
        >
          {notice.tone === 'ok' ? <CheckCircle size={18} color="var(--nc-ok)" /> : <WarningCircle size={18} color={notice.tone === 'warn' ? 'var(--nc-gold)' : 'var(--nc-bad)'} />}
          <span style={{ fontSize: 13 }}>{notice.text}</span>
        </div>
      )}

      {/* Token & Drive Health + Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14 }}>
        <Card
          title="Instagram & Drive Health"
          icon={<ShieldCheck size={18} />}
          action={<Pill tone={opsState.paused ? 'warn' : 'ok'}>{opsState.paused ? 'Paused' : 'Autopilot On'}</Pill>}
        >
          {health ? (
            <div style={{ display: 'grid', gap: 8, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="ov-muted">Instagram Token ({health.tokenType})</span>
                <Pill tone={health.igLiveOk ? 'ok' : health.tokenConfigured ? 'warn' : 'bad'}>
                  {health.igLiveOk ? `@${health.igUsername || 'connected'}` : health.tokenConfigured ? 'Needs check' : 'Missing'}
                </Pill>
              </div>
              {health.igError && <p style={{ margin: 0, fontSize: 12, color: 'var(--nc-bad)' }}>{health.igError}</p>}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="ov-muted">IG User ID</span>
                <code className="dx-mono">{health.igUserId}</code>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="ov-muted">Google Drive API Key</span>
                <Pill tone={health.gdriveKeyConfigured ? 'ok' : 'bad'}>
                  {health.gdriveKeyConfigured ? 'Configured' : 'Missing'}
                </Pill>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="ov-muted">HMAC Proxy Signing Key</span>
                <Pill tone={health.signingKeyConfigured ? 'ok' : 'bad'}>
                  {health.signingKeyConfigured ? 'Configured' : 'Missing'}
                </Pill>
              </div>
              {health.proxyTest?.tested && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="ov-muted">Streaming Proxy HEAD Test</span>
                  <Pill tone={health.proxyTest.ok ? 'ok' : 'bad'}>
                    {health.proxyTest.ok ? `${health.proxyTest.status} · ${health.proxyTest.contentType}` : `Error ${health.proxyTest.status || ''}`}
                  </Pill>
                </div>
              )}
              {health.expiresAt && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="ov-muted">Token Expiry</span>
                  <small className="dx-mono">{health.expiresAt.slice(0, 10)}</small>
                </div>
              )}
            </div>
          ) : (
            <Empty>Checking token & Drive proxy status…</Empty>
          )}
        </Card>

        <Card title="Queue Summary & Caption Preview" icon={<InstagramLogo size={18} />}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <Pill tone="idle">Total: {counts.total}</Pill>
            <Pill tone="warn">Queued: {counts.queued}</Pill>
            <Pill tone="live">Staged: {counts.staged}</Pill>
            <Pill tone="ok">Published: {counts.published}</Pill>
            {counts.failed > 0 && <Pill tone="bad">Failed: {counts.failed}</Pill>}
          </div>
          {selected ? (
            <div style={{ display: 'grid', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <b style={{ fontSize: 13 }}>
                  #{selected.order} · {selected.title}
                </b>
                <small className="dx-mono ov-muted">
                  {selected.caption.length}/2200 chars · {countTags(selected.caption)}/5 tags
                </small>
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: 10,
                  borderRadius: 8,
                  background: 'rgba(0,0,0,0.28)',
                  border: '1px solid var(--nc-border)',
                  whiteSpace: 'pre-wrap',
                  fontSize: 12,
                  lineHeight: 1.45,
                  maxHeight: 140,
                  overflowY: 'auto',
                  fontFamily: 'inherit',
                }}
              >
                {selected.caption}
              </pre>
            </div>
          ) : (
            <Empty>Select a queued item to preview its caption.</Empty>
          )}
        </Card>
      </div>

      {/* 10-Item Schedule Table */}
      <Card title={`Reels Publishing Schedule (${queue.length} items)`} icon={<Rocket size={18} />}>
        {queue.length === 0 ? (
          <Empty>{loading ? 'Loading IG Reels queue…' : 'No IG Reels queued yet.'}</Empty>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--nc-border)', color: 'var(--nc-text-2)' }}>
                  <th style={{ padding: '10px 8px' }}>#</th>
                  <th style={{ padding: '10px 8px' }}>Date (IST)</th>
                  <th style={{ padding: '10px 8px' }}>Title & Source</th>
                  <th style={{ padding: '10px 8px' }}>Status</th>
                  <th style={{ padding: '10px 8px' }}>Permalink / Container</th>
                  <th style={{ padding: '10px 8px', textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {queue.map((item) => (
                  <tr
                    key={item.id}
                    style={{
                      borderBottom: '1px solid var(--nc-border)',
                      background: selected?.id === item.id ? 'var(--nc-elev)' : undefined,
                    }}
                  >
                    <td style={{ padding: '10px 8px', fontWeight: 700 }}>{String(item.order).padStart(2, '0')}</td>
                    <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>{fmtIST(item.publishAtUTC)}</td>
                    <td style={{ padding: '10px 8px' }}>
                      <div style={{ fontWeight: 600 }}>{item.title}</div>
                      <small className="dx-mono ov-muted">
                        YT: {item.youtubeId} · Drive: {item.driveFileId.slice(0, 10)}…
                      </small>
                    </td>
                    <td style={{ padding: '10px 8px' }}>
                      <Pill tone={statusTone(item.status)}>{item.status}</Pill>
                      {item.lastError && (
                        <div style={{ fontSize: 11, color: 'var(--nc-bad)', marginTop: 4, maxWidth: 200 }}>
                          {item.lastError}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '10px 8px' }}>
                      {item.permalink ? (
                        <a href={item.permalink} target="_blank" rel="noreferrer" style={{ color: 'var(--nc-ok)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          Published ✓ — open on Instagram <ArrowSquareOut size={13} />
                        </a>
                      ) : item.containerId ? (
                        <code className="dx-mono" style={{ fontSize: 11 }}>
                          container:{item.containerId}
                        </code>
                      ) : (
                        <span className="ov-muted">—</span>
                      )}
                    </td>
                    <td style={{ padding: '10px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', gap: 6 }}>
                        <button type="button" className="dx-btn" onClick={() => setSelected(item)} title="Preview caption">
                          <Eye size={14} /> Caption
                        </button>
                        <button
                          type="button"
                          className="dx-btn"
                          onClick={() => testProxy(item)}
                          disabled={busyId === `proxy:${item.id}`}
                          title="Test Drive streaming proxy"
                        >
                          <LinkSimple size={14} /> Proxy
                        </button>
                        <button
                          type="button"
                          className="dx-btn dx-btn--primary"
                          onClick={() => publishNow(item)}
                          disabled={item.status === 'published' || busyId === `pub:${item.id}`}
                        >
                          <Rocket size={14} /> {busyId === `pub:${item.id}` ? 'Working…' : 'Publish now'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
