import { useLayoutEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import type { BillingClient } from './service';

const client = supabase as unknown as BillingClient | null;
type Preference = { key: string; selected: boolean; busy: boolean; failed: 'read' | 'write' | null };
const initial = (key: string, busy = false): Preference => ({ key, selected: false, busy, failed: null });

export function useSelfBillingPreference(userId: string | null | undefined, reportIds: readonly string[]) {
  const ids = [...new Set(reportIds.filter(Boolean))].sort().join(',');
  const key = userId && ids && client ? `${userId}:${ids}` : '';
  const [revision, setRevision] = useState(0);
  const activation = useRef<symbol | null>(null);
  const saving = useRef(false);
  const [stored, setStored] = useState<Preference>(() => initial(key, Boolean(key)));
  const state = stored.key === key ? stored : initial(key, Boolean(key));

  useLayoutEffect(() => {
    const active = Symbol();
    activation.current = active;
    saving.current = false;
    setStored(initial(key, Boolean(key)));
    if (client && key) {
      const read = async () => {
        try {
          const result = await client.rpc('get_crew_invoice_preference', { p_timelog_ids: ids.split(',') });
          if (result.error || typeof result.data !== 'boolean') throw new Error('Invalid preference');
          if (activation.current === active) setStored({ ...initial(key), selected: result.data });
        } catch {
          if (activation.current === active) setStored({ ...initial(key), failed: 'read' });
        }
      };
      void read();
    }
    return () => { activation.current = null; };
  }, [ids, key, revision]);

  const save = async (selected: boolean) => {
    if (!client || !key || state.busy || saving.current || !activation.current) return false;
    const active = activation.current;
    saving.current = true;
    setStored({ ...state, busy: true, failed: null });
    try {
      const result = await client.rpc('set_crew_invoice_preference', { p_timelog_ids: ids.split(','), p_self_billing: selected });
      if (result.error || result.data !== selected) throw new Error('Invalid preference');
      if (activation.current !== active) return false;
      setStored({ ...initial(key), selected });
      return true;
    } catch {
      if (activation.current === active) setStored({ ...state, failed: 'write' });
      return false;
    } finally {
      if (activation.current === active) saving.current = false;
    }
  };
  return { ...state, save, reload: () => setRevision(value => value + 1), available: Boolean(key) };
}
