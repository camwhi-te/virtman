import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Logger, Module, type DynamicModule } from '@nestjs/common';
import { ServeStaticModule } from '@nestjs/serve-static';

/** The built web app (`bun run web:build`), relative to dist/ and src/ alike. */
const WEB_DIST = join(import.meta.dirname, '..', '..', 'web', 'dist');

/**
 * Serves the React app from the same origin as the API, so the session
 * cookie needs no CORS or trusted-origin setup. Unknown paths fall back to
 * index.html for client-side routing; /api stays the API's.
 * In development the Vite dev server serves the app instead (web/vite.config.ts).
 */
@Module({})
export class WebModule {
  static register(): DynamicModule {
    if (!existsSync(join(WEB_DIST, 'index.html'))) {
      new Logger(WebModule.name).log(`No web build at ${WEB_DIST}: serving the API only`);
      return { module: WebModule };
    }
    return {
      module: WebModule,
      imports: [ServeStaticModule.forRoot({ rootPath: WEB_DIST, exclude: ['/api/{*path}'] })],
    };
  }
}
