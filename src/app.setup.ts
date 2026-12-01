import { StandardSchemaValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Env } from './config/env.js';
import { requestContextMiddleware } from './common/request-context.js';

export const API_PREFIX = 'api';

/** Everything main.ts applies to the app, shared with the e2e tests. */
export function configureApp(app: NestExpressApplication) {
  const trustProxy = app.get(ConfigService<Env, true>).get('TRUST_PROXY', { infer: true });
  if (trustProxy) app.set('trust proxy', parseTrustProxy(trustProxy));

  // Every API route lives under /api; other paths serve the web app (web/).
  app.setGlobalPrefix(API_PREFIX);
  app.use(requestContextMiddleware);
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.enableShutdownHooks();
  return app;
}

/** `true`/`false`, a hop count, or a list of addresses/subnets, as Express takes them. */
function parseTrustProxy(value: string): boolean | number | string {
  if (value === 'true' || value === 'false') return value === 'true';
  return /^\d+$/.test(value) ? Number(value) : value;
}
