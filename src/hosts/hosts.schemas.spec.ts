import {
  fingerprintSchema,
  hostEnrolmentSchema,
  hostUrlSchema,
  tagsSchema,
  tokenIdSchema,
  updateHostSchema,
} from './hosts.schemas.js';

describe('hostUrlSchema', () => {
  it.each([
    ['pve1', 'https://pve1:8006'],
    ['pve1.example.com', 'https://pve1.example.com:8006'],
    ['PVE1.Example.com:8006', 'https://pve1.example.com:8006'],
    ['https://10.0.0.5:8006/', 'https://10.0.0.5:8006'],
    ['10.0.0.5:9443', 'https://10.0.0.5:9443'],
    ['https://pve.example.com:443', 'https://pve.example.com:443'],
    ['https://pve.example.com', 'https://pve.example.com:8006'],
    ['[fd00::5]:8006', 'https://[fd00::5]:8006'],
  ])('%s → %s', (input, expected) => {
    expect(hostUrlSchema.parse(input)).toBe(expected);
  });

  it.each(['http://pve1:8006', 'https://pve1:8006/api2/json', 'https://root:pw@pve1', 'https://pve1?x=1', '', 'https://'])(
    'refuses %j',
    (input) => {
      expect(hostUrlSchema.safeParse(input).success).toBe(false);
    },
  );
});

describe('tokenIdSchema', () => {
  it.each(['root@pam!virtman', 'svc-virtman@pve!api.1', 'ops@ad-corp!token_2'])('accepts %s', (id) => {
    expect(tokenIdSchema.parse(id)).toBe(id);
  });
  it.each(['root@pam', 'root!virtman', 'root@pam!', '@pam!x', 'root @pam!x', 'root@pam!1abc'])('refuses %j', (id) => {
    expect(tokenIdSchema.safeParse(id).success).toBe(false);
  });
});

describe('fingerprintSchema', () => {
  const hex = 'ab'.repeat(32);
  const canonical = Array(32).fill('AB').join(':');

  it('normalises to upper-case, colon-separated', () => {
    expect(fingerprintSchema.parse(hex)).toBe(canonical);
    expect(fingerprintSchema.parse(canonical.toLowerCase())).toBe(canonical);
  });
  it('treats blank as no pin', () => {
    expect(fingerprintSchema.parse('  ')).toBeNull();
    expect(fingerprintSchema.parse(null)).toBeNull();
  });
  it('refuses anything but 64 hex digits', () => {
    expect(fingerprintSchema.safeParse('AB:CD').success).toBe(false);
    expect(fingerprintSchema.safeParse('zz'.repeat(32)).success).toBe(false);
  });
});

describe('tagsSchema', () => {
  it('lowercases, de-duplicates and sorts', () => {
    expect(tagsSchema.parse(['Prod', 'lon1', 'prod', ' gpu '])).toEqual(['gpu', 'lon1', 'prod']);
  });
  it('refuses bad tags and too many', () => {
    expect(tagsSchema.safeParse(['has space']).success).toBe(false);
    expect(tagsSchema.safeParse(['-lead']).success).toBe(false);
    expect(tagsSchema.safeParse(Array.from({ length: 21 }, (_, i) => `t${i}`)).success).toBe(false);
  });
});

describe('hostEnrolmentSchema (scripts/pve-enroll.sh output)', () => {
  const file = {
    format: 'virtman-host/1',
    name: 'pve1',
    url: 'https://10.0.0.5:8006',
    tokenId: 'virtman@pve!virtman',
    tokenSecret: '3f0e4c1a-6b5d-4e2f-9a8b-7c6d5e4f3a2b',
    fingerprint: Array(32).fill('AB').join(':'),
    tags: ['Prod'],
    notes: null,
    node: 'pve1',
    pveVersion: '9.3.1',
    generatedAt: '2026-12-02T00:00:00Z',
  };

  it('keeps what a host needs and drops the informational fields', () => {
    expect(hostEnrolmentSchema.parse(file)).toEqual({
      format: 'virtman-host/1',
      name: 'pve1',
      url: 'https://10.0.0.5:8006',
      tokenId: 'virtman@pve!virtman',
      tokenSecret: file.tokenSecret,
      fingerprint: file.fingerprint,
      tags: ['prod'],
      notes: null,
    });
  });

  it('refuses another format or a missing secret', () => {
    expect(hostEnrolmentSchema.safeParse({ ...file, format: 'other/1' }).success).toBe(false);
    expect(hostEnrolmentSchema.safeParse({ ...file, tokenSecret: undefined }).success).toBe(false);
  });
});

describe('updateHostSchema', () => {
  it('needs something besides force', () => {
    expect(updateHostSchema.safeParse({ force: true }).success).toBe(false);
    expect(updateHostSchema.safeParse({ enabled: false }).success).toBe(true);
  });
  it('clears the pin and notes with null or blank', () => {
    expect(updateHostSchema.parse({ fingerprint: '', notes: '  ' })).toMatchObject({ fingerprint: null, notes: null });
  });
  it('refuses unknown fields', () => {
    expect(updateHostSchema.safeParse({ tokenSecretEnc: 'x' }).success).toBe(false);
  });
});
