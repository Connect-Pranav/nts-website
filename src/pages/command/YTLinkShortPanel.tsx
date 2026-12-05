// MCP YT/Link Short — Sub-panel inside YT Shorts Generator
// Shows health card, 14-day unified calendar (IG Reels + LinkedIn), HAMSA briefs library, MAYA drafts, and controls.
import { useCallback, useEffect, useState } from 'react';
import {
  ArrowsClockwise,
  ArrowSquareOut,
  CalendarCheck,
  CheckCircle,
  Pause,
  Play,
  Rocket,
  ShieldCheck,
  Sparkle,
  WarningCircle,
  XCircle,
} from '@phosphor-icons/react';
import type { Api, Ops } from './shared';
import { Card, Empty, Pill } from './shared';

type YTLinkStatus = {
  displayName: string;
  youtubeKeyConfigured: boolean;
  driveKeyConfigured: boolean;
  geminiConfigured: boolean;
  workersAiConfigured: boolean;
  linkedinConnected: boolean;
  linkedinExpiresAt: string | null;
  instagramConnected: boolean;
  instagramExpiresAt: string | null;
  paused: boolean;
  lastScanAt: string | null;
  lastCronAt: string | null;
  lastJobRunnerAt: string | null;
  knownShortsCount: number;
  linkedinJobsCount: number;
  igQueueCount: number;
};

type CalendarEntry = {
  jobId: string;
  channel: string;
  type: string;
  videoId: string;
  title: string;
  publishAtUTC: string;
  publishAtIST: string;
  status: string;
  permalink: string | null;
  preview: string;
};

type SeenItem = {
  videoId: string;
  title: string;
  driveFileId: string | null;
  tag?: string;
};

export function YTLinkShortPanel({ api }: { api: Api }) {
  const [status, setStatus] = useState<YTLinkStatus | null>(null);
  const [entries, setEntries] = useState<CalendarEntry[]>([]);
  const [seen, setSeen] = useState<SeenItem[]>([]);
  const [selectedVideoId, setSelectedVideoId] = useState<string>('vQb105ZeyS0');
  const [brief, setBrief] = useState<any>(null);
  const [draft, setDraft] = useState<{ text: string; angle: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; tone: 'ok' | 'bad' | 'warn' } | null>(null);

  const load = useCallback(async () => {
    try {
      const [st, cal] = await Promise.all([
        api<YTLinkStatus>('/api/dev/ytlink/status'),
        api<{ entries: CalendarEntry[]; seen: SeenItem[] }>('/api/dev/ytlink/calendar?days=14'),
      ]);
      setStatus(st);
      setEntries(cal.entries || []);
      setSeen(cal.seen || []);
      if (cal.seen?.length && !cal.seen.some((s) => s.videoId === selectedVideoId)) {
        setSelectedVideoId(cal.seen[0].videoId);
      }
    } catch (e: any) {
      setMsg({ text: e.message || 'Failed to load MCP YT/Link Short state.', tone: 'bad' });
    }
  }, [api, selectedVideoId]);

  useEffect(() => {
    load();
  }, [load]);

  const loadBrief = useCallback(async (vid: string) => {
    if (!vid) return;
    setBusy(`brief:${vid}`);
    try {
      const r = await api<{ brief: any }>(`/api/dev/ytlink/brief/${vid}`);
      setBrief(r.brief);
    } catch (e: any) {
      setMsg({ text: e.message || 'Failed to load HAMSA brief.', tone: 'bad' });
    } finally {
      setBusy(null);
    }
  }, [api]);

  const runScan = async () => {
    setBusy('scan');
    setMsg(null);
    try {
      const r = await api<any>('/api/dev/ytlink/scan', { method: 'POST', body: '{}' });
      setMsg({
        text: `Scan complete (${r.source}): ${r.totalKnown} known Shorts, ${r.newlyDetected?.length || 0} new, ${r.fannedOut?.length || 0} fanned out.`,
        tone: 'ok',
      });
      await load();
    } catch (e: any) {
      setMsg({ text: e.message || 'Scan failed.', tone: 'bad' });
    } finally {
      setBusy(null);
    }
  };

  const seedBriefs = async () => {
    setBusy('seed');
    setMsg(null);
    try {
      const r = await api<any>('/api/dev/ytlink/seed-briefs', { method: 'POST', body: '{}' });
      setMsg({ text: `Generated ${r.briefsCount} HAMSA briefs and queued ${r.backfillCreated} LinkedIn backfill drafts.`, tone: 'ok' });
      await load();
    } catch (e: any) {
      setMsg({ text: e.message || 'Seed briefs failed.', tone: 'bad' });
    } finally {
      setBusy(null);
    }
  };

  const togglePause = async () => {
    if (!status) return;
    setBusy('pause');
    try {
      const res = await api<Ops>('/api/dev/ops', {
        method: 'POST',
        body: JSON.stringify({ paused: !status.paused }),
      });
      setStatus({ ...status, paused: res.paused });
      setMsg({ text: res.paused ? 'MCP YT/Link Short paused.' : 'MCP YT/Link Short resumed.', tone: res.paused ? 'warn' : 'ok' });
    } catch (e: any) {
      setMsg({ text: e.message || 'Pause toggle failed.', tone: 'bad' });
    } finally {
      setBusy(null);
    }
  };

  const regenBrief = async () => {
    if (!selectedVideoId) return;
    setBusy('regen');
    try {
      const r = await api<{ brief: any }>(`/api/dev/ytlink/brief/${selectedVideoId}/regenerate`, { method: 'POST', body: '{}' });
      setBrief(r.brief);
      setMsg({ text: `HAMSA brief regenerated (${r.brief.source}) for ${selectedVideoId}.`, tone: 'ok' });
    } catch (e: any) {
      setMsg({ text: e.message || 'Regenerate failed.', tone: 'bad' });
    } finally {
      setBusy(null);
    }
  };

  const draftAngle = async (angle: 'caption' | 'story' | 'interview') => {
    if (!selectedVideoId) return;
    setBusy(`draft:${angle}`);
    try {
      const r = await api<{ text: string; angle: string }>('/api/dev/ytlink/draft', {
        method: 'POST',
        body: JSON.stringify({ videoId: selectedVideoId, angle }),
      });
      setDraft(r);
      setMsg({ text: `MAYA drafted "${angle}" angle.`, tone: 'ok' });
    } catch (e: any) {
      setMsg({ text: e.message || 'MAYA draft failed.', tone: 'bad' });
    } finally {
      setBusy(null);
    }
  };

  const publishNow = async (jobId: string) => {
    setBusy(`pub:${jobId}`);
    try {
      await api<any>(`/api/dev/ytlink/publish/${jobId}`, { method: 'POST', body: '{}' });
      setMsg({ text: `Job ${jobId} processed.`, tone: 'ok' });
      await load();
    } catch (e: any) {
      setMsg({ text: e.message || 'Publish failed.', tone: 'bad' });
    } finally {
      setBusy(null);
    }
  };

  const vetoJob = async (jobId: string) => {
    setBusy(`veto:${jobId}`);
    try {
      await api<any>(`/api/dev/ytlink/veto/${jobId}`, { method: 'POST', body: '{}' });
      setMsg({ text: `Job ${jobId} vetoed.`, tone: 'warn' });
      await load();
    } catch (e: any) {
      setMsg({ text: e.message || 'Veto failed.', tone: 'bad' });
    } finally {
      setBusy(null);
    }
  };

  const statusTone = (s: string): 'ok' | 'warn' | 'bad' | 'idle' | 'live' =>
    s === 'published' ? 'ok' : s === 'uploading' || s === 'finalized' || s === 'container_created' ? 'live' : s === 'failed' || s === 'vetoed' ? 'bad' : 'warn';

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {/* Header & Controls */}
      <div className="shorts-card" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>MCP YT/Link Short</span>
            <span className="badge" style={{ fontSize: 11 }}>HAMSA + MAYA + IG/LI Autopilot</span>
          </h2>
          <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--nc-text-2)' }}>
            Watches @NikhilsTechStudio Shorts + Drive FINAL_VIDEOS → builds HAMSA briefs → schedules IG Reels (Mon–Thu) & LinkedIn Video (Wed/Sat) + MAYA Story/Interview (Mon/Thu).
          </p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn-shorts-secondary" onClick={runScan} disabled={busy === 'scan'}>
            <ArrowsClockwise size={16} /> {busy === 'scan' ? 'Scanning…' : 'Scan Now'}
          </button>
          <button type="button" className="btn-shorts-secondary" onClick={seedBriefs} disabled={busy === 'seed'}>
            <Sparkle size={16} /> {busy === 'seed' ? 'Building…' : 'Sync 10 Briefs & Backfill'}
          </button>
          <button type="button" className="btn-shorts-primary" onClick={togglePause} disabled={busy === 'pause' || !status}>
            {status?.paused ? <Play size={16} weight="fill" /> : <Pause size={16} weight="fill" />}
            {status?.paused ? 'Resume' : 'Pause'}
          </button>
        </div>
      </div>

      {msg && (
        <div
          className="nc-card"
          style={{
            padding: '10px 14px',
            borderColor: msg.tone === 'ok' ? 'var(--nc-ok)' : msg.tone === 'warn' ? 'var(--nc-gold)' : 'var(--nc-bad)',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 13,
          }}
        >
          {msg.tone === 'ok' ? <CheckCircle size={18} color="var(--nc-ok)" /> : <WarningCircle size={18} color={msg.tone === 'warn' ? 'var(--nc-gold)' : 'var(--nc-bad)'} />}
          <span>{msg.text}</span>
        </div>
      )}

      {/* Health Card */}
      <Card
        title="MCP YT/Link Short — Pipeline Health"
        icon={<ShieldCheck size={18} />}
        action={<Pill tone={status?.paused ? 'warn' : 'ok'}>{status?.paused ? 'Paused' : 'Autopilot Active'}</Pill>}
      >
        {status ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 10, fontSize: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: 8, background: 'rgba(0,0,0,0.2)', borderRadius: 6 }}>
              <span>YouTube API / Key</span>
              <Pill tone={status.youtubeKeyConfigured ? 'ok' : 'bad'}>{status.youtubeKeyConfigured ? 'Ready' : 'Missing'}</Pill>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: 8, background: 'rgba(0,0,0,0.2)', borderRadius: 6 }}>
              <span>Drive Key</span>
              <Pill tone={status.driveKeyConfigured ? 'ok' : 'bad'}>{status.driveKeyConfigured ? 'Ready' : 'Missing'}</Pill>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: 8, background: 'rgba(0,0,0,0.2)', borderRadius: 6 }}>
              <span>Gemini / Workers AI</span>
              <Pill tone={status.geminiConfigured ? 'ok' : status.workersAiConfigured ? 'warn' : 'bad'}>
                {status.geminiConfigured ? 'Gemini Ready' : status.workersAiConfigured ? 'CF AI Fallback' : 'Missing'}
              </Pill>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: 8, background: 'rgba(0,0,0,0.2)', borderRadius: 6 }}>
              <span>LinkedIn Token</span>
              <Pill tone={status.linkedinConnected ? 'ok' : 'bad'}>
                {status.linkedinConnected ? `Until ${status.linkedinExpiresAt?.slice(0, 10)}` : 'Connect /dev'}
              </Pill>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: 8, background: 'rgba(0,0,0,0.2)', borderRadius: 6 }}>
              <span>Instagram Token</span>
              <Pill tone={status.instagramConnected ? 'ok' : 'bad'}>{status.instagramConnected ? 'Connected' : 'Connect /dev'}</Pill>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: 8, background: 'rgba(0,0,0,0.2)', borderRadius: 6 }}>
              <span>Known / Jobs / IG</span>
              <b>{status.knownShortsCount} / {status.linkedinJobsCount} / {status.igQueueCount}</b>
            </div>
          </div>
        ) : (
          <Empty>Loading pipeline health…</Empty>
        )}
      </Card>

      {/* 14-Day Unified Calendar */}
      <Card title={`14-Day Multi-Channel Calendar (${entries.length} scheduled items · IST)`} icon={<CalendarCheck size={18} />}>
        {entries.length === 0 ? (
          <Empty>No scheduled items yet. Click "Sync 10 Briefs & Backfill" or "Scan Now".</Empty>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--nc-border)', color: 'var(--nc-text-2)' }}>
                  <th style={{ padding: '8px 6px' }}>Time (IST)</th>
                  <th style={{ padding: '8px 6px' }}>Channel / Type</th>
                  <th style={{ padding: '8px 6px' }}>Title</th>
                  <th style={{ padding: '8px 6px' }}>Status</th>
                  <th style={{ padding: '8px 6px' }}>Permalink</th>
                  <th style={{ padding: '8px 6px', textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={`${e.channel}-${e.jobId}`} style={{ borderBottom: '1px solid rgba(39,230,240,0.08)' }}>
                    <td style={{ padding: '8px 6px', whiteSpace: 'nowrap' }}>{e.publishAtIST}</td>
                    <td style={{ padding: '8px 6px' }}>
                      <b>{e.channel}</b> <small className="dx-mono ov-muted">({e.type})</small>
                    </td>
                    <td style={{ padding: '8px 6px' }}>
                      <div>{e.title}</div>
                      <small className="dx-mono ov-muted">{e.jobId}</small>
                    </td>
                    <td style={{ padding: '8px 6px' }}>
                      <Pill tone={statusTone(e.status)}>{e.status}</Pill>
                    </td>
                    <td style={{ padding: '8px 6px' }}>
                      {e.permalink ? (
                        <a href={e.permalink} target="_blank" rel="noreferrer" style={{ color: 'var(--nc-bright)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          Open <ArrowSquareOut size={12} />
                        </a>
                      ) : '—'}
                    </td>
                    <td style={{ padding: '8px 6px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', gap: 6 }}>
                        <button
                          type="button"
                          className="dx-btn dx-btn--primary"
                          disabled={e.status === 'published' || e.status === 'vetoed' || busy === `pub:${e.jobId}`}
                          onClick={() => publishNow(e.jobId)}
                        >
                          <Rocket size={13} /> Publish now
                        </button>
                        <button
                          type="button"
                          className="dx-btn"
                          disabled={e.status === 'published' || e.status === 'vetoed' || busy === `veto:${e.jobId}`}
                          onClick={() => vetoJob(e.jobId)}
                        >
                          <XCircle size={13} /> Veto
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

      {/* HAMSA Briefs & MAYA Drafts Inspector */}
      <Card title="HAMSA Briefs Library & MAYA Drafts Preview" icon={<Sparkle size={18} />}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12, alignItems: 'center' }}>
          <select
            className="shorts-select"
            style={{ maxWidth: 360 }}
            value={selectedVideoId}
            onChange={(e) => {
              setSelectedVideoId(e.target.value);
              loadBrief(e.target.value);
            }}
          >
            {seen.map((s) => (
              <option key={s.videoId} value={s.videoId}>
                {s.videoId} — {s.title}
              </option>
            ))}
          </select>
          <button type="button" className="btn-shorts-secondary" onClick={() => loadBrief(selectedVideoId)} disabled={busy === `brief:${selectedVideoId}`}>
            Load Brief
          </button>
          <button type="button" className="btn-shorts-secondary" onClick={regenBrief} disabled={busy === 'regen'}>
            Regenerate HAMSA
          </button>
          <button type="button" className="btn-shorts-secondary" onClick={() => draftAngle('story')} disabled={busy === 'draft:story'}>
            Draft Story (MAYA)
          </button>
          <button type="button" className="btn-shorts-secondary" onClick={() => draftAngle('interview')} disabled={busy === 'draft:interview'}>
            Draft Interview (MAYA)
          </button>
          <button type="button" className="btn-shorts-secondary" onClick={() => draftAngle('caption')} disabled={busy === 'draft:caption'}>
            Draft Video Caption
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
          <pre
            style={{
              margin: 0,
              padding: 12,
              borderRadius: 8,
              background: 'rgba(0,0,0,0.35)',
              border: '1px solid var(--nc-border)',
              fontSize: 11.5,
              maxHeight: 260,
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
            }}
          >
            {brief ? JSON.stringify(brief, null, 2) : 'Click "Load Brief" or select a Short to view HAMSA structured JSON.'}
          </pre>
          <pre
            style={{
              margin: 0,
              padding: 12,
              borderRadius: 8,
              background: 'rgba(0,0,0,0.35)',
              border: '1px solid var(--nc-border)',
              fontSize: 12,
              maxHeight: 260,
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
              fontFamily: 'inherit',
            }}
          >
            {draft ? `[Angle: ${draft.angle}]\n\n${draft.text}` : 'Click a MAYA Draft button to preview validated LinkedIn copy.'}
          </pre>
        </div>
      </Card>
    </div>
  );
}
