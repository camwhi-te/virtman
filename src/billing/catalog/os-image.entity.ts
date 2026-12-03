import { Column, Entity, JoinColumn, ManyToOne, OneToMany, PrimaryColumn, type Relation } from 'typeorm';
import { Host } from '../../hosts/host.entity.js';

export const OS_FAMILIES = ['debian', 'ubuntu', 'rocky', 'alma', 'centos', 'fedora', 'arch', 'windows', 'other'] as const;
export type OsFamily = (typeof OS_FAMILIES)[number];

/**
 * An operating system customers can pick in the store ("Debian 13"). It's
 * virtman's own (Stripe knows nothing of it): on each host it can run on, a
 * Proxmox cloud-init template that new VMs are cloned from.
 */
@Entity('os_images')
export class OsImage {
  @PrimaryColumn({ type: 'varchar', length: 36 })
  id: string;

  @Column({ type: 'varchar', length: 100, unique: true })
  name: string;

  /** For the store's icon. */
  @Column({ type: 'varchar', length: 16 })
  family: OsFamily;

  /** The cloud-init user (`ciuser`) that gets the customer's password or SSH key. */
  @Column({ name: 'default_user', type: 'varchar', length: 32 })
  defaultUser: string;

  @Column({ type: 'boolean', default: true })
  active: boolean;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;

  @OneToMany(() => OsImageTemplate, (t) => t.image)
  templates?: OsImageTemplate[];

  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;

  @Column({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date;
}

/** The template an image is cloned from on one host. Deleted with the image or the host. */
@Entity('os_image_templates')
export class OsImageTemplate {
  @PrimaryColumn({ name: 'image_id', type: 'varchar', length: 36 })
  imageId: string;

  @PrimaryColumn({ name: 'host_id', type: 'varchar', length: 36 })
  hostId: string;

  @ManyToOne(() => OsImage, (i) => i.templates, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'image_id' })
  image?: Relation<OsImage>;

  @ManyToOne(() => Host, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'host_id' })
  host?: Relation<Host>;

  /** The template VM's VMID on the host. */
  @Column({ type: 'int' })
  vmid: number;

  /** Where clones' disks go. Null: the template's own storage. */
  @Column({ type: 'varchar', length: 64, nullable: true })
  storage: string | null;
}
