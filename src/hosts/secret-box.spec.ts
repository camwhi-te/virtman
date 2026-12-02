import { randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { SecretBox, SecretUnreadableError } from './secret-box.js';

const box = (key = randomBytes(32).toString('base64')) =>
  new SecretBox({ get: () => key } as unknown as ConfigService<Env, true>);

describe('SecretBox', () => {
  it('opens what it sealed, and seals the same value differently each time', () => {
    const b = box();
    const a1 = b.seal('s3cret', 'host-1');
    const a2 = b.seal('s3cret', 'host-1');
    expect(a1).not.toBe(a2);
    expect(a1).not.toContain('s3cret');
    expect(b.open(a1, 'host-1')).toBe('s3cret');
    expect(b.open(a2, 'host-1')).toBe('s3cret');
  });

  it("won't open a value moved to another row", () => {
    const b = box();
    expect(() => b.open(b.seal('s3cret', 'host-1'), 'host-2')).toThrow(SecretUnreadableError);
  });

  it('says so when the key changed', () => {
    const sealed = box().seal('s3cret', 'host-1');
    expect(() => box().open(sealed, 'host-1')).toThrow(/different HOSTS_ENCRYPTION_KEY/);
  });

  it('detects tampering', () => {
    const b = box();
    const parts = b.seal('s3cret', 'host-1').split(':');
    const ct = Buffer.from(parts[4], 'base64');
    ct[0] ^= 1;
    parts[4] = ct.toString('base64');
    expect(() => b.open(parts.join(':'), 'host-1')).toThrow(/integrity/);
    expect(() => b.open('garbage', 'host-1')).toThrow(SecretUnreadableError);
  });
});
