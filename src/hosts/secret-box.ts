import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';

const VERSION = 'v1';

/** The key this value was sealed with isn't the configured one (or the value was altered). */
export class SecretUnreadableError extends Error {}

/**
 * Seals small secrets (Proxmox token secrets) with AES-256-GCM under
 * HOSTS_ENCRYPTION_KEY. Each value is bound to a context (the host id) as
 * additional data, so a sealed value copied onto another row won't open.
 *
 * Format: `v1:<key id>:<iv>:<tag>:<ciphertext>`, base64 parts. The key id (the
 * first 8 hex of the key's SHA-256) tells a changed key apart from tampering.
 */
@Injectable()
export class SecretBox {
  private readonly key: Buffer;
  private readonly keyId: string;

  constructor(config: ConfigService<Env, true>) {
    this.key = Buffer.from(config.get('HOSTS_ENCRYPTION_KEY', { infer: true }), 'base64');
    this.keyId = createHash('sha256').update(this.key).digest('hex').slice(0, 8);
  }

  seal(plaintext: string, context: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(context));
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const parts = [iv, cipher.getAuthTag(), ciphertext].map((b) => b.toString('base64'));
    return [VERSION, this.keyId, ...parts].join(':');
  }

  open(sealed: string, context: string): string {
    const [version, keyId, iv, tag, ciphertext] = sealed.split(':');
    if (version !== VERSION || ciphertext === undefined) throw new SecretUnreadableError('Unknown secret format');
    if (keyId !== this.keyId) {
      throw new SecretUnreadableError('Sealed with a different HOSTS_ENCRYPTION_KEY: set the token secret again');
    }
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64'));
      decipher.setAAD(Buffer.from(context));
      decipher.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64')), decipher.final()]).toString('utf8');
    } catch {
      throw new SecretUnreadableError('The stored secret failed its integrity check: set the token secret again');
    }
  }
}
