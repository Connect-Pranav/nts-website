// VARTA — Daily Global & India Tech/Business News Harvester, Cluster Ranker, and X Post Writer
// Free, ToS-friendly sources only (GDELT DOC 2.0, Hacker News API, publisher RSS).
// No NewsAPI, no GNews free tiers, no Google News republishing.

import { HttpError, nowIso } from './util.mjs';
import { generate, engineStatus } from './providers.mjs';
import * as store from './store.mjs';
import * as ops from './ops.mjs';
import * as twitter from './twitter.mjs';

const IST_OFFSET_MS = 5.5 * 3600_000;
const BANNED_WORDS = ['game-changer', 'game changer', 'delve', 'revolutionize', 'unleash', "in today's fast-paced world"];

export const NEWS_SOURCES = [
  { id: 'gdelt', name: 'GDELT Global', type: 'gdelt', authority: 1.0, indiaHint: false, batch: 0, url: 'https://api.gdeltproject.org/api/v2/doc/doc?query=(AI%20OR%20startups%20OR%20tech%20OR%20jobs%20OR%20data%20OR%20India)%20sourcelang:eng&mode=ArtList&maxrecords=30&format=json&sort=DateDesc' },
  { id: 'hn', name: 'Hacker News', type: 'hn', authority: 1.15, indiaHint: false, batch: 0, url: 'https://hacker-news.firebaseio.com/v0/topstories.json' },
  { id: 'techcrunch', name: 'TechCrunch', type: 'rss', authority: 1.25, indiaHint: false, batch: 1, url: 'https://techcrunch.com/feed/' },
  { id: 'theverge', name: 'The Verge', type: 'rss', authority: 1.15, indiaHint: false, batch: 1, url: 'https://www.theverge.com/rss/index.xml' },
  { id: 'bbc_biz', name: 'BBC Business', type: 'rss', authority: 1.3, indiaHint: false, batch: 1, url: 'https://feeds.bbci.co.uk/news/business/rss.xml' },
  { id: 'bbc_tech', name: 'BBC Technology', type: 'rss', authority: 1.3, indiaHint: false, batch: 1, url: 'https://feeds.bbci.co.uk/news/technology/rss.xml' },
  { id: 'et_tech', name: 'Economic Times Tech', type: 'rss', authority: 1.25, indiaHint: true, batch: 2, url: 'https://economictimes.indiatimes.com/tech/rssfeeds/13357270.cms' },
  { id: 'inc42', name: 'Inc42', type: 'rss', authority: 1.2, indiaHint: true, batch: 2, url: 'https://inc42.com/feed/' },
  { id: 'yourstory', name: 'YourStory', type: 'rss', authority: 1.15, indiaHint: true, batch: 2, url: 'https://yourstory.com/feed' },
];

const TOPIC_RULES = [
  ['ai', /\b(ai|artificial intelligence|llm|gpt|claude|gemini|anthropic|openai|agent|agents|model|inference)\b/i],
  ['data', /\b(data|sql|analytics|warehouse|database|postgres|snowflake|databricks|pipeline|etl)\b/i],
  ['jobs', /\b(job|jobs|hiring|layoff|layoffs|salary|career|skills|fresher|engineer|developer|workforce)\b/i],
  ['startups', /\b(startup|startups|seed|series [a-d]|funding|valuation|unicorn|vc|venture)\b/i],
  ['founders', /\b(founder|founders|ceo|bootstrapped|cofounder|operator)\b/i],
  ['business', /\b(revenue|profit|ipo|market|earnings|acquisition|enterprise|saas|b2b)\b/i],
  ['tech', /\b(cloud|chip|semiconductor|software|security|open source|api|compute|gpu)\b/i],
];

const INDIA_RE = /\b(india|indian|bengaluru|bangalore|mumbai|delhi|ncr|noida|gurgaon|hyderabad|pune|chennai|inr|rupee|crore|lakh|upi|nasscom|sarvam|krutrim|flipkart|zomato|swiggy|razorpay|zoho|infosys|tcs|wipro|hcl|nit|iit)\b/i;

const STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'in', 'to', 'for', 'and', 'or', 'on', 'with', 'is', 'are', 'was', 'by', 'at', 'as', 'from', 'that', 'this', 'how', 'why', 'what', 'new', 'after', 'into', 'over']);

export function istDateStr(ms = Date.now()) {
  const d = new Date(ms + IST_OFFSET_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function normalizeUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    u.hash = '';
    for (const p of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|ref|mc_|ocid|cmpid)/i.test(p)) u.searchParams.delete(p);
    }
    const qs = u.searchParams.toString();
    return `${u.protocol}//${u.hostname.toLowerCase().replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '') || '/'}${qs ? `?${qs}` : ''}`;
  } catch {
    return String(raw || '').trim().toLowerCase();
  }
}

function tokenizeTitle(s) {
  return new Set(
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOP_WORDS.has(w))
  );
}

export function titleJaccard(a, b) {
  const ta = tokenizeTitle(a);
  const tb = tokenizeTitle(b);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter += 1;
  return inter / (ta.size + tb.size - inter);
}

function classifyTopic(text) {
  const matches = [];
  for (const [topic, re] of TOPIC_RULES) {
    if (re.test(text)) matches.push(topic);
  }
  return { primary: matches[0] || 'tech', fit: Math.min(1.5, 0.7 + matches.length * 0.25) };
}

const decodeXml = (s) =>
  String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/g, "'")
    .replace(/&rdquo;|&ldquo;/g, '"')
    .replace(/&mdash;|&ndash;/g, '—')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function parseRssItems(xml, source) {
  const entries = [...String(xml || '').matchAll(/<(?:item|entry)\b[^>]*>([\s\S]*?)<\/(?:item|entry)>/gi)];
  return entries
    .map(([, block]) => {
      const title = decodeXml((block.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
      const linkMatch = block.match(/<link[^>]*href=["']([^"']+)["']/i) || block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
      const url = decodeXml(linkMatch?.[1] || '');
      const summary = decodeXml((block.match(/<(?:description|summary|content)[^>]*>([\s\S]*?)<\/(?:description|summary|content)>/i) || [])[1] || '').slice(0, 320);
      const pub = (block.match(/<(?:pubDate|published|updated)[^>]*>([\s\S]*?)<\/(?:pubDate|published|updated)>/i) || [])[1] || '';
      const parsedMs = Date.parse(decodeXml(pub));
      return {
        title,
        url,
        summary,
        source: source.name,
        sourceId: source.id,
        authority: source.authority,
        indiaRelevant: Boolean(source.indiaHint || INDIA_RE.test(`${title} ${summary}`)),
        publishedAt: Number.isFinite(parsedMs) ? new Date(parsedMs).toISOString() : nowIso(),
      };
    })
    .filter((x) => x.title && x.url && !/news\.google\.com/i.test(x.url));
}

async function fetchSource(source, fetchImpl = fetch) {
  if (source.type === 'gdelt') {
    const r = await fetchImpl(source.url, { headers: { 'user-agent': 'NTS-VARTA/1.0' } });
    if (!r.ok) return [];
    const d = await r.json().catch(() => ({}));
    return (d.articles || [])
      .map((a) => ({
        title: String(a.title || '').trim(),
        url: String(a.url || '').trim(),
        summary: String(a.seendate || ''),
        source: String(a.domain || source.name),
        sourceId: 'gdelt',
        authority: source.authority,
        indiaRelevant: Boolean(INDIA_RE.test(`${a.title} ${a.sourcecountry || ''}`) || /^India$/i.test(a.sourcecountry || '')),
        publishedAt: a.seendate ? nowIso() : nowIso(),
      }))
      .filter((x) => x.title && x.url && !/news\.google\.com/i.test(x.url))
      .slice(0, 20);
  }

  if (source.type === 'hn') {
    const r = await fetchImpl(source.url);
    if (!r.ok) return [];
    const ids = (await r.json().catch(() => [])).slice(0, 10);
    const items = await Promise.all(
      ids.map(async (id) => {
        const ir = await fetchImpl(`https://hacker-news.firebaseio.com/v0/item/${id}.json`).catch(() => null);
        if (!ir?.ok) return null;
        const item = await ir.json().catch(() => null);
        if (!item?.title || !item?.url) return null;
        return {
          title: String(item.title),
          url: String(item.url),
          summary: `HN score ${item.score || 0}`,
          source: 'Hacker News',
          sourceId: 'hn',
          authority: source.authority,
          indiaRelevant: INDIA_RE.test(item.title),
          publishedAt: item.time ? new Date(item.time * 1000).toISOString() : nowIso(),
        };
      })
    );
    return items.filter(Boolean);
  }

  const r = await fetchImpl(source.url, { headers: { 'user-agent': 'NTS-VARTA/1.0' } });
  if (!r.ok) return [];
  const xml = await r.text();
  return parseRssItems(xml, source).slice(0, 12);
}

/** Cluster by canonical URL + title Jaccard >= 0.6 and rank top 10 (<=3 per topic, >=2 India-relevant). */
export function clusterAndRankNews(rawArticles = [], nowMs = Date.now()) {
  const clusters = [];
  for (const raw of rawArticles) {
    if (!raw?.title || !raw?.url) continue;
    if (/news\.google\.com/i.test(raw.url)) continue;
    const canon = normalizeUrl(raw.url);
    const hit = clusters.find(
      (c) => c.canonUrls.has(canon) || titleJaccard(c.title, raw.title) >= 0.6
    );
    if (hit) {
      hit.canonUrls.add(canon);
      hit.sources.add(raw.source || raw.sourceId || 'web');
      hit.maxAuthority = Math.max(hit.maxAuthority, Number(raw.authority) || 1.0);
      hit.indiaRelevant = hit.indiaRelevant || Boolean(raw.indiaRelevant || INDIA_RE.test(`${raw.title} ${raw.summary || ''}`));
      if (raw.summary && (!hit.summary || raw.summary.length > hit.summary.length)) hit.summary = raw.summary;
      const ms = Date.parse(raw.publishedAt || '');
      if (Number.isFinite(ms) && ms > hit.latestMs) hit.latestMs = ms;
    } else {
      const text = `${raw.title} ${raw.summary || ''}`;
      const topicInfo = classifyTopic(text);
      const ms = Date.parse(raw.publishedAt || '');
      clusters.push({
        id: `nws_${clusters.length + 1}_${canon.slice(-8).replace(/[^a-z0-9]/gi, 'x')}`,
        title: String(raw.title).trim(),
        url: String(raw.url).trim(),
        summary: String(raw.summary || '').trim(),
        primarySource: String(raw.source || 'Web'),
        topic: topicInfo.primary,
        topicFit: topicInfo.fit,
        canonUrls: new Set([canon]),
        sources: new Set([raw.source || raw.sourceId || 'web']),
        maxAuthority: Number(raw.authority) || 1.0,
        indiaRelevant: Boolean(raw.indiaRelevant || INDIA_RE.test(text)),
        latestMs: Number.isFinite(ms) ? ms : nowMs,
      });
    }
  }

  const scored = clusters
    .map((c) => {
      const ageHours = Math.max(0, (nowMs - c.latestMs) / 3600_000);
      const recencyDecay = Math.pow(0.5, ageHours / 8); // half-life 8h
      const sourceBoost = Math.log(1 + c.sources.size);
      const score = Number((c.maxAuthority * recencyDecay * sourceBoost * c.topicFit).toFixed(4));
      return {
        id: c.id,
        title: c.title,
        url: c.url,
        summary: c.summary,
        source: c.primarySource,
        sources: [...c.sources],
        distinctSources: c.sources.size,
        topic: c.topic,
        indiaRelevant: c.indiaRelevant,
        publishedAt: new Date(c.latestMs).toISOString(),
        score,
      };
    })
    .sort((a, b) => b.score - a.score);

  // First reserve up to 2 highest-scoring India-relevant stories to guarantee >= 2 India-relevant in Top 10
  const selected = [];
  const topicCounts = {};
  const addIfAllowed = (item, ignoreTopicCap = false) => {
    if (selected.some((x) => x.id === item.id)) return false;
    const tc = topicCounts[item.topic] || 0;
    if (!ignoreTopicCap && tc >= 3) return false;
    selected.push(item);
    topicCounts[item.topic] = tc + 1;
    return true;
  };

  for (const item of scored.filter((x) => x.indiaRelevant)) {
    if (selected.length >= 2) break;
    addIfAllowed(item);
  }
  for (const item of scored) {
    if (selected.length >= 10) break;
    addIfAllowed(item);
  }
  return selected.sort((a, b) => b.score - a.score).slice(0, 10);
}

/** Harvest 1 batch (0=06:35, 1=07:35, 2=08:35 IST) or all batches ('all'). Stores raw pool + ranks top 10 into news:<date>. */
export async function harvestNews(rawEnv, { batch = 'all', dateStr = istDateStr() } = {}, fetchImpl = fetch) {
  const sources = batch === 'all' ? NEWS_SOURCES : NEWS_SOURCES.filter((s) => s.batch === Number(batch));
  const fetched = [];
  let fetchCount = 0;
  for (const s of sources) {
    if (fetchCount >= 15) break;
    fetchCount += s.type === 'hn' ? 11 : 1;
    try {
      const items = await fetchSource(s, fetchImpl);
      fetched.push(...items);
    } catch {
      /* tolerate individual feed errors */
    }
  }

  const rawKey = `news:raw:${dateStr}`;
  const prevRaw = (rawEnv.NTS_KV && (await rawEnv.NTS_KV.get(rawKey, 'json'))) || [];
  const combined = [...prevRaw, ...fetched];
  if (rawEnv.NTS_KV) {
    await rawEnv.NTS_KV.put(rawKey, JSON.stringify(combined.slice(0, 180)), { expirationTtl: 86400 * 14 });
  }

  const top10 = clusterAndRankNews(combined);
  const existing = (rawEnv.NTS_KV && (await rawEnv.NTS_KV.get(`news:${dateStr}`, 'json'))) || {};
  const payload = {
    date: dateStr,
    updatedAt: nowIso(),
    batchesRun: [...new Set([...(existing.batchesRun || []), String(batch)])],
    rawCount: combined.length,
    items: top10,
    xPost: existing.xPost || null,
    xBlogPreview: existing.xBlogPreview || null,
  };
  if (rawEnv.NTS_KV) {
    await rawEnv.NTS_KV.put(`news:${dateStr}`, JSON.stringify(payload), { expirationTtl: 86400 * 30 });
  }
  await ops.log(rawEnv, 'tool', `VARTA harvested batch ${batch}: ${fetched.length} articles -> Top ${top10.length} ranked`);
  return payload;
}

const COMMON_CAPS = new Set([
  'The', 'This', 'That', 'Why', 'How', 'What', 'When', 'Where', 'Here', 'Most', 'Every', 'But', 'And', 'For', 'With',
  'From', 'Into', 'After', 'Before', 'Today', 'Builders', 'Indian', 'India', 'Tech', 'Data', 'Via', 'Still', 'Stop',
  'Wait', 'Real', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'More', 'Less', 'Zero', 'Work', 'Teams', 'Jobs',
  'Startups', 'Founders', 'AI', 'SQL', 'US', 'UK', 'Hinglish', 'My', 'Take', 'Quick', 'Roundup', 'Daily', 'Brief',
  'Thread', 'Career', 'Careers', 'Hiring', 'Engineering', 'Engineers', 'Global', 'News', 'Nikhil', 'NTS', 'Studio',
  'Ab', 'Yahi', 'Kaam', 'Interview', 'Mein', 'Sahi', 'Time', 'Skill', 'Skills',
]);

export function countEmojis(text) {
  const m = String(text || '').match(/\p{Extended_Pictographic}/gu);
  return m ? m.length : 0;
}

export function wordSafeClip(text, maxLen) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  const slice = s.slice(0, Math.max(0, maxLen - 1));
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace > maxLen * 0.45 ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[,:;—-]+$/, '').trim()}…`;
}

/** Splits 6 (or 3) ordered sections or raw blog prose into <=270 char numbered tweets without breaking mid-word. */
export function splitBlogToThread(input, targetCount = 6) {
  const total = targetCount === 3 ? 3 : 6;
  const cleanLine = (s) => String(s || '').replace(/https?:\/\/\S+/gi, '').replace(/\s+\n/g, '\n').replace(/[ \t]+/g, ' ').trim();

  if (Array.isArray(input) && input.length === total) {
    return input.map((sec, idx) => {
      const prefix = `${idx + 1}/${total}\n`;
      const maxBody = 270 - prefix.length;
      let body = cleanLine(sec);
      if (body.length > maxBody) body = wordSafeClip(body, maxBody);
      return `${prefix}${body}`;
    });
  }

  const raw = cleanLine(Array.isArray(input) ? input.join('\n\n') : input);
  const words = raw.split(/\s+/).filter(Boolean);
  const parts = [];
  let wordIdx = 0;

  for (let i = 0; i < total; i++) {
    const prefix = `${i + 1}/${total}\n`;
    const maxBody = 270 - prefix.length;
    const remainingParts = total - i;
    const remainingWords = words.length - wordIdx;
    const targetWords = i === total - 1 ? remainingWords : Math.max(1, Math.ceil(remainingWords / remainingParts));

    const chunk = [];
    let len = 0;
    while (wordIdx < words.length) {
      const w = words[wordIdx];
      const nextLen = chunk.length ? len + 1 + w.length : w.length;
      if (nextLen > maxBody) break;
      chunk.push(w);
      len = nextLen;
      wordIdx++;
      if (i < total - 1 && chunk.length >= targetWords && /[.!?]$/.test(w)) break;
    }
    if (!chunk.length && wordIdx < words.length) {
      chunk.push(wordSafeClip(words[wordIdx], maxBody));
      wordIdx++;
    }
    parts.push(`${prefix}${chunk.join(' ')}`);
  }
  return parts;
}

/** Strict validator for daily X Blog (long post 900-1500 chars OR 6/3-part thread <=270 chars/part). */
export function validateXBlog(blogData, clusters = [], recentPosts = []) {
  const errors = [];
  const list = Array.isArray(clusters) ? clusters : [clusters].filter(Boolean);
  const format = blogData?.format || (Array.isArray(blogData?.parts) ? (blogData.parts.length === 3 ? 'thread_3' : 'thread_6') : 'long_post');
  const parts = Array.isArray(blogData?.parts) && blogData.parts.length ? blogData.parts.map((p) => String(p || '').trim()) : [String(blogData?.text || '').trim()];
  const fullText = parts.join('\n\n').trim();

  if (!fullText) errors.push('Blog draft is empty.');
  if (/(https?:\/\/|\b[a-z0-9-]+\.(com|org|in|io|ai|dev|co)\b|t\.co)/i.test(fullText)) {
    errors.push('URLs/domain links are forbidden on X posts (keeps cost at $0.015 instead of $0.20).');
  }
  const emojiCount = countEmojis(fullText);
  if (emojiCount > 2) errors.push(`Too many emojis (${emojiCount} > 2 max).`);

  const tags = fullText.match(/#[\p{L}\p{N}_]+/gu) || [];
  if (tags.length === 0 || tags.length > 2) errors.push(`Hashtag count must be 1..2 total (got ${tags.length}).`);
  if (/@[A-Za-z0-9_]+/.test(fullText) || parts.some((p) => /^@/i.test(p))) {
    errors.push('No @mentions or replies allowed.');
  }

  const lower = fullText.toLowerCase();
  for (const w of BANNED_WORDS) {
    if (lower.includes(w)) errors.push(`Contains banned phrase "${w}".`);
  }

  if (format === 'long_post') {
    if (fullText.length < 900 || fullText.length > 1500) {
      errors.push(`Long post must be 900-1500 chars (got ${fullText.length}).`);
    }
  } else {
    const expected = format === 'thread_3' ? 3 : 6;
    if (parts.length !== expected) errors.push(`Expected ${expected} parts for ${format} (got ${parts.length}).`);
    parts.forEach((p, idx) => {
      if (!p) errors.push(`Thread part ${idx + 1}/${expected} is empty.`);
      if (p.length > 270) errors.push(`Thread part ${idx + 1}/${expected} exceeds 270 chars (${p.length}).`);
      if (!p.includes(`${idx + 1}/${expected}`)) errors.push(`Thread part ${idx + 1} missing "${idx + 1}/${expected}" numbering.`);
    });
  }

  // Opening line & recent repetition guard
  const opening = (fullText.split('\n')[0] || '').replace(/^\d+\/\d+\s*/, '').trim().toLowerCase();
  for (const prev of recentPosts) {
    const pt = String(prev?.text || prev || '');
    if (!pt) continue;
    const prevOpen = (pt.split('\n')[0] || '').replace(/^\d+\/\d+\s*/, '').trim().toLowerCase();
    if (opening && prevOpen && opening === prevOpen) {
      errors.push('Repeats yesterday’s opening line.');
      break;
    }
    if (titleJaccard(pt, fullText) >= 0.75) {
      errors.push('Closely repeats a recent X blog post.');
      break;
    }
  }

  // Fact-grounding across all story cluster inputs (#1..#4)
  const groundText = list
    .map((c) => `${c?.title || ''} ${c?.summary || ''} ${c?.source || ''} ${(c?.sources || []).join(' ')}`)
    .join(' ');
  const groundLower = groundText.toLowerCase();
  const bodyNoMarkers = fullText
    .replace(/\b[1-6]\/[36]\b/g, ' ')
    .replace(/^\s*•\s*/gm, ' ');

  const nums = bodyNoMarkers.match(/\b\d+(?:\.\d+)?%?\b/g) || [];
  for (const n of nums) {
    const numVal = Number(n.replace(/%$/, ''));
    if (numVal >= 1 && numVal <= 4 && !n.includes('%')) continue; // story count markers (1 line, 3 stories, etc.)
    if (!groundText.includes(n.replace(/%$/, ''))) {
      errors.push(`Fact-grounding failed: number "${n}" not found in story inputs.`);
      break;
    }
  }

  const strippedForEntities = bodyNoMarkers.replace(/#[\p{L}\p{N}_]+/gu, '');
  const sentences = strippedForEntities.split(/(?<=[.!?])\s+|\n+/);
  for (const s of sentences) {
    const words = s.match(/\b[A-Z][a-zA-Z0-9-]{2,}\b/g) || [];
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (i === 0 || COMMON_CAPS.has(w)) continue;
      if (!groundLower.includes(w.toLowerCase())) {
        errors.push(`Fact-grounding failed: entity "${w}" not found in story inputs.`);
        break;
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

/** Backwards-compatible alias kept for callers/tests. */
export function validateXNewsDraft(text, cluster, recentPosts = []) {
  const hasTag = /#[\p{L}\p{N}_]+/u.test(String(text || ''));
  const part3 = hasTag ? '3/3\nYour take on this?' : '3/3\nYour take on this? #AI';
  return validateXBlog({ format: 'thread_3', parts: [`1/3\n${text}`, '2/3\nBuilders impact', part3], text }, [cluster], recentPosts);
}

async function getVoiceCard(rawEnv) {
  const work = (rawEnv.NTS_KV && (await rawEnv.NTS_KV.get('work', 'json'))) || { items: [] };
  const samples = (work.items || [])
    .filter((i) => i.channel === 'LinkedIn' && (i.status === 'ready' || i.postedUrl) && i.body)
    .slice(0, 3)
    .map((i) => i.body.slice(0, 260));
  if (!samples.length) {
    return 'Direct, practical, Indian builder lens. Cause-and-effect insight, concrete reason for opinion, zero hype. Light Hinglish in max 1 line.';
  }
  return samples.join('\n---\n');
}

function buildDeterministicBlog(stories, format) {
  const top = stories[0];
  const r = stories.slice(1, 4);
  const src1 = top.source || 'NewsDesk';
  const cleanTitle = top.title.replace(/https?:\/\/\S+/gi, '').trim();
  const cleanSummary = String(top.summary || cleanTitle).replace(/https?:\/\/\S+/gi, '').trim();

  // Paraphrase lead cleanly in own words (no verbatim title copy inside summary line)
  const coreWords = cleanSummary.replace(/^(the|a|an)\s+/i, '').slice(0, 155);
  const sec1 = `${wordSafeClip(cleanTitle, 110)} — why builders in India should pay attention today.`;
  const sec2 = `What happened (via ${src1}): ${wordSafeClip(coreWords, 165)}.`;
  const sec3 = `Why it matters: Indian developers, analysts, and startup founders see tighter hiring bars where real deployment skills decide roles.`;
  const sec4 = `My take: Kaam aayega execution, not hype—teams shipping practical systems pull ahead because workflow speed compounds weekly.`;
  const bullets = r.map((x) => `• ${wordSafeClip(decodeXml(x.title), 54)} (${x.source})`).join('\n');
  const sec5 = bullets ? `Quick roundup:\n${bullets}` : `Quick roundup: watch ${top.topic} adoption across hiring and product teams via ${src1}.`;
  const sec6 = `Which skill from today's brief are you doubling down on this week? #AI #IndiaTech`;

  if (format === 'long_post') {
    let longText = [
      sec1,
      '',
      `${sec2} ${wordSafeClip(cleanSummary, 240)}`,
      '',
      `${sec3} Across engineering and data teams in India, employers keep shifting away from generic tool usage toward candidates who build verifiable systems cleanly.`,
      '',
      `${sec4} Small teams shipping daily prototypes beat large teams stuck debating strategy decks because feedback loops tighten cost and speed.`,
      '',
      sec5,
      '',
      sec6,
    ].join('\n');
    while (longText.length < 920) {
      longText = longText.replace(sec6, `Focus on fundamentals, clear workflows, and measurable outcomes every week.\n\n${sec6}`);
    }
    if (longText.length > 1480) longText = wordSafeClip(longText, 1480);
    return { format: 'long_post', parts: [longText], text: longText };
  }

  if (format === 'thread_3') {
    const parts = splitBlogToThread([
      `${wordSafeClip(cleanTitle, 105)}\n${wordSafeClip(sec2, 130)}`,
      `${sec3} ${sec4}`,
      `India builders: what changes first in your workflow this week? (via ${src1}) #AI #IndiaTech`,
    ], 3);
    return { format: 'thread_3', parts, text: parts.join('\n\n') };
  }

  const parts = splitBlogToThread([sec1, sec2, sec3, sec4, sec5, sec6], 6);
  return { format: 'thread_6', parts, text: parts.join('\n\n') };
}

export async function writeAndPostDailyNews(rawEnv, { dateStr = istDateStr(), dryRun = false } = {}, fetchImpl = fetch) {
  if (!rawEnv.NTS_KV) throw new HttpError(503, 'Storage unavailable.');
  let dayNews = await rawEnv.NTS_KV.get(`news:${dateStr}`, 'json');
  if (!dayNews?.items?.length) {
    dayNews = await harvestNews(rawEnv, { batch: 'all', dateStr }, fetchImpl);
  }
  const stories = (dayNews.items || []).slice(0, 4);
  const top = stories[0];
  if (!top) {
    await ops.log(rawEnv, 'error', `VARTA: no ranked news available for ${dateStr}; skipping today.`);
    return { skipped: true, reason: 'no_news', date: dateStr };
  }
  if (dayNews.xPost?.permalink && !dryRun) {
    return { already: true, xPost: dayNews.xPost };
  }

  const env = await store.withSettings(rawEnv);
  const voice = await getVoiceCard(rawEnv);
  const recentX = (await rawEnv.NTS_KV.get('varta/recent_posts', 'json')) || [];

  // Auto-detect X Premium long-form vs Free 6-part thread; fallback to 3-part thread if near monthly 200-post cap
  const subInfo = await twitter.detectSubscriptionFormat(rawEnv, fetchImpl);
  const cost = await twitter.getXCostSummary(rawEnv);
  let targetFormat = subInfo.format === 'long_post' ? 'long_post' : 'thread_6';
  if (targetFormat === 'thread_6' && cost.remaining < 6 && cost.remaining >= 3) {
    targetFormat = 'thread_3';
  }

  const engines = engineStatus(env);
  const canLlm = Boolean(engines.gemini.configured || engines.groq.configured || engines.cloud.configured);
  let chosen = null;
  let lastErrors = [];

  if (canLlm) {
    const sys = `You write a crisp daily tech/business MINI-BLOG for NIKHILs TECH STUDIO on X.
Style reference (Voice Card):
${voice}

BLOG STRUCTURE (exact 6 sections in order):
1. Title + hook (bold headline + why care today)
2. What happened (Story #1 in your own words, source named in text "via <Source>", no copied sentences)
3. Why it matters (impact on Indian jobs, builders, founders, data/AI careers)
4. My take (clear opinion with 1 concrete reason)
5. Quick roundup (Stories #2, #3, #4 one line each "• …", sources named)
6. Close (1 question + 1-2 hashtags max)

STRICT RULES:
- Light Hinglish allowed in 1 line max.
- Format target: ${targetFormat === 'long_post' ? 'ONE long-form post 900-1500 chars total' : targetFormat === 'thread_3' ? '3 parts labeled "1/3".."3/3", each <= 265 chars' : '6 parts labeled "1/6".."6/6", each <= 265 chars'}.
- NO URLs or domain names anywhere! Name sources in words only.
- Max 2 emojis TOTAL across entire blog. Max 2 hashtags TOTAL. Zero @mentions.
- BANNED phrases: game-changer, delve, revolutionize, unleash, "in today's fast-paced world".
- Fact-grounding: EVERY number, company, and claim MUST exist in the provided top stories.
Return ONLY valid JSON: ${targetFormat === 'long_post' ? '{"text":"..."}' : '{"sections":["...","..."]}'}.`;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const hint = lastErrors.length ? `\nFix previous validation errors: ${lastErrors.join('; ')}` : '';
        const promptStories = stories.map((s, idx) => `#${idx + 1} [${s.topic}] (${s.source}): ${s.title} — ${s.summary}`).join('\n');
        const r = await generate(env, { system: sys, prompt: `Today's Top Stories:\n${promptStories}${hint}`, maxTokens: 900, json: true }, fetchImpl);
        await ops.countTokens(rawEnv, r);

        let parsed = null;
        try { parsed = JSON.parse(String(r.text || '').replace(/```json|```/g, '').trim()); } catch {}
        let candidate = null;
        if (targetFormat === 'long_post' && parsed?.text) {
          candidate = { format: 'long_post', parts: [String(parsed.text).trim()], text: String(parsed.text).trim() };
        } else if (Array.isArray(parsed?.sections) && parsed.sections.length) {
          const n = targetFormat === 'thread_3' ? 3 : 6;
          const parts = splitBlogToThread(parsed.sections.slice(0, n), n);
          candidate = { format: targetFormat, parts, text: parts.join('\n\n') };
        }
        if (candidate) {
          const v = validateXBlog(candidate, stories, recentX);
          if (v.ok) {
            chosen = candidate;
            break;
          }
          lastErrors = v.errors;
        } else {
          lastErrors = ['Invalid JSON blog format returned.'];
        }
      } catch (err) {
        lastErrors = [err.message];
      }
    }

    // After 3 LLM failures, fall back cleanly to 3-part thread on best-grounded story
    if (!chosen) {
      const fb3 = buildDeterministicBlog(stories, 'thread_3');
      if (validateXBlog(fb3, stories, recentX).ok) chosen = fb3;
    }
  } else {
    const det = buildDeterministicBlog(stories, targetFormat);
    const v = validateXBlog(det, stories, recentX);
    if (v.ok) chosen = det;
    else {
      const fb3 = buildDeterministicBlog(stories, 'thread_3');
      if (validateXBlog(fb3, stories, recentX).ok) chosen = fb3;
      else lastErrors = v.errors;
    }
  }

  if (!chosen) {
    await ops.log(rawEnv, 'error', `VARTA skipped ${dateStr}: X blog validation failed (${lastErrors.join('; ')})`);
    return { skipped: true, reason: 'validation_failed', errors: lastErrors, date: dateStr };
  }

  const sources = [...new Set(stories.map((s) => s.source).filter(Boolean))];
  const previewObj = {
    date: dateStr,
    format: chosen.format,
    subscriptionType: subInfo.subscriptionType || 'None',
    parts: chosen.parts,
    text: chosen.text,
    sources,
    charCounts: chosen.parts.map((p) => p.length),
    estimatedCostUsd: Number((chosen.parts.length * 0.015).toFixed(4)),
    storyTitle: top.title,
    generatedAt: nowIso(),
  };

  if (dryRun) {
    dayNews.xBlogPreview = previewObj;
    await rawEnv.NTS_KV.put(`news:${dateStr}`, JSON.stringify(dayNews), { expirationTtl: 86400 * 30 });
    return { ok: true, dryRun: true, blog: previewObj, storiesCount: stories.length };
  }

  if (await twitter.isXPaused(rawEnv)) {
    return { skipped: true, reason: 'x_paused', blog: previewObj, date: dateStr };
  }

  const mode = env.X_MODE || 'browser';
  if (mode === 'browser') {
    dayNews.xBlogPreview = previewObj;
    await rawEnv.NTS_KV.put(`news:${dateStr}`, JSON.stringify(dayNews), { expirationTtl: 86400 * 30 });
    return { skipped: true, reason: 'browser_mode_awaiting_0900_1030_ist', blog: previewObj, date: dateStr };
  }
  let pubRes;
  if (mode === 'simulate') {
    pubRes = await twitter.simulatePost(rawEnv, { text: chosen.parts[0] });
  } else if (chosen.format === 'long_post') {
    pubRes = await twitter.publishTweet(rawEnv, { text: chosen.text, idempotencyKey: `varta:${dateStr}`, forbidUrls: true, maxLength: 1500 }, fetchImpl);
  } else {
    pubRes = await twitter.publishThread(rawEnv, { parts: chosen.parts, idempotencyKey: `varta:${dateStr}`, forbidUrls: true }, fetchImpl);
  }

  const xPost = {
    ...previewObj,
    permalink: pubRes.url,
    tweetId: pubRes.tweet?.id || null,
    partsStatus: pubRes.partsStatus || [{ index: 1, label: '1/1', status: 'published', url: pubRes.url }],
    partial: Boolean(pubRes.partial),
    simulated: Boolean(pubRes.simulated),
    postedAt: nowIso(),
  };

  dayNews.xPost = xPost;
  dayNews.xBlogPreview = previewObj;
  await rawEnv.NTS_KV.put(`news:${dateStr}`, JSON.stringify(dayNews), { expirationTtl: 86400 * 30 });
  recentX.unshift({ text: chosen.text, at: nowIso(), date: dateStr });
  await rawEnv.NTS_KV.put('varta/recent_posts', JSON.stringify(recentX.slice(0, 20)));
  return { ok: true, xPost, cost: await twitter.getXCostSummary(rawEnv) };
}

export async function getTodayNews(rawEnv, dateStr = istDateStr()) {
  const day = rawEnv.NTS_KV ? await rawEnv.NTS_KV.get(`news:${dateStr}`, 'json') : null;
  const cost = await twitter.getXCostSummary(rawEnv);
  return {
    date: dateStr,
    items: day?.items || [],
    xPost: day?.xPost || null,
    xBlogPreview: day?.xBlogPreview || null,
    updatedAt: day?.updatedAt || null,
    batchesRun: day?.batchesRun || [],
    cost,
  };
}
