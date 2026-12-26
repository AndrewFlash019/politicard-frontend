import React, { useEffect, useState } from 'react';
import { fetchSheriffActions } from '../services/sheriffActions';

/**
 * Official actions panel for a sheriff's profile.
 *
 * Display rules:
 *  1. The stage reached is always shown. An accusation never reads as a finding.
 *  2. Cases that ended with no violation found sit in their own group.
 *  3. Records about other people who held the office are kept apart from this
 *     sheriff's own record, and the person is named on every card.
 *  4. Every card links to the official document.
 *  5. No records means the section is hidden. It never says "clean."
 */

const STATUS = {
  suspended:          { label: 'Suspended', bg: '#fef3c7', fg: '#78350f' },
  removed:            { label: 'Removed from office', bg: '#fee2e2', fg: '#7f1d1d' },
  reinstated:         { label: 'Reinstated', bg: '#dcfce7', fg: '#14532d' },
  closed_no_decision: { label: 'Closed, no decision', bg: '#e2e8f0', fg: '#334155' },
  probable_cause:     { label: 'Probable cause, not a violation finding', bg: '#dbeafe', fg: '#1e3a8a' },
  violation_found:    { label: 'Violation found', bg: '#fee2e2', fg: '#7f1d1d' },
  no_probable_cause:  { label: 'No probable cause', bg: '#dcfce7', fg: '#14532d' },
  dismissed:          { label: 'Dismissed', bg: '#e2e8f0', fg: '#334155' },
  charged:            { label: 'Charged (not a conviction)', bg: '#fef3c7', fg: '#78350f' },
  convicted:          { label: 'Convicted', bg: '#fee2e2', fg: '#7f1d1d' },
  pleaded:            { label: 'Pleaded guilty', bg: '#fee2e2', fg: '#7f1d1d' },
  acquitted:          { label: 'Acquitted', bg: '#dcfce7', fg: '#14532d' },
  resigned:           { label: 'Resigned', bg: '#e2e8f0', fg: '#334155' },
};
const UNKNOWN_STATUS = { label: 'See source', bg: '#f1f5f9', fg: '#334155' };
const NO_VIOLATION = new Set(['no_probable_cause', 'dismissed', 'acquitted']);

// Titles are "Sheriff, Lee County" or "Flagler County Sheriff". The county
// comes from the title because the roster's county column is wrong on a few rows.
export function sheriffCounty(title) {
  const t = String(title || '').trim();
  const m = t.match(/^Sheriff,\s+(.+?)\s+County$/i) || t.match(/^(.+?)\s+County\s+Sheriff$/i);
  return m ? m[1] : null;
}

// "2025-03-07" to "Mar 7, 2025" without a timezone shift.
function formatDate(iso) {
  const [y, m, d] = String(iso || '').slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return '';
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric',
  });
}

export default function SheriffActionsPanel({ officialId, title }) {
  const county = sheriffCounty(title);
  const [rows, setRows] = useState([]);
  const [apiCounty, setApiCounty] = useState(null);

  useEffect(() => {
    setRows([]);
    if (officialId == null || !county) return undefined;
    let cancelled = false;
    fetchSheriffActions(officialId).then((res) => {
      if (cancelled) return;
      setRows(res.items);
      if (res.county) setApiCounty(res.county);
    });
    return () => { cancelled = true; };
  }, [officialId, county]);

  if (rows.length === 0) return null;

  const own = rows.filter((r) => Number(r.official_id) === Number(officialId));
  const others = rows.filter((r) => Number(r.official_id) !== Number(officialId));
  const groups = [
    { heading: 'Actions on record', items: own.filter((r) => !NO_VIOLATION.has(r.status)) },
    { heading: 'Reviewed, no violation found', items: own.filter((r) => NO_VIOLATION.has(r.status)) },
    { heading: `Others who have served as ${apiCounty || county} County sheriff`, items: others },
  ].filter((g) => g.items.length > 0);

  return (
    <section style={wrap} aria-label="Official actions">
      <h3 style={panelTitle}>Official actions</h3>
      <p style={intro}>
        Suspensions, state ethics cases, and criminal cases from government and court records. This list may not be complete.
      </p>
      {groups.map((g) => (
        <div key={g.heading} style={{ marginTop: 12 }}>
          <h4 style={groupTitle}>{g.heading}</h4>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {g.items.map((r) => <ActionCard key={r.id} row={r} />)}
          </div>
        </div>
      ))}
    </section>
  );
}

function ActionCard({ row }) {
  const s = STATUS[row.status] || UNKNOWN_STATUS;
  return (
    <article style={card}>
      <div style={cardTop}>
        <span style={{ ...pill, background: s.bg, color: s.fg }}>{s.label}</span>
        <span style={dateText}>{row.action_date_label}: {formatDate(row.action_date)}</span>
      </div>
      <div style={name}>{row.subject_name}</div>
      <div style={office}>{row.office_title}</div>
      <p style={body}>{row.summary}</p>
      {row.penalty && <p style={{ ...body, fontWeight: 600 }}>{row.penalty}</p>}
      <div style={footer}>
        <span>{row.authority}</span>
        <a href={row.source_url} target="_blank" rel="noopener noreferrer" style={link}>
          {row.source_title} ↗
        </a>
        {row.secondary_source_url && (
          <a href={row.secondary_source_url} target="_blank" rel="noopener noreferrer" style={link}>
            {row.secondary_source_title || 'Second source'} ↗
          </a>
        )}
      </div>
    </article>
  );
}

const wrap = { margin: '0.7rem 1rem', padding: '0.85rem 1rem', background: '#fff', border: '1px solid #cbd5e1', borderRadius: '0.75rem' };
const panelTitle = { margin: 0, fontSize: '0.95rem', fontWeight: 800, color: '#0f172a' };
const intro = { margin: '4px 0 0', fontSize: '0.78rem', color: '#475569', lineHeight: 1.5 };
const groupTitle = { margin: '0 0 6px', fontSize: '0.8rem', fontWeight: 700, color: '#334155' };
const card = { padding: '0.65rem 0.8rem', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '0.55rem' };
const cardTop = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 };
const pill = { padding: '0.15rem 0.55rem', borderRadius: 999, fontSize: '0.72rem', fontWeight: 700 };
const dateText = { fontSize: '0.74rem', color: '#475569' };
const name = { fontSize: '0.88rem', fontWeight: 700, color: '#0f172a' };
const office = { fontSize: '0.74rem', color: '#475569' };
const body = { margin: '6px 0 0', fontSize: '0.8rem', color: '#334155', lineHeight: 1.5 };
const footer = { display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8, paddingTop: 6, borderTop: '1px solid #e2e8f0', fontSize: '0.74rem', color: '#475569' };
const link = { color: '#4338ca', fontWeight: 600, textDecoration: 'none', overflowWrap: 'anywhere' };
