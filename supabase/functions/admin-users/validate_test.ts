// Run: deno test supabase/functions/admin-users/validate_test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { authErrorToClient, ERRORS, parseAdminRequest, planCreate, type PlayerRow } from './validate.ts';

const error = (body: unknown) => {
  const out = parseAdminRequest(body);
  if (out.ok) throw new Error('expected the request to be rejected');
  return out.error;
};

Deno.test('create: valid request is normalized', () => {
  const out = parseAdminRequest({ action: 'create', email: '  Ana.Perez@CCS.cl ', displayName: ' Ana ', password: 'secret12' });
  assertEquals(out, { ok: true, value: { action: 'create', email: 'ana.perez@ccs.cl', displayName: 'Ana', password: 'secret12' } });
});

Deno.test('create: rejects bad emails, names and passwords', () => {
  assertEquals(error({ action: 'create', email: 'ana@gmail.com', displayName: 'Ana', password: 'secret12' }), ERRORS.email);
  assertEquals(error({ action: 'create', email: 'ana@ccs.cl.evil.com', displayName: 'Ana', password: 'secret12' }), ERRORS.email);
  assertEquals(error({ action: 'create', email: 'a b@ccs.cl', displayName: 'Ana', password: 'secret12' }), ERRORS.email);
  assertEquals(error({ action: 'create', email: 42, displayName: 'Ana', password: 'secret12' }), ERRORS.email);
  assertEquals(error({ action: 'create', email: 'ana@ccs.cl', displayName: ' A ', password: 'secret12' }), ERRORS.name);
  assertEquals(error({ action: 'create', email: 'ana@ccs.cl', displayName: 'x'.repeat(31), password: 'secret12' }), ERRORS.name);
  assertEquals(error({ action: 'create', email: 'ana@ccs.cl', displayName: 'Ana', password: 'short' }), ERRORS.passwordShort);
  assertEquals(error({ action: 'create', email: 'ana@ccs.cl', displayName: 'Ana', password: 'x'.repeat(73) }), ERRORS.passwordLong);
  assertEquals(error({ action: 'create', email: 'ana@ccs.cl', displayName: 'Ana' }), ERRORS.invalid);
});

Deno.test('set_password: needs a uuid and a valid password', () => {
  const id = '6f1c2a3b-1d2e-4f5a-8b9c-0d1e2f3a4b5c';
  assertEquals(parseAdminRequest({ action: 'set_password', playerId: id, password: 'newpass123' }),
    { ok: true, value: { action: 'set_password', playerId: id, password: 'newpass123' } });
  assertEquals(error({ action: 'set_password', playerId: 'not-a-uuid', password: 'newpass123' }), ERRORS.invalid);
  assertEquals(error({ action: 'set_password', playerId: id, password: '1234567' }), ERRORS.passwordShort);
});

Deno.test('unknown or malformed requests', () => {
  assertEquals(error(null), ERRORS.invalid);
  assertEquals(error('create'), ERRORS.invalid);
  assertEquals(error({ action: 'delete', playerId: 'x' }), ERRORS.invalid);
});

const players: PlayerRow[] = [
  { id: '1', user_id: 'u1', email: 'ana@ccs.cl', display_name: 'Ana' },
  { id: '2', user_id: null, email: 'zev@ccs.cl', display_name: 'Zev' },
  { id: '3', user_id: null, email: null, display_name: 'Cris' },
];

Deno.test('planCreate mirrors the sign-up trigger', () => {
  assertEquals(planCreate(players, 'ana@ccs.cl', 'Ana 2'), { ok: false, error: ERRORS.registered });
  assertEquals(planCreate(players, 'zev@ccs.cl', 'Whatever'), { ok: true, value: { linkTo: players[1] } });
  assertEquals(planCreate(players, 'new@ccs.cl', 'cris'), { ok: false, error: ERRORS.nameTaken });
  assertEquals(planCreate(players, 'new@ccs.cl', 'Nuevo'), { ok: true, value: { linkTo: null } });
});

Deno.test('only known auth errors reach the client', () => {
  assertEquals(authErrorToClient({ code: 'email_exists', message: 'A user with this email...' }),
    { status: 409, error: ERRORS.registered });
  assertEquals(authErrorToClient({ code: 'weak_password' }), { status: 400, error: ERRORS.passwordWeak });
  assertEquals(authErrorToClient({ code: 'unexpected_failure', message: 'Database error creating new user' }), null);
  assertEquals(authErrorToClient(null), null);
});
