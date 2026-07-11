import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useStreak } from './useStreak';
import { fetchFeedStream, postConstituentVote, fetchOfficialScorecard } from '../services/api';
import { formatResult } from '../utils';
import './FeedV1.css';

const HOURS_24_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 50;
const LAST_VISIT_KEY = 'politiscore_last_visit';

function relativeFromIso(iso) {
  if (!iso) return '';
  const ts = new Date(iso);
  const ms = Date.now() - ts.getTime();
  if (Number.isNaN(ms)) return '';
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  if (days < 30) return `${Math.floor(days / 7)} week${Math.floor(days / 7) === 1 ? '' : 's'} ago`;
  if (days < 365) return `${Math.floor(days / 30)} month${Math.floor(days / 30) === 1 ? '' : 's'} ago`;
  return `${Math.floor(days / 365)} year${Math.floor(days / 365) === 1 ? '' : 's'} ago`;
}

function relativeFromDate(date) {
  if (!date) return '';
  // backend date column is YYYY-MM-DD; normalise to local noon to dodge TZ flips
  const iso = typeof date === 'string' && date.length === 10 ? `${date}T12:00:00` : date;
  return relativeFromIso(iso);
}

function activityIcon(activity_type, vote_position) {
  if (activity_type === 'vote') {
    if ((vote_position || '').toLowerCase().startsWith('y')) return '✅';
    if ((vote_position || '').toLowerCase().startsWith('n')) return '❌';
    return '🗳️';
  }
  if (activity_type === 'bill_sponsored') return '📜';
  if (activity_type === 'bill_cosponsored') return '🤝';
  if (activity_type === 'committee') return '🏛️';
  return '📰';
}

// Pill styling for the vote-position chip on the stream card. "Not Voting"
// must be matched before "Nay" because both start with "n".
function voteBadgeStyle(vote_position) {
  const v = (vote_position || '').toLowerCase().trim();
  if (!v) return null;
  if (v.startsWith('not')) return { bg: '#f1f5f9', fg: '#64748b', text: '~ Not Voting' };
  if (v.startsWith('y'))   return { bg: '#dcfce7', fg: '#15803d', text: '✓ Yea' };
  if (v.startsWith('n'))   return { bg: '#fee2e2', fg: '#b91c1c', text: '✗ Nay' };
  if (v.startsWith('p'))   return { bg: '#f1f5f9', fg: '#64748b', text: '~ Present' };
  return null;
}

// "2026-04-23" → "Apr 23, 2026". Anchored at local noon so a UTC date
// doesn't slide a day on negative timezones.
function formatAbsoluteDate(date) {
  if (!date) return '';
  const iso = typeof date === 'string' && date.length === 10 ? `${date}T12:00:00` : date;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function levelBadge(level) {
  const v = (level || '').toLowerCase();
  if (v === 'federal') return { label: 'FEDERAL', color: '#7c3aed' };
  if (v === 'state') return { label: 'STATE', color: '#0891b2' };
  if (v === 'local') return { label: 'LOCAL', color: '#16a34a' };
  return null;
}

// ---------------------------------------------------------------------------
// WelcomeBack header (unchanged from prior implementation)
// ---------------------------------------------------------------------------

function WelcomeBack({ userName, lastVisitIso, streak }) {
  if (!lastVisitIso) return null;
  const ms = Date.now() - new Date(lastVisitIso).getTime();
  if (Number.isNaN(ms) || ms < HOURS_24_MS) return null;
  const tone = ms > 7 * HOURS_24_MS * 24 ? "It's been a while." : `Welcome back, ${userName || 'voter'}.`;
  return (
    <header className="fcv1-welcome">
      <div className="fcv1-welcome-text">
        <h1 className="fcv1-welcome-title">{tone}</h1>
        <p className="fcv1-welcome-sub">Latest activity from your reps, newest first.</p>
      </div>
      {streak > 1 && (
        <div className="fcv1-streak" title={`${streak}-day visit streak`}>
          <span className="fcv1-streak-icon">🔥</span>
          <span className="fcv1-streak-count">{streak}</span>
          <span className="fcv1-streak-label">day streak</span>
        </div>
      )}
    </header>
  );
}

// ---------------------------------------------------------------------------
// Stream card — bills, votes, committees, local Legistar — one shape
// ---------------------------------------------------------------------------

// Short, scannable headline: "<Who> voted YEA on <Bill#>".
// Falls back to "acted on" when vote_position is missing/null.
function buildShortTitle(item) {
  // Law-centric card: the actor isn't a person, it's the statute itself.
  // Skip the "{who} acted" template and lead with the DB title (already
  // shaped as "New FL law (Ch. YYYY-N): <subject>" by the backfill).
  if (item.card_type === 'new_law' && item.title) {
    return item.title;
  }
  const who = item.official_name || 'Official';
  const bill = item.bill_number ? ` on ${item.bill_number}` : '';
  if (item.activity_type === 'vote') {
    if (item.vote_position) {
      const pos = item.vote_position.toLowerCase();
      let display = item.vote_position.toUpperCase();
      if (pos.startsWith('y')) display = 'YEA';
      else if (pos.startsWith('n') && !pos.startsWith('not')) display = 'NAY';
      return `${who} voted ${display}${bill}`;
    }
    return `${who} acted${bill}`;
  }
  if (item.activity_type === 'bill_sponsored' || item.activity_type === 'bill_cosponsored') {
    const verb = item.activity_type === 'bill_cosponsored' ? 'cosponsored' : 'sponsored';
    return item.bill_number ? `${who} ${verb} ${item.bill_number}` : `${who} ${verb} a bill`;
  }
  // Graceful fallback for future/unknown card types: if there's no
  // official to frame the action around, prefer the card's own title
  // over "Official acted" (which reads like a data bug to users).
  if (!item.official_name && item.title) {
    return item.title;
  }
  return `${who} acted${bill}`;
}

// Small inline metric pill row rendered under the card headline. Renders
// nothing when the official has no scored metrics on file. Kept intentionally
// minimal — a single subdued rating badge + label per metric — so the card's
// primary visual affordance stays the headline + click target. The full
// expandable MetricsPills component (App.js) is used on the profile page.
function CardMetricPills({ metrics }) {
  if (!Array.isArray(metrics) || metrics.length === 0) return null;
  // Prefer scored metrics; drop no_data placeholders. Cap at 2 to avoid
  // dominating the card visually.
  const scored = metrics.filter((m) => m && m.rating && m.rating !== 'no_data');
  const top = scored.slice(0, 2);
  if (top.length === 0) return null;
  const ratingColor = (r) => {
    const key = (r || '').toLowerCase();
    if (key === 'excellent') return { bg: '#dcfce7', fg: '#166534' };
    if (key === 'good')      return { bg: '#e0f2fe', fg: '#075985' };
    if (key === 'average')   return { bg: '#f1f5f9', fg: '#475569' };
    if (key === 'poor')      return { bg: '#fef3c7', fg: '#92400e' };
    if (key === 'very_poor' || key === 'critical') return { bg: '#fee2e2', fg: '#991b1b' };
    return { bg: '#f1f5f9', fg: '#475569' };
  };
  return (
    <div style={{
      display: 'flex', flexWrap: 'wrap', gap: '0.3rem',
      marginTop: '0.35rem',
    }}>
      {top.map((m, i) => {
        const c = ratingColor(m.rating);
        const val = (m.value != null) ? String(m.value) : '';
        const unit = m.unit || '';
        return (
          <span
            key={m.key || i}
            title={`${m.label || m.key}: ${val}${unit}`}
            style={{
              fontSize: '0.68rem', fontWeight: 700,
              padding: '2px 7px', borderRadius: '999px',
              background: c.bg, color: c.fg,
              whiteSpace: 'nowrap', maxWidth: '100%',
              overflow: 'hidden', textOverflow: 'ellipsis',
            }}
          >
            {(m.label || m.key)}: {val}{unit}
          </span>
        );
      })}
    </div>
  );
}

export function StreamCard({ item, onVote, onOpenProfile, metrics }) {
  const [pending, setPending] = useState(false);
  const [myPosition, setMyPosition] = useState(null);
  // 2 lines by default; Expand opens it to a 5-line clamp. No collapse toggle.
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const summaryRef = useRef(null);
  const [counts, setCounts] = useState({
    support: Number(item.support_count) || 0,
    oppose: Number(item.oppose_count) || 0,
    neutral: Number(item.neutral_count) || 0,
  });

  // Prefer the title written by the feed-card writer ("seconded", "moved",
  // etc. carry meaning the reconstructed verb-from-activity_type can't). Fall
  // back to the reconstructed headline only when the card lacks a title.
  const leadTitle = (item.title && item.title.trim()) || buildShortTitle(item);
  // Prefer the safe title-derived `description` field. The legacy
  // `plain_english_summary` alias was dropped from the API because the
  // underlying legislative_activity column was LLM-hallucinated; the feed
  // stream always populated `description` from the phase1 mapper (title +
  // status), so switching keys preserves the visible content without ever
  // touching the tainted column.
  const fullSummary = (item.description && item.description.trim()) || '';

  const lvl = levelBadge(item.official_level);
  const icon = activityIcon(item.activity_type, item.vote_position);
  const when = relativeFromDate(item.date);
  const absDate = formatAbsoluteDate(item.date);
  const voteBadge = item.activity_type === 'vote' ? voteBadgeStyle(item.vote_position) : null;

  // Show the Expand button only when the 2-line clamp would actually hide
  // text. Re-measure when the summary or clamp state changes.
  useEffect(() => {
    const el = summaryRef.current;
    if (!el || !fullSummary) {
      setOverflows(false);
      return;
    }
    setOverflows(el.scrollHeight > el.clientHeight + 1);
  }, [fullSummary, expanded]);

  const handleVote = async (e, position) => {
    if (e && e.stopPropagation) e.stopPropagation();
    if (pending) return;
    setPending(true);
    setCounts((c) => {
      const next = { ...c };
      if (myPosition && next[myPosition] > 0) next[myPosition] -= 1;
      next[position] = (next[position] || 0) + 1;
      return next;
    });
    setMyPosition(position);
    const result = await onVote({
      officialId: item.official_id,
      feedCardId: item.id,
      position,
    });
    setPending(false);
    if (result && result.success && result.data) {
      setCounts({
        support: result.data.support_count || 0,
        oppose: result.data.oppose_count || 0,
        neutral: result.data.neutral_count || 0,
      });
    }
  };

  // Share this card: Web Share API with a clipboard fallback. Payload is
  // the card headline plus a permalink back to this specific card.
  const shareCard = async (e) => {
    if (e && e.stopPropagation) e.stopPropagation();
    const permalink = `${window.location.origin}/card/${item.id}`;
    const shareText = `${leadTitle}\n${permalink}`;
    if (navigator.share) {
      try { await navigator.share({ text: shareText, url: permalink }); } catch (_) {}
      return;
    }
    if (navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(shareText);
        alert('Link copied to clipboard!');
      } catch (_) {}
    }
  };


  const totalVotes = counts.support + counts.oppose + counts.neutral;

  return (
    <article className="fcv1-stream-card">
      <div className="fcv1-stream-top">
        <span className="fcv1-card-icon" aria-hidden="true">{icon}</span>
        <div className="fcv1-stream-title-block">
          {(lvl || voteBadge) && (
            <div className="fcv1-stream-meta-top">
              {lvl && (
                <span className="fcv1-stream-level" style={{ color: lvl.color, borderColor: lvl.color + '66' }}>
                  {lvl.label}
                </span>
              )}
              {voteBadge && (
                <span
                  style={{
                    background: voteBadge.bg,
                    color: voteBadge.fg,
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: '999px',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {voteBadge.text}
                </span>
              )}
            </div>
          )}
          {onOpenProfile && item.official_id && item.official_name ? (
            <button
              type="button"
              className="fcv1-stream-title-btn"
              onClick={(e) => {
                if (e && e.stopPropagation) e.stopPropagation();
                onOpenProfile({
                  id: item.official_id,
                  name: item.official_name,
                  level: item.official_level,
                });
              }}
              aria-label={`Open profile for ${item.official_name}`}
              style={{
                background: 'transparent',
                border: 0,
                padding: 0,
                margin: 0,
                textAlign: 'left',
                cursor: 'pointer',
                color: 'inherit',
                font: 'inherit',
                width: '100%',
              }}
            >
              <h3 className="fcv1-stream-title fcv1-stream-title--linked">{leadTitle}</h3>
            </button>
          ) : (
            <h3 className="fcv1-stream-title">{leadTitle}</h3>
          )}
          {item.bill_number && (
            <div className="fcv1-stream-bill">{item.bill_number}</div>
          )}
          <CardMetricPills metrics={metrics} />
          {fullSummary && (
            <>
              <p
                ref={summaryRef}
                className={`fcv1-stream-summary-text${expanded ? ' is-expanded' : ''}`}
              >
                {fullSummary}
              </p>
              {overflows && !expanded && (
                <button
                  type="button"
                  className="fcv1-stream-expand-btn"
                  onClick={() => setExpanded(true)}
                >
                  Expand
                </button>
              )}
            </>
          )}
          {(item.source_url || item.id) && (
            <div className="fcv1-stream-source-row">
              {item.source_url && (
                <a
                  href={item.source_url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="fcv1-stream-source-link"
                >
                  Source →
                </a>
              )}
              {item.id && (
                <>
                  {item.source_url && <span className="fcv1-stream-source-sep"> · </span>}
                  <button
                    type="button"
                    onClick={shareCard}
                    className="fcv1-card-share-btn"
                    aria-label="Share this card"
                  >
                    Share ↗
                  </button>
                </>
              )}
            </div>
          )}
          <div className="fcv1-stream-meta-bot">
            {absDate && (
              <span className="fcv1-stream-time" title={when}>{absDate}</span>
            )}
            {(item.result || item.status) && (
              <span className="fcv1-stream-status">· {formatResult(item.result, item.status)}</span>
            )}
          </div>
        </div>
      </div>

      <div className="fcv1-stream-vote-row">
        <button
          className={`fcv1-vote-btn fcv1-vote-support ${myPosition === 'support' ? 'is-active' : ''}`}
          onClick={(e) => handleVote(e, 'support')}
          disabled={pending}
        >
          👍 Support {counts.support > 0 && <span className="fcv1-vote-count">{counts.support}</span>}
        </button>
        <button
          className={`fcv1-vote-btn fcv1-vote-oppose ${myPosition === 'oppose' ? 'is-active' : ''}`}
          onClick={(e) => handleVote(e, 'oppose')}
          disabled={pending}
        >
          👎 Oppose {counts.oppose > 0 && <span className="fcv1-vote-count">{counts.oppose}</span>}
        </button>
        <button
          className={`fcv1-vote-btn fcv1-vote-neutral ${myPosition === 'neutral' ? 'is-active' : ''}`}
          onClick={(e) => handleVote(e, 'neutral')}
          disabled={pending}
        >
          😐 Neutral {counts.neutral > 0 && <span className="fcv1-vote-count">{counts.neutral}</span>}
        </button>
        {totalVotes > 0 && (
          <span className="fcv1-vote-total">{totalVotes} vote{totalVotes === 1 ? '' : 's'}</span>
        )}
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Skeleton + error
// ---------------------------------------------------------------------------

function FeedSkeleton() {
  return (
    <div className="fcv1-skeleton">
      <div className="fcv1-skel-row">
        <div className="fcv1-skel-card" />
        <div className="fcv1-skel-card" />
        <div className="fcv1-skel-card" />
      </div>
    </div>
  );
}

function FeedError({ onRetry, msg }) {
  return (
    <div className="fcv1-error">
      <p>{msg || 'Could not load feed.'}</p>
      <button onClick={onRetry} className="fcv1-error-btn">Tap to retry</button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Top-level component — single chronological stream with infinite scroll
// ---------------------------------------------------------------------------

// Group consecutive cards from the same official (vote streaks tend to come
// in batches). Returns array of either {kind:'single', item} or
// {kind:'group', who, level, items:[...]}.
function groupByOfficial(items) {
  const out = [];
  let buf = [];
  const flush = () => {
    if (buf.length === 0) return;
    if (buf.length === 1) out.push({ kind: 'single', item: buf[0] });
    else out.push({ kind: 'group', who: buf[0].official_name, level: buf[0].official_level, items: buf });
    buf = [];
  };
  for (const it of items) {
    if (buf.length && buf[0].official_name === it.official_name && buf[0].activity_type === 'vote' && it.activity_type === 'vote') {
      buf.push(it);
    } else {
      flush();
      buf = [it];
    }
  }
  flush();
  return out;
}

function GroupedVotes({ group, onVote, onOpenProfile, metricsByOfficial }) {
  // Default-open so the cards inside the group are immediately visible. The
  // prior default of `false` was the root cause of "300 items loaded, nothing
  // visible" — consecutive votes from one official all collapsed into a
  // single title button. The toggle still works for users who want to fold
  // a long streak back up.
  const [open, setOpen] = useState(true);
  return (
    <div className="fcv1-stream-card">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        style={{display:'flex', justifyContent:'space-between', alignItems:'center', width:'100%', padding:'0.5rem 0', background:'transparent', border:'none', cursor:'pointer', color:'var(--text)', fontWeight:800, fontSize:'0.95rem'}}
      >
        <span>{group.who} — {group.items.length} recent vote{group.items.length === 1 ? '' : 's'}</span>
        <span aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div style={{display:'flex', flexDirection:'column', gap:'0.6rem', marginTop:'0.5rem'}}>
          {group.items.map((it) => (
            <StreamCard
              key={it.id}
              item={it}
              onVote={onVote}
              onOpenProfile={onOpenProfile}
              metrics={metricsByOfficial ? metricsByOfficial[it.official_id] : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function FeedV1({ zip, userName, onOpenProfile }) {
  const streak = useStreak();
  const [items, setItems] = useState([]);
  const [nextOffset, setNextOffset] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [lastVisitAtLoad, setLastVisitAtLoad] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [levelFilter, setLevelFilter] = useState('all');
  // Metrics per official for inline card pills. Populated by a single
  // effect that fans out one /officials/{id}/metrics request per unique
  // official_id in the current items window. Cached by id so pagination
  // (Load more) never re-fetches an official we've already seen this
  // session. Fetch failures leave the map entry unset; the card just
  // renders without a pill row (identical to "no metrics on file").
  const [metricsByOfficial, setMetricsByOfficial] = useState({});

  // First page
  useEffect(() => {
    if (!zip) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setItems([]);
    setNextOffset(null);
    try { setLastVisitAtLoad(localStorage.getItem(LAST_VISIT_KEY) || null); } catch (_) {}

    fetchFeedStream(zip, { limit: PAGE_SIZE, offset: 0 })
      .then((res) => {
        if (cancelled) return;
        if (!res.success || !res.data) {
          setError(res.error || 'Could not load feed.');
          return;
        }
        setItems(res.data.items || []);
        setNextOffset(res.data.next_offset);
        try { localStorage.setItem(LAST_VISIT_KEY, new Date().toISOString()); } catch (_) {}
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [zip, reloadTick]);

  const loadMore = useCallback(() => {
    if (!zip || loadingMore || nextOffset == null) return;
    setLoadingMore(true);
    fetchFeedStream(zip, { limit: PAGE_SIZE, offset: nextOffset })
      .then((res) => {
        if (!res.success || !res.data) return;
        setItems((prev) => [...prev, ...(res.data.items || [])]);
        setNextOffset(res.data.next_offset);
      })
      .finally(() => setLoadingMore(false));
  }, [zip, loadingMore, nextOffset]);

  const onVote = useCallback(async ({ officialId, feedCardId, position }) => {
    return await postConstituentVote({ officialId, feedCardId, position });
  }, []);

  // Batch-fetch scorecard metrics for every official_id currently in items
  // that we haven't fetched yet. One request per unique official;
  // parallelized. Fires on every items change (initial load + Load more).
  // Failures are silent (map entry stays unset) — the pill row simply
  // doesn't render, same visual as "no metrics on file".
  //
  // NOTE: uses /accountability-scorecard rather than /metrics because the
  // scorecard shape carries per-official `performance_rating` fields the
  // pill component needs to color-code and filter no_data rows. The
  // /metrics endpoint returns county-level state stats (e.g. FL's overall
  // grad rate), which isn't per-official and would misrepresent the card.
  useEffect(() => {
    const uniqueIds = Array.from(new Set(
      (items || [])
        .map((it) => it && it.official_id)
        .filter((id) => id != null && !(id in metricsByOfficial))
    ));
    if (uniqueIds.length === 0) return;
    let cancelled = false;
    Promise.all(uniqueIds.map((id) =>
      fetchOfficialScorecard(id)
        .then((res) => [id, (res && res.data && Array.isArray(res.data.metrics)) ? res.data.metrics : []])
        .catch(() => [id, []])
    )).then((pairs) => {
      if (cancelled) return;
      setMetricsByOfficial((prev) => {
        const next = { ...prev };
        for (const [id, list] of pairs) next[id] = list;
        return next;
      });
    });
    return () => { cancelled = true; };
  }, [items, metricsByOfficial]);

  if (loading) {
    return (
      <div className="tab-content fcv1-root">
        <WelcomeBack userName={userName} lastVisitIso={lastVisitAtLoad} streak={streak} />
        <FeedSkeleton />
      </div>
    );
  }
  if (error) {
    return (
      <div className="tab-content fcv1-root">
        <FeedError onRetry={() => setReloadTick((n) => n + 1)} msg={error} />
      </div>
    );
  }

  return (
    <div className="tab-content fcv1-root">
      <WelcomeBack userName={userName} lastVisitIso={lastVisitAtLoad} streak={streak} />

      {items.length === 0 ? (
        <div className="fcv1-empty-stream">
          <p>No legislative activity yet for ZIP {zip}.</p>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-3)' }}>
            We're tracking your federal, state, and local reps. Bills they introduce and votes they cast
            will appear here as they happen.
          </p>
        </div>
      ) : (() => {
        // Level filtering. The State pill matches BOTH 'state' and 'statewide'
        // because governor/AG/CFO/state-senate ingest paths fill the column
        // inconsistently. 'all' returns items as-is (including null-level
        // entries, since we have no level claim either way).
        const filtered = (() => {
          if (levelFilter === 'all') return items;
          return items.filter((it) => {
            const lvl = (it.official_level || '').toLowerCase();
            if (levelFilter === 'state') return lvl === 'state' || lvl === 'statewide';
            return lvl === levelFilter;
          });
        })();
        // Diagnostic for "feed shows N items but renders nothing" reports —
        // confirms whether the filter dropped them vs a render bug downstream.
        // eslint-disable-next-line no-console
        console.debug('[FeedV1] levelFilter=%s items=%d filtered=%d', levelFilter, items.length, filtered.length);
        const newSinceLastVisit = lastVisitAtLoad
          ? filtered.filter((it) => it.date && new Date(it.date) > new Date(lastVisitAtLoad)).length
          : 0;
        const grouped = groupByOfficial(filtered);
        const filterLabel = ({all:'all-levels', federal:'federal', state:'state', local:'local'})[levelFilter] || levelFilter;
        return (
          <>
            {newSinceLastVisit > 0 && (
              <div style={{margin:'0 0 0.6rem', padding:'0.6rem 0.85rem', background:'#eef2ff', border:'1px solid #c7d2fe', borderRadius:'0.65rem', color:'#4338ca', fontSize:'0.85rem', fontWeight:700}}>
                {newSinceLastVisit} new vote{newSinceLastVisit === 1 ? '' : 's'} since your last visit
              </div>
            )}
            <div style={{display:'flex', gap:'0.35rem', flexWrap:'wrap', marginBottom:'0.6rem'}}>
              {[
                {id:'all',     label:'All levels'},
                {id:'federal', label:'Federal'},
                {id:'state',   label:'State'},
                {id:'local',   label:'Local'},
              ].map((f) => {
                const active = levelFilter === f.id;
                return (
                  <button
                    key={f.id}
                    onClick={() => setLevelFilter(f.id)}
                    style={{
                      padding:'0.3rem 0.7rem', borderRadius:999, cursor:'pointer',
                      border:`1px solid ${active ? '#6366f1' : 'var(--border, #e2e8f0)'}`,
                      background: active ? '#eef2ff' : 'var(--surface, #fff)',
                      color: active ? '#4338ca' : 'var(--text-2, #475569)',
                      fontWeight: active ? 800 : 600, fontSize:'0.78rem',
                    }}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>
            {filtered.length === 0 ? (
              // Without this, a filter that matches nothing (e.g. "State"
              // when the recent-50 are all federal-level Senate votes)
              // renders an empty stream list — looks indistinguishable from
              // a broken page. Tell the user the filter is working but empty.
              <div className="fcv1-empty-stream" style={{padding:'1.25rem 1rem'}}>
                <p style={{margin:0, fontWeight:700, color:'var(--text-1, #0f172a)'}}>
                  No {filterLabel} activity in your recent feed.
                </p>
                <p style={{fontSize:'0.85rem', color:'var(--text-3, #64748b)', marginTop:'0.4rem'}}>
                  Switch to <strong>All levels</strong> or try "Load more" — your reps at this level may have older activity that hasn't surfaced in the most recent {items.length} item{items.length === 1 ? '' : 's'} yet.
                </p>
              </div>
            ) : (
              <div className="fcv1-stream-list">
                {grouped.map((g, i) =>
                  g.kind === 'group'
                    ? <GroupedVotes key={`g-${i}-${g.who}`} group={g} onVote={onVote} onOpenProfile={onOpenProfile} metricsByOfficial={metricsByOfficial} />
                    : <StreamCard key={g.item.id} item={g.item} onVote={onVote} onOpenProfile={onOpenProfile} metrics={metricsByOfficial[g.item.official_id]} />
                )}
              </div>
            )}
          </>
        );
      })()}

      {nextOffset != null && items.length > 0 && (
        <button
          className="fcv1-loadmore-btn"
          onClick={loadMore}
          disabled={loadingMore}
        >
          {loadingMore ? 'Loading…' : 'Load more'}
        </button>
      )}

      <footer className="fcv1-footer">
        <div className="fcv1-footer-meta">
          ZIP {zip} · {items.length} item{items.length === 1 ? '' : 's'} loaded
        </div>
      </footer>
    </div>
  );
}
