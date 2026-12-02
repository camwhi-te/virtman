/**
 * DataSource for the TypeORM CLI, run on Node from the build (better-sqlite3
 * doesn't load under the Bun runtime):
 *   bun run db migration:show
 *   bun run db migration:generate src/database/migrations/<name>
 * Then register the new class in data-source-options.ts. Generated SQL is
 * dialect-specific: rewrite it with the portable `Table` API (see the
 * existing migration) so it runs on SQLite and MySQL alike.
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { validateDatabaseEnv } from '../config/env.js';
import { dataSourceOptions } from './data-source-options.js';

export default new DataSource({
  ...dataSourceOptions(validateDatabaseEnv(process.env)),
  migrationsRun: false,
});
