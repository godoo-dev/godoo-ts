/**
 * Checkpoint capture → mutate → restore against real containers, plus
 * starting a fresh container from the same checkpoint.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type StartedOdooContainer, startOdoo, verifyCheckpoint } from '../src/index.js';

const DATABASE = 'checkpoint_src';
const ORIGINAL = Buffer.from([0, 1, 2, 255, 254, 10, 13, 0x50, 0x4b]);
const MUTATED = Buffer.from('mutated attachment bytes');

async function attachmentBytes(odoo: StartedOdooContainer, id: number): Promise<Buffer> {
  const [record] = await odoo.client.read<{ datas: string | false }>('ir.attachment', id, [
    'datas',
  ]);
  if (!record?.datas) throw new Error(`attachment ${id} has no data`);
  return Buffer.from(record.datas, 'base64');
}

describe('Odoo checkpoints', () => {
  let odoo: StartedOdooContainer | undefined;
  let replay: StartedOdooContainer | undefined;
  let dir: string;
  let partnerId: number;
  let attachmentId: number;

  beforeAll(async () => {
    dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'godoo-cp-it-')), 'checkpoint');
    odoo = await startOdoo({ snapshot: false, database: DATABASE });
    partnerId = await odoo.client.create('res.partner', { name: 'Checkpoint Partner' });
    attachmentId = await odoo.client.create('ir.attachment', {
      name: 'seed.bin',
      datas: ORIGINAL.toString('base64'),
    });
  }, 600_000);

  afterAll(async () => {
    await Promise.allSettled([odoo?.cleanup(), replay?.cleanup()]);
    if (dir) fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  });

  it('captures a verifiable checkpoint with the filestore', async () => {
    if (!odoo) throw new Error('odoo not started');
    const [stored] = await odoo.client.read<{ store_fname: string | false }>(
      'ir.attachment',
      attachmentId,
      ['store_fname'],
    );
    expect(stored?.store_fname).toBeTruthy();

    const artifact = await odoo.captureCheckpoint(dir);
    expect(artifact).toMatchObject({ database: DATABASE, odooVersion: odoo.odooVersion });
    expect(artifact.filestoreTarFile).toMatch(/^filestore-[0-9a-f]+\.tar$/);
    const verified = await verifyCheckpoint(dir, { odooVersion: odoo.odooVersion });
    expect(verified.filestoreTarPath).toBeDefined();
  });

  it('restores DB, attachment bytes and a fresh Registry in place', async () => {
    if (!odoo) throw new Error('odoo not started');
    const urlBefore = odoo.url;
    const portBefore = odoo.odooContainer.getMappedPort(8069);

    await odoo.client.write('res.partner', partnerId, { name: 'Mutated Partner' });
    await odoo.client.write('ir.attachment', attachmentId, { datas: MUTATED.toString('base64') });
    const extraId = await odoo.client.create('ir.attachment', {
      name: 'extra.bin',
      datas: MUTATED.toString('base64'),
    });
    // A module install changes the Registry; restore must discard it.
    await odoo.moduleManager.installModule('uom');
    expect(await odoo.client.searchCount('uom.uom', [])).toBeGreaterThan(0);
    expect(await attachmentBytes(odoo, attachmentId)).toEqual(MUTATED);

    await odoo.restoreCheckpoint(dir);

    expect(odoo.url).toBe(urlBefore);
    expect(odoo.odooContainer.getMappedPort(8069)).toBe(portBefore);
    const [partner] = await odoo.client.read<{ name: string }>('res.partner', partnerId, ['name']);
    expect(partner?.name).toBe('Checkpoint Partner');
    expect(await attachmentBytes(odoo, attachmentId)).toEqual(ORIGINAL);
    expect(await odoo.client.search('ir.attachment', [['id', '=', extraId]])).toEqual([]);
    expect(await odoo.moduleManager.isModuleInstalled('uom')).toBe(false);
    await expect(odoo.client.searchCount('uom.uom', [])).rejects.toThrow();

    // The restored filestore stays writable by the Odoo process.
    const fresh = await odoo.client.create('ir.attachment', {
      name: 'after.bin',
      datas: MUTATED.toString('base64'),
    });
    expect(await attachmentBytes(odoo, fresh)).toEqual(MUTATED);
  });

  it('starts a new container from the checkpoint', async () => {
    replay = await startOdoo({ snapshot: false, fromCheckpoint: dir });
    expect(replay.database).toBe(DATABASE);
    const [partner] = await replay.client.read<{ name: string }>('res.partner', partnerId, [
      'name',
    ]);
    expect(partner?.name).toBe('Checkpoint Partner');
    expect(await attachmentBytes(replay, attachmentId)).toEqual(ORIGINAL);
    expect(await replay.moduleManager.isModuleInstalled('uom')).toBe(false);
    const fresh = await replay.client.create('ir.attachment', {
      name: 'replay.bin',
      datas: MUTATED.toString('base64'),
    });
    expect(await attachmentBytes(replay, fresh)).toEqual(MUTATED);
  });

  it('rejects a mismatched database before starting anything', async () => {
    await expect(startOdoo({ fromCheckpoint: dir, database: 'other_db' })).rejects.toThrow(
      /does not match target database other_db/,
    );
  });
});
