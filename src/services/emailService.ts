import { isSupabaseConfigured, supabase } from './supabaseClient';

export type EmailEvent =
  | 'login'
  | 'password_changed'
  | 'application_submitted'
  | 'application_reviewed'
  | 'connection_request'
  | 'connection_accepted'
  | 'mentorship_request'
  | 'mentorship_accepted'
  | 'event_registration'
  | 'privacy_request'
  | 'grievance';

/**
 * Asks the server to send a transactional email for something that just happened.
 * Fire-and-forget: it never throws and never blocks the UI. The server re-checks
 * everything against the database before sending, and sends each email once.
 */
export function notify(event: EmailEvent, payload: Record<string, unknown> = {}, accessToken?: string): void {
  if (!isSupabaseConfigured || !supabase || typeof window === 'undefined') return;
  const client = supabase;
  void (async () => {
    try {
      const token = accessToken || (await client.auth.getSession()).data.session?.access_token;
      await fetch('/api/notify', {
        method: 'POST',
        keepalive: true,
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ event, ...payload })
      });
    } catch {
      // Email is best-effort; the action itself already succeeded.
    }
  })();
}
