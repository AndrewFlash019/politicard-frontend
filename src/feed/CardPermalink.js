import React, { useEffect, useState } from 'react';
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
        <div className="fcv1-stream">
          <StreamCard item={state.item} onVote={handleVote} />
        </div>
      )}
    </div>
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
