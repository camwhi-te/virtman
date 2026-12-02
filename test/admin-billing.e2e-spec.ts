import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { STRIPE_CLIENT } from '../src/billing/stripe.client.js';
import { UsersService } from '../src/users/users.service.js';
import { createTestApp } from './support/test-app.js';

const password = 'correct horse battery staple';

/** Just enough of the Stripe SDK for StripeService. */
const fakeStripe = {
  balance: { retrieve: vi.fn() },
  accounts: { retrieveCurrent: vi.fn() },
};

describe('Admin: billing (e2e)', () => {
  let app: INestApplication;
  let close: () => Promise<void>;
  let admin: string;
  let user: string;

  const signIn = async (email: string) => {
    const res = await request(app.getHttpServer()).post('/api/auth/sign-in').send({ email, password });
    return ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('__Host-sid='))!.split(';')[0];
  };
  const test = (cookie: string) => request(app.getHttpServer()).post('/api/admin/billing/stripe/test').set('cookie', cookie);

  beforeAll(async () => {
    ({ app, close } = await createTestApp((b) => b.overrideProvider(STRIPE_CLIENT).useValue(fakeStripe)));
    const users = app.get(UsersService);
    await users.create({ email: 'root@example.com', password, role: 'admin' }, { actor: null, via: 'cli' });
    await users.create({ email: 'bob@example.com', password, role: 'user' }, { actor: null, via: 'cli' });
    admin = await signIn('root@example.com');
    user = await signIn('bob@example.com');
  });

  afterAll(() => close());
  beforeEach(() => vi.resetAllMocks());

  it('is for admins only', async () => {
    await test(user).expect(403);
    expect(fakeStripe.balance.retrieve).not.toHaveBeenCalled();
  });

  it('reports the mode and account when Stripe answers', async () => {
    fakeStripe.balance.retrieve.mockResolvedValue({ livemode: false });
    fakeStripe.accounts.retrieveCurrent.mockResolvedValue({ id: 'acct_123', settings: { dashboard: { display_name: 'Acme' } } });
    const res = await test(admin).expect(200);
    expect(res.body).toMatchObject({ configured: true, ok: true, mode: 'test', accountId: 'acct_123', accountName: 'Acme', error: null });
    expect(res.body.latencyMs).toEqual(expect.any(Number));
  });

  it('still passes when the key may not read the account', async () => {
    fakeStripe.balance.retrieve.mockResolvedValue({ livemode: true });
    fakeStripe.accounts.retrieveCurrent.mockRejectedValue(Object.assign(new Error('no'), { type: 'StripePermissionError' }));
    const res = await test(admin).expect(200);
    expect(res.body).toMatchObject({ ok: true, mode: 'live', accountId: null });
  });

  it('turns a rejected key into ok: false with a readable reason', async () => {
    fakeStripe.balance.retrieve.mockRejectedValue(Object.assign(new Error('Invalid API Key provided'), { type: 'StripeAuthenticationError' }));
    fakeStripe.accounts.retrieveCurrent.mockResolvedValue(null);
    const res = await test(admin).expect(200);
    expect(res.body).toMatchObject({ configured: true, ok: false, mode: null, error: expect.stringContaining('rejected the key') });
  });
});

describe('Admin: billing without a key (e2e)', () => {
  it('says Stripe is not configured', async () => {
    const { app, close } = await createTestApp();
    try {
      await app.get(UsersService).create({ email: 'root@example.com', password, role: 'admin' }, { actor: null, via: 'cli' });
      const signedIn = await request(app.getHttpServer()).post('/api/auth/sign-in').send({ email: 'root@example.com', password });
      const cookie = ([] as string[]).concat(signedIn.headers['set-cookie'] ?? []).find((c) => c.startsWith('__Host-sid='))!.split(';')[0];
      const res = await request(app.getHttpServer()).post('/api/admin/billing/stripe/test').set('cookie', cookie).expect(200);
      expect(res.body).toMatchObject({ configured: false, ok: false, error: expect.stringContaining('STRIPE_SECRET_KEY') });
    } finally {
      await close();
    }
  });
});
