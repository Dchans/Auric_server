require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ElectronAuthController } = require('../dist/auth/electron-auth.controller');

const credentials = { username: 'owner', password: 'test-password' };

const cases = [
  ['connection failure', async () => { throw new TypeError('fetch failed'); }, 503],
  ['Auth returned 500', async () => Response.json({ message: 'Internal server error' }, { status: 500 }), 503],
  ['Auth returned an HTML 503', async () => new Response('<html>Unavailable</html>', { status: 503 }), 503],
  ['Auth returned HTML instead of session data', async () => new Response('<html>Unexpected</html>'), 503],
  ['Auth returned incomplete session data', async () => Response.json({ accessToken: 'access' }), 503],
  ['Auth returned an HTML 401', async () => new Response('<html>Unexpected</html>', { status: 401 }), 503],
  ['invalid credentials', async () => Response.json({ message: 'Invalid login or password.' }, { status: 401 }), 401],
  ['invalid request', async () => Response.json({ message: 'Invalid username format.' }, { status: 400 }), 400],
  ['access restricted', async () => Response.json({ message: 'Sign-in restricted.' }, { status: 403 }), 403],
  ['Auth rate limit', async () => new Response(null, { status: 429 }), 429],
];

for (const [scenario, upstream, status] of cases) {
  test(`desktop login returns ${status} for ${scenario}`, async context => {
    const fetch = context.mock.method(globalThis, 'fetch', upstream);
    const controller = new ElectronAuthController({}, {}, {}, {});
    await assert.rejects(controller.loginWithDevice(credentials, {}), error => error.getStatus() === status);
    const [, request] = fetch.mock.calls[0].arguments;
    assert.equal(request.redirect, 'error');
    assert.ok(request.signal instanceof AbortSignal);
  });
}

test('desktop login still requires approval after Auth verifies the account', async context => {
  context.mock.method(globalThis, 'fetch', async () => Response.json({
    accessToken: 'access', refreshToken: 'refresh', user: { id: 'user-id', username: 'owner', email: 'owner@example.test' },
  }));
  const controller = new ElectronAuthController({}, {
    registerOrGetDevice: async () => ({ device: { id: 'device-id', approvalStatus: 'pending' }, isNew: true }),
  }, {}, {});
  const response = await controller.loginWithDevice(credentials, {});
  assert.equal(response.reason, 'device_pending_approval');
  assert.equal(response.success, false);
  assert.equal(response.tokens, undefined);
});
