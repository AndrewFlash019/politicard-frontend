import { supabase, isSupabaseConfigured } from '../lib/supabase';

// Public, read only data. Reads Supabase directly because the backend has no
// endpoint for this table yet.
export async function fetchSheriffActions(county) {
  if (!isSupabaseConfigured || !county) return { success: false, items: [] };
  try {
    const { data, error } = await supabase
      .from('sheriff_disciplinary_actions')
      .select('id,official_id,subject_name,office_title,authority,status,action_date,action_date_label,summary,penalty,source_title,source_url,secondary_source_title,secondary_source_url')
      .eq('county', county)
      .order('action_date', { ascending: false });
    if (error) throw error;
    return { success: true, items: Array.isArray(data) ? data : [] };
  } catch (err) {
    console.error('PolitiScore sheriff actions error:', err);
    return { success: false, items: [] };
  }
}
