// Pure helpers for the admin-users Edge Function (no I/O), tested in validate_test.ts.
// Error strings are English; the browser translates them (app.js translateError).

export const MIN_PASSWORD = 8;   // Supabase Auth minimum password length (project setting)
export const MAX_PASSWORD = 72;  // bcrypt limit used by Supabase Auth
const EMAIL_RE = /^[a-z0-9._%+-]+@ccs\.cl$/; // same rule as admin_set_player_email
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ERRORS = {
  invalid: 'Invalid request',
  email: 'Email must be a @ccs.cl address',
  name: 'Name must be between 2 and 30 characters',
  passwordShort: `Password should be at least ${MIN_PASSWORD} characters.`,
  passwordLong: 'Password is too long',
  passwordWeak: 'Password is too weak',
  nameTaken: 'That name is already taken',
  registered: 'User already registered',
  playerNotFound: 'Player not found',
  noAccount: 'This player has no account yet',
  samePassword: 'New password should be different from the old password.',
} as const;

export type CreateRequest = { action: 'create'; email: string; displayName: string; password: string };
export type SetPasswordRequest = { action: 'set_password'; playerId: string; password: string };
export type AdminRequest = CreateRequest | SetPasswordRequest;
export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

function checkPassword(value: unknown): string | null {
  if (typeof value !== 'string') return ERRORS.invalid;
  if (value.length < MIN_PASSWORD) return ERRORS.passwordShort;
  if (new TextEncoder().encode(value).length > MAX_PASSWORD) return ERRORS.passwordLong;
  return null;
}

// Validates and normalizes the JSON body: { action: 'create' | 'set_password', ... }.
export function parseAdminRequest(body: unknown): Result<AdminRequest> {
  if (!body || typeof body !== 'object') return { ok: false, error: ERRORS.invalid };
  const b = body as Record<string, unknown>;

  if (b.action === 'create') {
    const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
    if (!EMAIL_RE.test(email)) return { ok: false, error: ERRORS.email };
    const displayName = typeof b.displayName === 'string' ? b.displayName.trim() : '';
    if (displayName.length < 2 || displayName.length > 30) return { ok: false, error: ERRORS.name };
    const passwordError = checkPassword(b.password);
    if (passwordError) return { ok: false, error: passwordError };
    return { ok: true, value: { action: 'create', email, displayName, password: b.password as string } };
  }

  if (b.action === 'set_password') {
    const playerId = typeof b.playerId === 'string' ? b.playerId : '';
    if (!UUID_RE.test(playerId)) return { ok: false, error: ERRORS.invalid };
    const passwordError = checkPassword(b.password);
    if (passwordError) return { ok: false, error: passwordError };
    return { ok: true, value: { action: 'set_password', playerId, password: b.password as string } };
  }

  return { ok: false, error: ERRORS.invalid };
}

export type PlayerRow = { id: string; user_id: string | null; email: string | null; display_name: string };

// What creating an account for `email` / `name` will do, mirroring handle_new_user (sign-up trigger):
// a player without an account and with the same email gets linked (and keeps its name);
// otherwise a new player is created, so the name must be free.
export function planCreate(
  players: PlayerRow[],
  email: string,
  displayName: string,
): Result<{ linkTo: PlayerRow | null }> {
  const sameEmail = players.find((p) => p.email?.toLowerCase() === email);
  if (sameEmail?.user_id) return { ok: false, error: ERRORS.registered };
  if (sameEmail) return { ok: true, value: { linkTo: sameEmail } };
  if (players.some((p) => p.display_name.toLowerCase() === displayName.toLowerCase())) {
    return { ok: false, error: ERRORS.nameTaken };
  }
  return { ok: true, value: { linkTo: null } };
}

// Supabase Auth errors that the admin should see; anything else is logged and reported generically.
export function authErrorToClient(error: { code?: string; message?: string } | null | undefined) {
  switch (error?.code) {
    case 'email_exists':
    case 'user_already_exists':
      return { status: 409, error: ERRORS.registered };
    case 'weak_password':
      return { status: 400, error: ERRORS.passwordWeak };
    case 'same_password':
      return { status: 400, error: ERRORS.samePassword };
    default:
      return null;
  }
}
