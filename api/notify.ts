/**
 * Transactional email for Homeo India, sent through Brevo.
 *
 * The browser calls POST /api/notify after something happens (sign-in, an
 * application, a connection request …) and names the row it just created.
 * This function never trusts the request body: it checks the caller's
 * Supabase session, re-reads the row with the service role, confirms it
 * belongs to the caller and is recent, and only then sends. Each email is
 * sent once (sent keys are kept in the recipient's auth app_metadata).
 *
 * Server-only secrets: BREVO_API_KEY, SUPABASE_SERVICE_ROLE_KEY.
 */
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

const SITE = 'https://www.homeoindia.org';
const SENDER = { name: 'Homeo India', email: 'hello@homeoindia.org' };
const TEAM_INBOX = 'hello@homeoindia.org';
const MAX_KEYS = 40;

type Mail = {
  to: string; name?: string; subject: string; heading: string; body: string[];
  cta?: { label: string; url: string }; replyTo?: string;
  /** Internal alerts to the team inbox skip the community sign-off. */
  team?: boolean;
};

/** Every email to a member ends with this. */
const SIGNOFF = [
  'We hope that together we can make a real contribution to homoeopathy and help it grow even better.',
  'Warm regards,',
  'Team Homeo India'
];

function env(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
  });
}

function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

function when(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date();
  return d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' IST';
}

function minutesAgo(iso?: string | null): number {
  if (!iso) return Infinity;
  return (Date.now() - new Date(iso).getTime()) / 60000;
}

/** Body lines are plain text (escaped here); a line starting with "• " becomes a detail row. */
function render(m: Mail): string {
  const lines = m.body.map((l) =>
    l.startsWith('• ')
      ? `<tr><td style="padding:2px 0;color:#334155;font-size:14px;line-height:1.5;">&bull;&nbsp; ${esc(l.slice(2))}</td></tr>`
      : `<tr><td style="padding:8px 0;color:#334155;font-size:15px;line-height:1.6;">${esc(l)}</td></tr>`
  ).join('');
  const cta = m.cta
    ? `<tr><td style="padding:20px 0 8px;"><a href="${esc(m.cta.url)}" style="background:#1F5E8C;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:10px;font-weight:600;font-size:15px;display:inline-block;">${esc(m.cta.label)}</a></td></tr>`
    : '';
  return `<!doctype html><html><body style="margin:0;background:#EAF3FA;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EAF3FA;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;padding:28px;">
<tr><td style="font-size:18px;font-weight:700;color:#1F5E8C;padding-bottom:16px;">Homeo India</td></tr>
<tr><td style="font-size:20px;font-weight:700;color:#0f172a;padding-bottom:4px;">${esc(m.heading)}</td></tr>
${m.name ? `<tr><td style="padding:8px 0 0;color:#334155;font-size:15px;">Hey ${esc(m.name)},</td></tr>` : ''}
${lines}${cta}
${m.team ? '' : `<tr><td style="padding:24px 0 0;color:#334155;font-size:15px;line-height:1.6;">${esc(SIGNOFF[0])}</td></tr>
<tr><td style="padding:16px 0 0;color:#334155;font-size:15px;line-height:1.5;">${esc(SIGNOFF[1])}<br><strong style="color:#1F5E8C;">${esc(SIGNOFF[2])}</strong></td></tr>`}
<tr><td style="padding-top:24px;border-top:1px solid #e2e8f0;color:#64748b;font-size:12px;line-height:1.5;">
This is an automated message from Homeo India (${SITE.replace('https://', '')}). Questions? Reply to this email or write to ${TEAM_INBOX}.
</td></tr></table></td></tr></table></body></html>`;
}

async function send(m: Mail): Promise<void> {
  const key = env('BREVO_API_KEY');
  if (!key) throw new Error('BREVO_API_KEY is not set');
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': key, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: SENDER,
      to: [{ email: m.to, ...(m.name ? { name: m.name } : {}) }],
      replyTo: { email: m.replyTo || TEAM_INBOX },
      subject: m.subject,
      htmlContent: render(m),
      textContent: [m.heading, m.name ? `Hey ${m.name},` : '', ...m.body.map((l) => l.replace(/^• /, '- ')), m.cta ? `${m.cta.label}: ${m.cta.url}` : '', ...(m.team ? [] : [SIGNOFF[0], `${SIGNOFF[1]}\n${SIGNOFF[2]}`])].filter(Boolean).join('\n\n'),
      tags: ['transactional']
    })
  });
  if (!res.ok) throw new Error(`Brevo ${res.status}: ${(await res.text()).slice(0, 300)}`);
  // No addresses in logs: just enough to confirm in Vercel that Brevo accepted it.
  const { messageId } = (await res.json().catch(() => ({}))) as { messageId?: string };
  console.log('[notify] sent', JSON.stringify({ subject: m.subject.slice(0, 60), team: !!m.team, messageId }));
}

// ---------- once-only sending ----------

async function sentKeys(admin: SupabaseClient, userId: string): Promise<{ keys: string[]; meta: Record<string, unknown> }> {
  const { data } = await admin.auth.admin.getUserById(userId);
  const meta = (data?.user?.app_metadata || {}) as Record<string, unknown>;
  const keys = Array.isArray(meta.emails_sent) ? (meta.emails_sent as string[]) : [];
  return { keys, meta };
}

/** Sends `mail` unless `key` was already sent to this user; records the key after sending. */
async function sendOnce(admin: SupabaseClient, userId: string | null, key: string, mail: Mail): Promise<boolean> {
  if (!userId) {
    if (guestSeen.has(key)) return false;
    guestSeen.add(key);
    await send(mail);
    return true;
  }
  const { keys } = await sentKeys(admin, userId);
  if (keys.includes(key)) return false;
  await send(mail);
  // Re-read just before writing so concurrent sends don't drop each other's keys.
  const fresh = await sentKeys(admin, userId);
  const next = [...fresh.keys.filter((k) => k !== key), key].slice(-MAX_KEYS);
  await admin.auth.admin.updateUserById(userId, { app_metadata: { ...fresh.meta, emails_sent: next } });
  return true;
}
const guestSeen = new Set<string>();

// ---------- helpers ----------

async function displayName(admin: SupabaseClient, user: User | null, userId?: string | null): Promise<string> {
  const id = userId || user?.id;
  if (id) {
    const { data } = await admin.from('profiles').select('display_name').eq('id', id).maybeSingle();
    if (data?.display_name) return data.display_name as string;
  }
  const m = (user?.user_metadata || {}) as Record<string, unknown>;
  return String(m.display_name || m.full_name || user?.email?.split('@')[0] || 'there');
}

async function userById(admin: SupabaseClient, id: string): Promise<User | null> {
  const { data } = await admin.auth.admin.getUserById(id);
  return data?.user ?? null;
}

async function isStaff(admin: SupabaseClient, userId: string, roles: string[]): Promise<boolean> {
  const { data } = await admin.from('user_roles').select('role').eq('user_id', userId).in('role', roles);
  return !!data && data.length > 0;
}

function sessionIdOf(token: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return typeof payload.session_id === 'string' ? payload.session_id : null;
  } catch {
    return null;
  }
}

function device(ua: string): string {
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad|iOS/i.test(ua) ? 'iPhone/iPad' : /Windows/i.test(ua) ? 'Windows' : /Mac OS X|Macintosh/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'Unknown device';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'a browser';
  return `${br} on ${os}`;
}

const isEmail = (s: unknown): s is string => typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 254;
const isId = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f-]{36}$/i.test(s);

// ---------- handler ----------

/** Booleans only: can Brevo send as hello@homeoindia.org? */
async function brevoStatus(): Promise<Record<string, unknown>> {
  const key = env('BREVO_API_KEY');
  if (!key) return { reachable: false };
  const get = async (path: string) => {
    const r = await fetch(`https://api.brevo.com/v3${path}`, { headers: { 'api-key': key, accept: 'application/json' } });
    return { ok: r.ok, status: r.status, body: r.ok ? await r.json() : null };
  };
  try {
    const [acct, senders, domains] = await Promise.all([get('/account'), get('/senders'), get('/senders/domains')]);
    const sender = (senders.body?.senders || []).find((x: { email?: string }) => x.email?.toLowerCase() === SENDER.email);
    const domain = (domains.body?.domains || []).find((d: { domain_name?: string }) => d.domain_name?.toLowerCase() === 'homeoindia.org');
    return {
      key_valid: acct.ok,
      key_status: acct.status,
      sender_exists: !!sender,
      sender_active: !!sender?.active,
      domain_added: !!domain,
      domain_verified: !!domain?.verified,
      domain_authenticated: !!domain?.authenticated
    };
  } catch {
    return { reachable: false };
  }
}

export async function GET(request: Request): Promise<Response> {
  const check = new URL(request.url).searchParams.get('check') === '1';
  return json(200, {
    ok: true,
    ...(check ? { brevo: await brevoStatus() } : {}),
    email_configured: !!env('BREVO_API_KEY'),
    backend_configured: !!(env('SUPABASE_URL') || env('VITE_SUPABASE_URL')) && !!env('SUPABASE_SERVICE_ROLE_KEY')
  });
}

export async function POST(request: Request): Promise<Response> {
  const url = env('SUPABASE_URL') || env('VITE_SUPABASE_URL');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey || !env('BREVO_API_KEY')) return json(503, { ok: false, error: 'not_configured' });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json(400, { ok: false, error: 'bad_json' });
  }
  const event = String(body.event || '');
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  let caller: User | null = null;
  if (token) {
    const { data } = await admin.auth.getUser(token);
    caller = data?.user ?? null;
  }
  const needAuth = event !== 'grievance' && event !== 'application_submitted';
  if (needAuth && !caller) return json(401, { ok: false, error: 'not_signed_in' });

  try {
    const sent = await handle(event, body, caller!, token, admin, request);
    return json(200, { ok: true, sent });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[notify]', event, msg);
    return json(msg.startsWith('reject:') ? 400 : 500, { ok: false, error: msg.startsWith('reject:') ? msg.slice(7) : 'send_failed' });
  }
}

async function handle(event: string, body: Record<string, unknown>, caller: User, token: string, admin: SupabaseClient, request: Request): Promise<boolean> {
  const reject = (why: string): never => { throw new Error('reject:' + why); };

  switch (event) {
    case 'login': {
      if (!caller.email) return false;
      const name = await displayName(admin, caller);
      const { keys } = await sentKeys(admin, caller.id);
      const sid = sessionIdOf(token) || caller.last_sign_in_at || '';
      // First sign-in ever: the welcome email.
      if (!keys.includes('welcome')) {
        return sendOnce(admin, caller.id, 'welcome', {
          to: caller.email, name,
          subject: 'Welcome to Homeo India 🌿',
          heading: 'Welcome to Homeo India',
          body: [
            'Welcome to Homeo India! We are really glad to have you with us.',
            "You are now part of India's first homoeopathy social media community. Here you can:",
            '• Post your opinions, cases and questions',
            '• Chat with doctors, students and researchers',
            '• Connect with the homoeopathy community from across India',
            'If you are a practitioner, submit your registration details so our team can verify you and unlock the full community.'
          ],
          cta: { label: 'Go to the community', url: `${SITE}/community` }
        });
      }
      // Every later sign-in: a welcome-back note that doubles as a security alert.
      if (!sid || minutesAgo(caller.last_sign_in_at) > 30) return false;
      const ua = request.headers.get('user-agent') || '';
      const city = decodeURIComponent(request.headers.get('x-vercel-ip-city') || '');
      const country = request.headers.get('x-vercel-ip-country') || '';
      const where = [city, country].filter(Boolean).join(', ');
      return sendOnce(admin, caller.id, `login:${sid}`, {
        to: caller.email, name,
        subject: 'Welcome back to Homeo India',
        heading: 'Welcome back!',
        body: [
          'You have just signed in to Homeo India. Jump back in to post your opinion, chat with members and catch up with the community.',
          'Sign-in details:',
          `• When: ${when(caller.last_sign_in_at)}`,
          `• Device: ${device(ua)}`,
          ...(where ? [`• Approximate location: ${where}`] : []),
          'Not you? Reset your password straight away and reply to this email so we can help secure your account.'
        ],
        cta: { label: 'Open Homeo India', url: `${SITE}/community` }
      });
    }

    case 'password_changed': {
      if (!caller.email || minutesAgo(caller.updated_at) > 10) return false;
      return sendOnce(admin, caller.id, `pwd:${caller.updated_at}`, {
        to: caller.email, name: await displayName(admin, caller),
        subject: 'Your Homeo India password was changed',
        heading: 'Your password was changed',
        body: [
          `The password for your Homeo India account was changed on ${when(caller.updated_at)}.`,
          'If you made this change, no action is needed.',
          'If you did not, reset your password now and reply to this email so we can secure your account.'
        ],
        cta: { label: 'Reset my password', url: `${SITE}/login?tab=forgot` }
      });
    }

    case 'application_submitted': {
      if (!isId(body.id)) reject('bad_id');
      const { data: app } = await admin.from('practitioner_applications').select('*').eq('id', body.id).maybeSingle();
      if (!app) reject('not_found');
      // Signed-in applicants own the row; guest applications (no user_id) must match the email given.
      const owner: string | null = app.user_id || null;
      if (owner ? owner !== caller?.id : String(body.email || '').trim().toLowerCase() !== String(app.email || '').toLowerCase()) reject('not_found');
      if (minutesAgo(app.submitted_at || app.created_at) > 30) return false;
      const to = isEmail(app.email) ? app.email : caller?.email;
      let sent = false;
      if (to) {
        sent = await sendOnce(admin, owner, `app_sub:${app.id}`, {
          to, name: app.full_name,
          subject: 'We received your Homeo India application',
          heading: 'Application received',
          body: [
            'Thank you for applying to join Homeo India. Our team will check your registration details and get back to you by email.',
            `• Reference: ${app.id}`,
            `• Submitted: ${when(app.submitted_at || app.created_at)}`,
            ...(app.registration_number ? [`• Registration number: ${app.registration_number}`] : []),
            'You can check the status of your application at any time.'
          ],
          cta: { label: 'Check application status', url: `${SITE}/application-status` }
        });
      }
      if (sent) {
        await send({
          to: TEAM_INBOX, team: true,
          subject: `New practitioner application: ${app.full_name || 'Unnamed'}`,
          heading: 'New application to review',
          body: [
            `• Name: ${app.full_name || '—'}`,
            `• Email: ${app.email || caller?.email || '—'}`,
            `• Qualification: ${app.qualification || '—'}`,
            `• Registration: ${app.registration_number || '—'} (${app.registration_authority || app.state || '—'})`,
            `• Submitted: ${when(app.submitted_at || app.created_at)}`
          ],
          cta: { label: 'Open verification queue', url: `${SITE}/admin/applications` },
          replyTo: isEmail(app.email) ? app.email : undefined
        });
      }
      return sent;
    }

    case 'application_reviewed': {
      if (!isId(body.id)) reject('bad_id');
      if (!(await isStaff(admin, caller.id, ['super_admin', 'admin', 'verification_admin']))) reject('forbidden');
      const { data: app } = await admin.from('practitioner_applications').select('*').eq('id', body.id).maybeSingle();
      if (!app) reject('not_found');
      if (minutesAgo(app.reviewed_at) > 30) return false;
      const to = isEmail(app.email) ? app.email : (app.user_id ? (await userById(admin, app.user_id))?.email : null);
      if (!to) return false;
      const reason = app.decision_reason ? [`Note from the reviewer: ${app.decision_reason}`] : [];
      const copy: Record<string, Omit<Mail, 'to' | 'name'>> = {
        verified: {
          subject: 'You are verified on Homeo India',
          heading: 'Your registration is verified',
          body: ['Good news: our team has verified your registration. You now have full access to the Homeo India community.', ...reason],
          cta: { label: 'Go to the community', url: `${SITE}/community` }
        },
        needs_information: {
          subject: 'We need a little more information',
          heading: 'More information needed',
          body: ['Our team reviewed your application and needs a few more details before we can verify you.', ...reason, 'Please update your application so we can continue.'],
          cta: { label: 'Update my application', url: `${SITE}/application-status` }
        },
        declined: {
          subject: 'Update on your Homeo India application',
          heading: 'Application not approved',
          body: ['Thank you for applying. After review, we are unable to verify your application at this time.', ...reason, 'If you think this is a mistake, reply to this email with any supporting details.'],
          cta: { label: 'View application status', url: `${SITE}/application-status` }
        }
      };
      const c = copy[app.status as string];
      if (!c) return false;
      return sendOnce(admin, app.user_id || null, `app_rev:${app.id}:${app.status}:${app.reviewed_at}`, { to, name: app.full_name, ...c });
    }

    case 'connection_request':
    case 'connection_accepted': {
      if (!isId(body.id)) reject('bad_id');
      const { data: row } = await admin.from('connection_requests').select('*').eq('id', body.id).maybeSingle();
      if (!row) reject('not_found');
      const accepted = event === 'connection_accepted';
      if (accepted ? row.recipient_id !== caller.id || row.status !== 'accepted' : row.sender_id !== caller.id) reject('not_found');
      if (!accepted && minutesAgo(row.created_at) > 30) return false;
      const targetId = accepted ? row.sender_id : row.recipient_id;
      const target = await userById(admin, targetId);
      if (!target?.email) return false;
      const fromName = await displayName(admin, caller);
      return sendOnce(admin, targetId, `${accepted ? 'conn_ok' : 'conn'}:${row.id}`, {
        to: target.email, name: await displayName(admin, target),
        subject: accepted ? `${fromName} accepted your connection request` : `${fromName} wants to connect on Homeo India`,
        heading: accepted ? 'Connection accepted' : 'New connection request',
        body: accepted
          ? [`${fromName} accepted your request. You are now connected on Homeo India.`]
          : [`${fromName} sent you a connection request.`, ...(row.message ? [`Their note: "${String(row.message).slice(0, 500)}"`] : []), 'Open Homeo India to accept or decline.'],
        cta: { label: accepted ? 'View their profile' : 'Review request', url: accepted ? `${SITE}/members/${caller.id}` : `${SITE}/dashboard` }
      });
    }

    case 'mentorship_request':
    case 'mentorship_accepted': {
      if (!isId(body.id)) reject('bad_id');
      const { data: row } = await admin.from('mentorship_requests').select('*').eq('id', body.id).maybeSingle();
      if (!row) reject('not_found');
      const accepted = event === 'mentorship_accepted';
      if (accepted ? row.mentor_id !== caller.id || row.status !== 'accepted' : row.student_id !== caller.id) reject('not_found');
      if (!accepted && minutesAgo(row.created_at) > 30) return false;
      const targetId = accepted ? row.student_id : row.mentor_id;
      const target = await userById(admin, targetId);
      if (!target?.email) return false;
      const fromName = await displayName(admin, caller);
      const topics = row.goals || (Array.isArray(row.topics) ? row.topics.join(', ') : row.topics);
      return sendOnce(admin, targetId, `${accepted ? 'ment_ok' : 'ment'}:${row.id}`, {
        to: target.email, name: await displayName(admin, target),
        subject: accepted ? `${fromName} accepted your mentorship request` : `${fromName} asked you to be their mentor`,
        heading: accepted ? 'Mentorship request accepted' : 'New mentorship request',
        body: accepted
          ? [`${fromName} has agreed to mentor you. Reach out through Homeo India to plan your first conversation.`]
          : [`${fromName}, a student on Homeo India, would like your mentorship.`, ...(topics ? [`• Goals: ${String(topics).slice(0, 500)}`] : []), ...(row.message ? [`Their note: "${String(row.message).slice(0, 500)}"`] : []), 'Open Homeo India to accept or decline.'],
        cta: { label: accepted ? 'View their profile' : 'Review request', url: accepted ? `${SITE}/members/${caller.id}` : `${SITE}/dashboard` }
      });
    }

    case 'event_registration': {
      if (!isId(body.event_id)) reject('bad_id');
      const { data: reg } = await admin.from('event_registrations').select('*').eq('event_id', body.event_id).eq('user_id', caller.id).maybeSingle();
      if (!reg || !caller.email) reject('not_found');
      if (minutesAgo(reg.registered_at) > 30) return false;
      const { data: ev } = await admin.from('events').select('*').eq('id', body.event_id).maybeSingle();
      if (!ev) return false;
      return sendOnce(admin, caller.id, `evreg:${ev.id}:${reg.registered_at}`, {
        to: caller.email!, name: await displayName(admin, caller),
        subject: `You're registered: ${ev.title}`,
        heading: 'Registration confirmed',
        body: [
          `You are registered for "${ev.title}".`,
          `• When: ${when(ev.start_at)}${ev.time_display ? ` (${ev.time_display})` : ''}`,
          ...(ev.location ? [`• Where: ${ev.location}`] : []),
          ...(ev.speaker ? [`• Speaker: ${ev.speaker}`] : []),
          ...(ev.meeting_link ? [`• Joining link: ${ev.meeting_link}`] : []),
          'We look forward to seeing you there.'
        ],
        cta: { label: 'View event', url: ev.registration_url && /^https?:\/\//.test(ev.registration_url) ? ev.registration_url : `${SITE}/events` }
      });
    }

    case 'privacy_request': {
      const { data: rows } = await admin.from('privacy_requests').select('*').eq('user_id', caller.id).order('created_at', { ascending: false }).limit(1);
      const row = rows?.[0];
      if (!row || minutesAgo(row.created_at) > 10 || !caller.email) return false;
      const label = String(row.request_type || 'request').replace(/_/g, ' ');
      const sent = await sendOnce(admin, caller.id, `priv:${row.id}`, {
        to: caller.email, name: await displayName(admin, caller),
        subject: 'We received your privacy request',
        heading: 'Privacy request received',
        body: [
          `We have received your ${label} request and will respond within the time set out in our Privacy Policy.`,
          `• Reference: ${row.id}`,
          `• Received: ${when(row.created_at)}`
        ],
        cta: { label: 'View my requests', url: `${SITE}/settings` }
      });
      if (sent) {
        await send({
          to: TEAM_INBOX, team: true,
          subject: `Privacy request (${label}) from ${caller.email}`,
          heading: 'New privacy request',
          body: [`• Type: ${label}`, `• Member: ${caller.email}`, `• Received: ${when(row.created_at)}`, ...(row.details ? [`Details: ${String(row.details).slice(0, 1500)}`] : [])],
          cta: { label: 'Open privacy requests', url: `${SITE}/admin/compliance` },
          replyTo: caller.email
        });
      }
      return sent;
    }

    case 'grievance': {
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (!isEmail(email)) reject('bad_email');
      const { data: rows } = await admin.from('grievances').select('*').ilike('email', email).order('created_at', { ascending: false }).limit(1);
      const g = rows?.[0];
      if (!g || minutesAgo(g.created_at) > 5) return false;
      const sent = await sendOnce(admin, caller?.id && g.user_id === caller.id ? caller.id : null, `griev:${g.id}`, {
        to: g.email, name: g.name,
        subject: `We received your message: ${String(g.subject).slice(0, 80)}`,
        heading: 'We received your message',
        body: [
          'Thank you for writing to Homeo India. Our team will review it and reply by email.',
          `• Reference: ${g.id}`,
          `• Subject: ${g.subject}`,
          `• Received: ${when(g.created_at)}`
        ]
      });
      if (sent) {
        await send({
          to: TEAM_INBOX, team: true,
          subject: `[${String(g.category || 'contact').replace(/_/g, ' ')}] ${String(g.subject).slice(0, 120)}`,
          heading: 'New contact / grievance message',
          body: [
            `• From: ${g.name} <${g.email}>`,
            `• Category: ${String(g.category || '—').replace(/_/g, ' ')}`,
            `• Received: ${when(g.created_at)}`,
            ...(g.related_url ? [`• Related link: ${g.related_url}`] : []),
            `Message: ${String(g.details).slice(0, 3000)}`
          ],
          cta: { label: 'Open grievances', url: `${SITE}/admin/compliance` },
          replyTo: g.email
        });
      }
      return sent;
    }

    default:
      return reject('unknown_event');
  }
}
