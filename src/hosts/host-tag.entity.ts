import { Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Host } from './host.entity.js';

/** A tag on a host, for grouping (`prod`, `lon1`, `gpu`). Deleted with the host. */
@Entity('host_tags')
export class HostTag {
  @PrimaryColumn({ name: 'host_id', type: 'varchar', length: 36 })
  hostId: string;

  /** Lowercase `[a-z0-9][a-z0-9._-]*`, at most 64 characters. */
  @Index('idx_host_tags_tag')
  @PrimaryColumn({ type: 'varchar', length: 64 })
  tag: string;

  @ManyToOne(() => Host, (host) => host.tags, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'host_id' })
  host?: Relation<Host>;
}
