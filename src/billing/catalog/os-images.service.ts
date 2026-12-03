import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, type Repository } from 'typeorm';
import { isUniqueViolation } from '../../database/errors.js';
import { Exclusive, type ExclusiveTx } from '../../database/exclusive.js';
import { Host } from '../../hosts/host.entity.js';
import { Vm } from '../../vms/vm.entity.js';
import { BillingLogService, type BillingSource } from '../billing-log.service.js';
import type { CreateImage, UpdateImage } from '../billing.schemas.js';
import { OsImage, OsImageTemplate, type OsFamily } from './os-image.entity.js';

export interface ImageTemplateView {
  hostId: string;
  hostName: string;
  vmid: number;
  storage: string | null;
  /** The template's name from the VM mirror; null when it's gone from the host. */
  templateName: string | null;
}

export interface ImageView {
  id: string;
  name: string;
  family: OsFamily;
  defaultUser: string;
  active: boolean;
  sortOrder: number;
  templates: ImageTemplateView[];
  createdAt: Date;
  updatedAt: Date;
}

/** What the store shows of an image: no hosts or templates. */
export type StoreImage = Pick<ImageView, 'id' | 'name' | 'family'>;

/**
 * Operating systems the store sells, and the cloud-init template each is
 * cloned from on each host. Only virtman's: nothing here goes to Stripe.
 */
@Injectable()
export class OsImagesService {
  constructor(
    @InjectRepository(OsImage) private readonly images: Repository<OsImage>,
    @InjectRepository(OsImageTemplate) private readonly templates: Repository<OsImageTemplate>,
    @InjectRepository(Vm) private readonly vms: Repository<Vm>,
    @InjectRepository(Host) private readonly hosts: Repository<Host>,
    private readonly exclusive: Exclusive,
    private readonly log: BillingLogService,
  ) {}

  async list(): Promise<ImageView[]> {
    const images = await this.images.find({ relations: { templates: { host: true } }, order: { sortOrder: 'ASC', name: 'ASC' } });
    return this.views(images);
  }

  async get(id: string): Promise<ImageView> {
    const image = await this.images.findOne({ where: { id }, relations: { templates: { host: true } } });
    if (!image) throw new NotFoundException('OS image not found');
    return (await this.views([image]))[0];
  }

  /** Active images with a template on at least one enabled host: what the store can sell. */
  async listForStore(): Promise<StoreImage[]> {
    const images = await this.images
      .createQueryBuilder('image')
      .innerJoin('image.templates', 't')
      .innerJoin('t.host', 'host', 'host.enabled = :enabled', { enabled: true })
      .where('image.active = :active', { active: true })
      .orderBy('image.sortOrder', 'ASC')
      .addOrderBy('image.name', 'ASC')
      .getMany();
    return images.map(({ id, name, family }) => ({ id, name, family }));
  }

  async create(body: CreateImage, source: BillingSource): Promise<ImageView> {
    await this.checkTemplates(body.templates);
    const id = randomUUID();
    const now = new Date();
    const { templates, ...fields } = body;
    try {
      await this.exclusive.run(async (tx) => {
        await tx.manager.insert(OsImage, { id, ...fields, createdAt: now, updatedAt: now });
        await this.replaceTemplates(tx, id, templates);
      });
    } catch (error) {
      throw nameTaken(error);
    }
    await this.log.record({ event: 'image.created', subject: { type: 'image', id }, source, details: body });
    return this.get(id);
  }

  async update(id: string, body: UpdateImage, source: BillingSource): Promise<ImageView> {
    if (body.templates) await this.checkTemplates(body.templates);
    const { templates, ...fields } = body;
    const before = await this.get(id);
    try {
      await this.exclusive.run(async (tx) => {
        const row = await tx.lock(OsImage, { id });
        if (!row) throw new NotFoundException('OS image not found');
        await tx.manager.update(OsImage, { id }, { ...fields, updatedAt: new Date() });
        if (templates) await this.replaceTemplates(tx, id, templates);
      });
    } catch (error) {
      throw nameTaken(error);
    }
    const after = await this.get(id);
    await this.log.record({ event: 'image.updated', subject: { type: 'image', id }, source, details: { before: summary(before), after: summary(after) } });
    return after;
  }

  /** Orders keep the image's name: deleting it only stops new orders choosing it. */
  async delete(id: string, source: BillingSource): Promise<void> {
    const before = await this.get(id);
    await this.images.delete({ id });
    await this.log.record({ event: 'image.deleted', subject: { type: 'image', id }, source, details: summary(before) });
  }

  /** Each template must be a template VM the mirror knows on that host. */
  private async checkTemplates(templates: { hostId: string; vmid: number }[]) {
    if (!templates.length) return;
    const hosts = await this.hosts.findBy({ id: In(templates.map((t) => t.hostId)) });
    const known = new Set(hosts.map((h) => h.id));
    for (const t of templates) {
      if (!known.has(t.hostId)) throw new UnprocessableEntityException({ message: "One of the hosts doesn't exist", code: 'unknown-host' });
      const vm = await this.vms.findOneBy({ hostId: t.hostId, vmid: t.vmid });
      if (!vm?.template) {
        const host = hosts.find((h) => h.id === t.hostId)!;
        throw new UnprocessableEntityException({
          message: `VM ${t.vmid} on ${host.name} ${vm ? "isn't a template" : "isn't known: sync the host's VMs first"}`,
          code: 'not-a-template',
        });
      }
    }
  }

  private async replaceTemplates(tx: ExclusiveTx, imageId: string, templates: { hostId: string; vmid: number; storage: string | null }[]) {
    await tx.manager.delete(OsImageTemplate, { imageId });
    if (templates.length) await tx.manager.insert(OsImageTemplate, templates.map((t) => ({ imageId, ...t })));
  }

  private async views(images: OsImage[]): Promise<ImageView[]> {
    const pairs = images.flatMap((i) => i.templates ?? []);
    const vms = pairs.length ? await this.vms.find({ where: pairs.map((t) => ({ hostId: t.hostId, vmid: t.vmid })), select: { hostId: true, vmid: true, name: true, template: true } }) : [];
    const nameOf = (hostId: string, vmid: number) => vms.find((v) => v.hostId === hostId && v.vmid === vmid && v.template)?.name ?? null;
    return images.map(({ templates, ...image }) => ({
      ...image,
      templates: (templates ?? [])
        .map((t) => ({ hostId: t.hostId, hostName: t.host!.name, vmid: t.vmid, storage: t.storage, templateName: nameOf(t.hostId, t.vmid) }))
        .sort((a, b) => a.hostName.localeCompare(b.hostName)),
    }));
  }
}

function summary(image: ImageView) {
  return {
    name: image.name,
    family: image.family,
    defaultUser: image.defaultUser,
    active: image.active,
    templates: image.templates.map((t) => `${t.hostName}:${t.vmid}`),
  };
}

function nameTaken(error: unknown): unknown {
  return isUniqueViolation(error) ? new ConflictException({ message: 'An OS image with that name already exists', code: 'name-taken' }) : error;
}
