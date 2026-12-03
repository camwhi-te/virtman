import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Env } from '../config/env.js';
import { dataSourceOptions } from './data-source-options.js';
import { ExclusiveModule } from './exclusive.js';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        dataSourceOptions({
          DB_TYPE: config.get('DB_TYPE', { infer: true }),
          DB_SQLITE_PATH: config.get('DB_SQLITE_PATH', { infer: true }),
          DB_MYSQL_URL: config.get('DB_MYSQL_URL', { infer: true }),
        }),
    }),
    ExclusiveModule,
  ],
})
export class DatabaseModule {}
