import React, { useEffect, useMemo, useState } from 'react';
import { StreamCard } from './FeedV1';
import { fetchFeedCardById, postConstituentVote } from '../services/api';
import './FeedV1.css';

/**
 * Standalone view for /card/:id. Fetches a single feed_card unscoped by ZIP
 * and renders it via the same StreamCard component the main feed uses, so
 * a shared link opens to the exact same card layout the sharer saw.
 *
 * No user_id or auth is required to view — the /feed/card/{id} endpoint is
 * intentionally public so a share link is openable in any browser session.
 */
export default function CardPermalink({ cardId, onBack }) {
  const [state, setState] = useState({ loading: true, item: null, error: null, notFound: false });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await fetchFeedCardById(cardId);
      if (cancelled) return;
      if (res.notFound) {
        setState({ loading: false, item: null, error: null, notFound: true });
        return;
      }
      if (!res.success) {
        setState({ loading: false, item: null, error: res.error || 'Failed to load', notFound: false });
        return;
      }
      setState({ loading: false, item: res.data, error: null, notFound: false });
    })();
    return () => { cancelled = true; };
  }, [cardId]);

  // Vote path mirrors the wiring in useFeedV1: send the vote to the same
  // /feed/vote endpoint. A shared-link viewer can still weigh in.
  const handleVote = async ({ officialId, feedCardId, position }) => {
    return postConstituentVote({ officialId, feedCardId, position });
  };

  return (
    <div style={styles.wrap}>
      <button type="button" onClick={onBack} style={styles.back}>← Back to feed</button>
      {state.loading && <p style={styles.status}>Loading…</p>}
      {state.notFound && (
        <p style={styles.status}>
          This card is no longer available. It may have been superseded by a newer update.
        </p>
      )}
      {state.error && <p style={styles.status}>Couldn't load this card: {state.error}</p>}
      {state.item && (
        <>
          <div className="fcv1-stream">
            <StreamCard item={state.item} onVote={handleVote} />
          </div>
          <ZipCta />
        </>
      )}
    </div>
  );
}

// Passive growth CTA below the card. Never gates viewing — the card is
// visible regardless — just offers the visitor a way into their local
// feed. Stores ZIP under the same key App.js reads on load
// (localStorage.politiscore_zip) and redirects to /, so the main app
// picks up the ZIP without a re-onboarding round-trip.
function ZipCta() {
  const [zip, setZip] = useState('');
  const [error, setError] = useState('');
  const alreadySet = useMemo(() => {
    try { return !!localStorage.getItem('politiscore_zip'); }
    catch (_) { return false; }
  }, []);

  const submit = (e) => {
    e.preventDefault();
    const clean = (zip || '').trim();
    if (clean.length !== 5 || !/^\d{5}$/.test(clean)) {
      setError('Enter a 5-digit ZIP.');
      return;
    }
    try { localStorage.setItem('politiscore_zip', clean); } catch (_) {}
    window.location.href = '/';
  };

  return (
    <section style={ctaStyles.wrap} aria-label="See what's happening in your area">
      <h2 style={ctaStyles.heading}>See what's happening in your area</h2>
      <p style={ctaStyles.sub}>
        {alreadySet
          ? 'Back to your local feed.'
          : 'Enter your ZIP and we\u2019ll show you the officials and votes in your area.'}
      </p>
      {alreadySet ? (
        <button type="button" onClick={() => { window.location.href = '/'; }} style={ctaStyles.btn}>
          Open my feed →
        </button>
      ) : (
        <form onSubmit={submit} style={ctaStyles.form}>
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={5}
            placeholder="ZIP code"
            value={zip}
            onChange={(e) => { setZip(e.target.value.replace(/\D/g, '').slice(0, 5)); setError(''); }}
            style={ctaStyles.input}
            aria-label="ZIP code"
          />
          <button type="submit" style={ctaStyles.btn}>
            See my feed →
          </button>
        </form>
      )}
      {error && <p style={ctaStyles.err}>{error}</p>}
    </section>
  );
}

const styles = {
  wrap: {
    maxWidth: 640,
    margin: '2rem auto',
    padding: '0 1rem',
  },
  back: {
    background: 'transparent',
    border: 'none',
    color: 'var(--accent)',
    cursor: 'pointer',
    fontSize: '0.9rem',
    padding: '0.25rem 0',
    marginBottom: '1rem',
  },
  status: {
    color: 'var(--text-2)',
    fontSize: '0.9rem',
    marginTop: '1rem',
  },
};

const ctaStyles = {
  wrap: {
    marginTop: '1.5rem',
    padding: '1.25rem 1.25rem 1rem',
    borderRadius: 12,
    background: 'var(--surface-1, rgba(255,255,255,0.03))',
    border: '1px solid var(--border-1, rgba(255,255,255,0.08))',
  },
  heading: {
    margin: 0,
    fontSize: '1rem',
    fontWeight: 700,
    color: 'var(--text-1)',
  },
  sub: {
    marginTop: '0.35rem',
    marginBottom: '0.75rem',
    fontSize: '0.85rem',
    color: 'var(--text-2)',
  },
  form: {
    display: 'flex',
    gap: '0.5rem',
    flexWrap: 'wrap',
  },
  input: {
    flex: '1 1 8rem',
    minWidth: '8rem',
    padding: '0.5rem 0.75rem',
    borderRadius: 8,
    border: '1px solid var(--border-1, rgba(255,255,255,0.15))',
    background: 'var(--surface-2, rgba(255,255,255,0.04))',
    color: 'var(--text-1)',
    fontSize: '0.9rem',
  },
  btn: {
    padding: '0.5rem 1rem',
    borderRadius: 8,
    border: 'none',
    background: 'var(--accent)',
    color: '#fff',
    cursor: 'pointer',
    fontSize: '0.9rem',
    fontWeight: 600,
  },
  err: {
    marginTop: '0.4rem',
    marginBottom: 0,
    color: '#f87171',
    fontSize: '0.8rem',
  },
};
