// Sheriff disciplinary actions, served by the FastAPI backend (same data path
// as every other profile section). The backend reads the government-sourced
// sheriff_disciplinary_actions table and scopes by the sheriff's county.
const BASE_URL = process.env.REACT_APP_API_BASE_URL || 'https://politicard-backend.onrender.com';

export async function fetchSheriffActions(officialId) {
  if (officialId == null) return { success: false, county: null, items: [] };
  try {
    const res = await fetch(`${BASE_URL}/officials/${officialId}/disciplinary-actions`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return {
      success: true,
      county: data.county || null,
      items: Array.isArray(data.items) ? data.items : [],
    };
  } catch (err) {
    console.error('PolitiScore sheriff actions error:', err);
    return { success: false, county: null, items: [] };
  }
}
