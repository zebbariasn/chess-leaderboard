// admin-users: account management for admins (needs the service role). See docs/admin.md.
//
// POST (Authorization: Bearer <admin's access token>)
//   { action: 'create', email, displayName, password }
//       → 200 { player: { id, display_name }, linked }   a confirmed account that can sign in right
//         away. The sign-up trigger (handle_new_user) links it to a player without an account that
//         has the same email (linked: true, that player keeps its name) or creates a new player.
//   { action: 'set_password', playerId, password }
//       → 200 { ok: true }                                 a new temporary password for that player
// → 4xx/5xx { error: string }   English message; the browser translates it (app.js translateError)
//
// The caller must be signed in and players.is_admin. Every success is written to the audit log
// through log_admin_action (service_role only). Passwords are never logged or returned, and raw
// database / Auth errors are logged here and answered with a generic message.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { authErrorToClient, ERRORS, parseAdminRequest, planCreate, type PlayerRow } from './validate.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const admin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });

  // Who is calling: verify the access token with Supabase Auth, then the admin flag.
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const { data: userData, error: userError } = token
    ? await admin.auth.getUser(token)
    : { data: { user: null }, error: null };
  if (userError || !userData.user) return json(401, { error: 'You must be signed in' });

  const { data: caller, error: callerError } = await admin
    .from('players').select('id, is_admin').eq('user_id', userData.user.id).maybeSingle();
  if (callerError) return internalError('caller lookup', callerError);
  if (!caller) return json(401, { error: 'You must be signed in' });
  if (!caller.is_admin) return json(403, { error: 'Only admins can do this' });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: ERRORS.invalid });
  }
  const parsed = parseAdminRequest(body);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const request = parsed.value;

  if (request.action === 'create') {
    const { data: players, error: playersError } = await admin
      .from('players').select('id, user_id, email, display_name');
    if (playersError) return internalError('players lookup', playersError);
    const plan = planCreate(players as PlayerRow[], request.email, request.displayName);
    if (!plan.ok) return json(409, { error: plan.error });

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email: request.email,
      password: request.password,
      email_confirm: true,
      user_metadata: { display_name: request.displayName },
    });
    if (createError || !created.user) return authFailure('create user', createError);

    const { data: player, error: playerError } = await admin
      .from('players').select('id, display_name').eq('user_id', created.user.id).maybeSingle();
    if (playerError || !player) return internalError('new player lookup', playerError);

    const linked = Boolean(plan.value.linkTo);
    await audit(caller.id, 'create_account', player.id, {
      after: { email: request.email, display_name: player.display_name, linked },
    });
    return json(200, { player, linked });
  }

  // set_password
  const { data: target, error: targetError } = await admin
    .from('players').select('id, user_id, is_admin').eq('id', request.playerId).maybeSingle();
  if (targetError) return internalError('target lookup', targetError);
  if (!target) return json(404, { error: ERRORS.playerNotFound });
  if (!target.user_id) return json(409, { error: ERRORS.noAccount });
  // An admin can reset their own password, but not another admin's (that would be a silent takeover).
  if (target.is_admin && target.id !== caller.id) {
    return json(403, { error: "You can't reset another admin's password" });
  }
  const { data: targetUser, error: targetUserError } = await admin.auth.admin.getUserById(target.user_id);
  if (targetUserError) return internalError('target user lookup', targetUserError);
  if (!/@ccs\.cl$/i.test(targetUser.user?.email ?? '')) {
    return json(403, { error: 'Only @ccs.cl accounts can be managed here' });
  }

  const { error: updateError } = await admin.auth.admin.updateUserById(target.user_id, {
    password: request.password,
  });
  if (updateError) return authFailure('set password', updateError);

  await audit(caller.id, 'set_password', target.id, {});
  return json(200, { ok: true });
});

// The action already happened: a failed audit write is logged, not reported as a failure.
async function audit(adminId: string, action: string, playerId: string, details: Record<string, unknown>) {
  const { error } = await admin.rpc('log_admin_action', {
    p_admin_id: adminId,
    p_action: action,
    p_target_type: 'player',
    p_target_id: playerId,
    p_details: details,
  });
  if (error) console.error('admin-users: audit log failed', action, error);
}

function authFailure(step: string, error: unknown) {
  const known = authErrorToClient(error as { code?: string });
  return known ? json(known.status, { error: known.error }) : internalError(step, error);
}

// Log the real error server-side (never the request body: it has a password); answer generically.
function internalError(step: string, error: unknown) {
  console.error(`admin-users: ${step} failed`, error);
  return json(500, { error: 'Internal error' });
}
