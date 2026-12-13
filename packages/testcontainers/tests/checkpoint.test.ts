import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  assertSafeFilestoreTar,
  CHECKPOINT_MANIFEST_FILE,
  type CheckpointArtifact,
  listTarEntries,
  loadCheckpoint,
  parseCheckpointManifest,
  singleFileTar,
  stageVerifiedCheckpoint,
  verifyCheckpoint,
  writeCheckpoint,
} from '../src/checkpoint.js';

interface TarSpec {
  name: string;
  type?: string;
  content?: string;
  linkname?: string;
  prefix?: string;
}

function tarHeader(spec: TarSpec, size: number): Buffer {
  const header = Buffer.alloc(512);
  header.write(spec.name, 0, 'utf8');
  header.write('0000644\0', 100, 'latin1');
  header.write('0000144\0', 108, 'latin1');
  header.write('0000145\0', 116, 'latin1');
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'latin1');
  header.write('00000000000\0', 136, 'latin1');
  header.write('        ', 148, 'latin1');
  header.write(spec.type ?? '0', 156, 'latin1');
  if (spec.linkname) header.write(spec.linkname, 157, 'utf8');
  header.write('ustar\u000000', 257, 'latin1');
  if (spec.prefix) header.write(spec.prefix, 345, 'utf8');
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
  return header;
}

function block(data: Buffer): Buffer {
  return Buffer.concat([data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}

function buildTar(specs: TarSpec[]): Buffer {
  const parts: Buffer[] = [];
  for (const spec of specs) {
    const data = Buffer.from(spec.content ?? '');
    parts.push(tarHeader(spec, data.length), block(data));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  let length = body.length + 1;
  while (`${length}${body}`.length !== length) length = `${length}${body}`.length;
  return `${length}${body}`;
}

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

const DB = 'test_odoo';
const GOOD_ENTRIES: TarSpec[] = [
  { name: 'filestore/', type: '5' },
  { name: `filestore/${DB}/`, type: '5' },
  { name: `filestore/${DB}/ab/`, type: '5' },
  { name: `filestore/${DB}/ab/abcdef`, content: 'attachment bytes' },
];

let tmp: string;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'godoo-checkpoint-'));
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** Write a checkpoint directory with the given files and manifest overrides. */
function writeFixture(
  overrides: Record<string, unknown> = {},
  tar: Buffer | null = buildTar(GOOD_ENTRIES),
): string {
  const dir = path.join(tmp, 'cp');
  fs.mkdirSync(dir, { recursive: true });
  const dump = Buffer.from('PGDMP fake dump');
  fs.writeFileSync(path.join(dir, 'database.dump'), dump);
  const manifest: Record<string, unknown> = {
    format: 'godoo-odoo-checkpoint',
    version: 1,
    odooVersion: '18.0',
    database: DB,
    pgDumpFile: 'database.dump',
    pgDumpSha256: sha256(dump),
  };
  if (tar) {
    fs.writeFileSync(path.join(dir, 'filestore.tar'), tar);
    manifest.filestoreTarFile = 'filestore.tar';
    manifest.filestoreTarSha256 = sha256(tar);
  }
  fs.writeFileSync(
    path.join(dir, CHECKPOINT_MANIFEST_FILE),
    JSON.stringify({ ...manifest, ...overrides }),
  );
  return dir;
}

describe('checkpoint manifest', () => {
  const valid = {
    format: 'godoo-odoo-checkpoint',
    version: 1,
    odooVersion: '18.0',
    database: DB,
    pgDumpFile: 'database.dump',
    pgDumpSha256: 'a'.repeat(64),
  };

  it('accepts a valid v1 manifest and drops unknown fields', () => {
    const parsed = parseCheckpointManifest({ ...valid, extra: 'ignored' });
    expect(parsed).toEqual(valid);
    expect(Object.isFrozen(parsed)).toBe(true);
  });

  it.each([
    ['format', { format: 'other' }],
    ['version', { version: 2 }],
    ['string version', { version: '1' }],
    ['odooVersion', { odooVersion: 'latest' }],
    ['digest', { pgDumpSha256: 'xyz' }],
    ['uppercase digest', { pgDumpSha256: 'A'.repeat(64) }],
    ['half filestore pair', { filestoreTarFile: 'filestore.tar' }],
  ])('rejects invalid %s', (_label, override) => {
    expect(() => parseCheckpointManifest({ ...valid, ...override })).toThrow();
  });

  it('rejects non-objects', () => {
    expect(() => parseCheckpointManifest(null)).toThrow(/JSON object/);
    expect(() => parseCheckpointManifest([])).toThrow(/JSON object/);
  });

  it.each([
    ['', false],
    ['-drop', false],
    ['.hidden', false],
    ['db;rm -rf /', false],
    ['db name', false],
    ['../escape', false],
    ['a/b', false],
    ['x'.repeat(64), false],
    ['test_odoo', true],
    ['Odoo-18.0_ci', true],
  ])('validates database identifier %j', (database, ok) => {
    const parse = () => parseCheckpointManifest({ ...valid, database });
    if (ok) expect(parse).not.toThrow();
    else expect(parse).toThrow(/database name/);
  });

  it.each(['/etc/passwd', 'C:\\dump', '..\\dump', '../dump', 'sub/../../dump', 'a//b', ''])(
    'rejects unsafe file path %j',
    (pgDumpFile) => {
      expect(() => parseCheckpointManifest({ ...valid, pgDumpFile })).toThrow();
    },
  );
});

describe('verifyCheckpoint', () => {
  it('loads from the directory or the manifest path and verifies digests', async () => {
    const dir = writeFixture();
    const fromDir = await verifyCheckpoint(dir, { odooVersion: '18' });
    expect(fromDir.pgDumpPath).toBe(fs.realpathSync(path.join(dir, 'database.dump')));
    expect(fromDir.filestoreTarPath).toBe(fs.realpathSync(path.join(dir, 'filestore.tar')));
    const fromManifest = await verifyCheckpoint(path.join(dir, CHECKPOINT_MANIFEST_FILE));
    expect(fromManifest.artifact).toEqual(fromDir.artifact);
  });

  it('accepts an artifact returned by loadCheckpoint', async () => {
    const artifact = await loadCheckpoint(writeFixture());
    await expect(verifyCheckpoint(artifact)).resolves.toBeDefined();
  });

  it('rejects artifacts with no known directory', async () => {
    const artifact = await loadCheckpoint(writeFixture());
    const copy = { ...artifact } as CheckpointArtifact;
    await expect(verifyCheckpoint(copy)).rejects.toThrow(/no known directory/);
  });

  it('rejects an Odoo version mismatch', async () => {
    await expect(verifyCheckpoint(writeFixture(), { odooVersion: '19.0' })).rejects.toThrow(
      /captured from Odoo 18.0.*Odoo 19.0/,
    );
  });

  it('detects a tampered dump', async () => {
    const dir = writeFixture();
    fs.appendFileSync(path.join(dir, 'database.dump'), 'x');
    await expect(verifyCheckpoint(dir)).rejects.toThrow(/pgDumpFile SHA-256 mismatch/);
  });

  it('detects a tampered filestore tar', async () => {
    const dir = writeFixture();
    const tarPath = path.join(dir, 'filestore.tar');
    const bytes = fs.readFileSync(tarPath);
    bytes[2048] = (bytes[2048] ?? 0) ^ 0xff;
    fs.writeFileSync(tarPath, bytes);
    await expect(verifyCheckpoint(dir)).rejects.toThrow(/filestoreTarFile SHA-256 mismatch/);
  });

  it('rejects manifest paths that escape the directory', async () => {
    fs.writeFileSync(path.join(tmp, 'outside.dump'), 'x');
    await expect(verifyCheckpoint(writeFixture({ pgDumpFile: '../outside.dump' }))).rejects.toThrow(
      /traverse/,
    );
    await expect(
      verifyCheckpoint(writeFixture({ pgDumpFile: path.join(tmp, 'outside.dump') })),
    ).rejects.toThrow(/relative/);
  });

  it('rejects files that resolve outside the directory through a symlink', async () => {
    const outside = path.join(tmp, 'outside.dump');
    fs.writeFileSync(outside, 'x');
    const dir = writeFixture({ pgDumpFile: 'link.dump', pgDumpSha256: sha256('x') });
    fs.symlinkSync(outside, path.join(dir, 'link.dump'));
    await expect(verifyCheckpoint(dir)).rejects.toThrow(/outside the checkpoint directory/);
  });

  it('rejects a filestore tar with unsafe entries even when its digest matches', async () => {
    const tar = buildTar([...GOOD_ENTRIES, { name: `filestore/${DB}/../../etc/x`, content: 'x' }]);
    await expect(verifyCheckpoint(writeFixture({}, tar))).rejects.toThrow(/traverses/);
  });

  it('stages verified copies privately and removes them on cleanup', async () => {
    const dir = writeFixture();
    const staged = await stageVerifiedCheckpoint(dir, { odooVersion: '18.0' });
    expect(path.dirname(staged.pgDumpPath)).not.toBe(fs.realpathSync(dir));
    expect(fs.readFileSync(staged.pgDumpPath, 'utf8')).toBe('PGDMP fake dump');
    // Tampering with the source after staging cannot affect the staged bytes.
    fs.writeFileSync(path.join(dir, 'database.dump'), 'swapped');
    expect(fs.readFileSync(staged.pgDumpPath, 'utf8')).toBe('PGDMP fake dump');
    const stagingDir = path.dirname(staged.pgDumpPath);
    await staged.cleanup();
    expect(fs.existsSync(stagingDir)).toBe(false);
  });

  it('removes the staging directory when staged verification fails', async () => {
    const dir = writeFixture();
    fs.appendFileSync(path.join(dir, 'database.dump'), 'x');
    const before = fs
      .readdirSync(os.tmpdir())
      .filter((n) => n.startsWith('godoo-checkpoint-stage-'));
    await expect(stageVerifiedCheckpoint(dir)).rejects.toThrow(/SHA-256 mismatch/);
    const after = fs
      .readdirSync(os.tmpdir())
      .filter((n) => n.startsWith('godoo-checkpoint-stage-'));
    expect(after).toEqual(before);
  });

  it('accepts a checkpoint without a filestore tar', async () => {
    const verified = await verifyCheckpoint(writeFixture({}, null));
    expect(verified.filestoreTarPath).toBeUndefined();
  });
});

describe('filestore tar inspection', () => {
  const check = (entries: TarSpec[]) => {
    const file = path.join(tmp, 'fs.tar');
    fs.writeFileSync(file, buildTar(entries));
    return assertSafeFilestoreTar(file, DB);
  };

  it('accepts regular files and directories under filestore/<database>', async () => {
    await expect(check(GOOD_ENTRIES)).resolves.toBeUndefined();
    await expect(check([{ name: `./filestore/${DB}/f`, content: 'x' }])).resolves.toBeUndefined();
  });

  it.each<[string, TarSpec, RegExp]>([
    ['absolute path', { name: `/filestore/${DB}/f` }, /unsafe path/],
    ['.. traversal', { name: `filestore/${DB}/../other/f` }, /traverses/],
    ['leading ..', { name: '../f' }, /traverses/],
    ['other database', { name: 'filestore/other_db/f' }, /outside/],
    ['sibling prefix', { name: `filestore/${DB}x/f` }, /outside/],
    ['outside filestore', { name: '.bashrc' }, /outside/],
    ['bare ./', { name: './', type: '5' }, /traverses/],
    ['filestore as file', { name: 'filestore', content: 'x' }, /must be a directory/],
    [
      'symlink escaping',
      { name: `filestore/${DB}/l`, type: '2', linkname: '/etc/passwd' },
      /unsupported type.*link to \/etc\/passwd/,
    ],
    [
      'relative symlink escaping',
      { name: `filestore/${DB}/l`, type: '2', linkname: '../../../../etc' },
      /unsupported type/,
    ],
    ['hardlink', { name: `filestore/${DB}/h`, type: '1', linkname: 'etc/x' }, /unsupported type/],
    ['device', { name: `filestore/${DB}/dev`, type: '3' }, /unsupported type/],
  ])('rejects %s', async (_label, spec, error) => {
    await expect(check([...GOOD_ENTRIES, spec])).rejects.toThrow(error);
  });

  it('applies the ustar prefix before validating', async () => {
    await expect(check([{ prefix: '/etc', name: 'f', content: 'x' }])).rejects.toThrow(/unsafe/);
    await expect(check([{ prefix: `filestore/${DB}`, name: 'f' }])).resolves.toBeUndefined();
  });

  it('honours PAX path overrides', async () => {
    const pax = paxRecord('path', '/etc/shadow');
    await expect(
      check([{ name: 'PaxHeaders/f', type: 'x', content: pax }, { name: `filestore/${DB}/f` }]),
    ).rejects.toThrow(/unsafe path: \/etc\/shadow/);
  });

  it('rejects GNU long names', async () => {
    await expect(
      check([{ name: '././@LongLink', type: 'L', content: '../../x\0' }, { name: 'ok' }]),
    ).rejects.toThrow(/unsupported type "L"/);
  });

  it('rejects global PAX headers', async () => {
    const pax = paxRecord('mtime', '1');
    await expect(check([{ name: 'g', type: 'g', content: pax }])).rejects.toThrow(/global/);
  });

  it.each([
    ['size override', paxRecord('size', '0')],
    ['GNU.sparse.name', paxRecord('GNU.sparse.name', 'filestore/x')],
    ['GNU.sparse.realsize', paxRecord('GNU.sparse.realsize', '1')],
    ['linkpath', paxRecord('linkpath', '/etc/passwd')],
    ['SCHILY.xattr', paxRecord('SCHILY.xattr.user.x', 'y')],
  ])('rejects PAX %s', async (_label, pax) => {
    await expect(
      check([
        ...GOOD_ENTRIES,
        { name: 'PaxHeaders/f', type: 'x', content: pax },
        { name: `filestore/${DB}/f`, content: 'x' },
      ]),
    ).rejects.toThrow(/PAX key is not allowed/);
  });

  it('accepts PAX path and timestamps', async () => {
    const pax = paxRecord('path', `filestore/${DB}/long`) + paxRecord('mtime', '1.5');
    await expect(
      check([...GOOD_ENTRIES, { name: 'PaxHeaders/f', type: 'x', content: pax }, { name: 'x' }]),
    ).resolves.toBeUndefined();
  });

  it.each([
    ['GNU long link', 'K'],
    ['sparse', 'S'],
    ['FIFO', '6'],
    ['contiguous', '7'],
  ])('rejects %s entries', async (_label, type) => {
    await expect(
      check([...GOOD_ENTRIES, { name: `filestore/${DB}/z`, type, content: 'x\0' }]),
    ).rejects.toThrow(/unsupported type/);
  });

  it.each([
    ['non-octal', '0000089\0\0\0\0'],
    ['negative', '-000001\0\0\0\0\0'],
    ['NaN text', 'abcdefg\0\0\0\0\0'],
    ['base-256', '\x80\0\0\0\0\0\0\0\0\0\0\x10'],
    ['blank', '\0'.repeat(12)],
  ])('rejects %s size fields', async (_label, field) => {
    const tar = buildTar(GOOD_ENTRIES);
    const header = tar.subarray(0, 512);
    header.fill(0, 124, 136);
    header.write(field, 124, 'latin1');
    header.write('        ', 148, 'latin1');
    let sum = 0;
    for (const byte of header) sum += byte;
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
    const file = path.join(tmp, 'bad-size.tar');
    fs.writeFileSync(file, tar);
    await expect(assertSafeFilestoreTar(file, DB)).rejects.toThrow(/malformed size/);
  });

  it('rejects corrupt or truncated archives', async () => {
    const file = path.join(tmp, 'bad.tar');
    const tar = buildTar(GOOD_ENTRIES);
    tar[0] = 'X'.charCodeAt(0);
    fs.writeFileSync(file, tar);
    await expect(listTarEntries(file)).rejects.toThrow(/checksum/);
    fs.writeFileSync(file, buildTar(GOOD_ENTRIES).subarray(0, 2048));
    await expect(listTarEntries(file)).rejects.toThrow(/end-of-archive|truncated/);
  });

  it('round-trips the single-file tar writer', async () => {
    const src = path.join(tmp, 'payload');
    fs.writeFileSync(src, 'x'.repeat(700));
    const out = path.join(tmp, 'single.tar');
    const chunks: Buffer[] = [];
    for await (const chunk of singleFileTar('payload.dump', src, 700)) chunks.push(chunk as Buffer);
    fs.writeFileSync(out, Buffer.concat(chunks));
    expect(await listTarEntries(out)).toEqual([{ path: 'payload.dump', type: '0', linkPath: '' }]);
  });
});

describe('writeCheckpoint', () => {
  const meta = { odooVersion: '18', database: DB };
  const pgDump = async (file: string) => fs.writeFileSync(file, 'dump');
  const filestoreTar = async (file: string) => fs.writeFileSync(file, buildTar(GOOD_ENTRIES));

  it('writes files and a manifest that verifies', async () => {
    const dir = path.join(tmp, 'out', 'cp');
    const artifact = await writeCheckpoint(dir, meta, { pgDump, filestoreTar });
    expect(artifact).toMatchObject({
      format: 'godoo-odoo-checkpoint',
      version: 1,
      odooVersion: '18.0',
      database: DB,
      pgDumpSha256: sha256('dump'),
    });
    expect(artifact.pgDumpFile).toMatch(/^database-[0-9a-f]{12}\.dump$/);
    expect(artifact.filestoreTarFile).toMatch(/^filestore-[0-9a-f]{12}\.tar$/);
    expect(JSON.parse(fs.readFileSync(path.join(dir, CHECKPOINT_MANIFEST_FILE), 'utf8'))).toEqual(
      artifact,
    );
    await expect(verifyCheckpoint(artifact, { odooVersion: '18.0' })).resolves.toBeDefined();
    expect(fs.readdirSync(path.join(tmp, 'out'))).toEqual(['cp']);
  });

  it('omits the filestore when no producer is given', async () => {
    const artifact = await writeCheckpoint(path.join(tmp, 'cp'), meta, { pgDump });
    expect(artifact.filestoreTarFile).toBeUndefined();
    expect(fs.readdirSync(path.join(tmp, 'cp')).sort()).toEqual(
      [CHECKPOINT_MANIFEST_FILE, artifact.pgDumpFile].sort(),
    );
  });

  it('leaves no directory or manifest behind when a producer fails', async () => {
    const dir = path.join(tmp, 'cp');
    const failing = async (file: string) => {
      fs.writeFileSync(file, 'partial');
      throw new Error('tar failed');
    };
    await expect(writeCheckpoint(dir, meta, { pgDump, filestoreTar: failing })).rejects.toThrow(
      'tar failed',
    );
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  it('keeps the previous checkpoint intact when a recapture fails', async () => {
    const dir = path.join(tmp, 'cp');
    const first = await writeCheckpoint(dir, meta, { pgDump, filestoreTar });
    const before = fs.readFileSync(path.join(dir, CHECKPOINT_MANIFEST_FILE), 'utf8');
    const filesBefore = fs.readdirSync(dir).sort();
    await expect(
      writeCheckpoint(dir, meta, {
        pgDump: async () => {
          throw new Error('pg_dump failed');
        },
      }),
    ).rejects.toThrow('pg_dump failed');
    expect(fs.readFileSync(path.join(dir, CHECKPOINT_MANIFEST_FILE), 'utf8')).toBe(before);
    expect(fs.readdirSync(dir).sort()).toEqual(filesBefore);
    await expect(verifyCheckpoint(dir)).resolves.toBeDefined();
    await expect(verifyCheckpoint(first)).resolves.toBeDefined();
  });

  it('keeps the previous checkpoint when the new tar is rejected mid-capture', async () => {
    const dir = path.join(tmp, 'cp');
    await writeCheckpoint(dir, meta, { pgDump, filestoreTar });
    const filesBefore = fs.readdirSync(dir).sort();
    const evil = async (file: string) =>
      fs.writeFileSync(file, buildTar([{ name: '/etc/passwd', content: 'x' }]));
    await expect(writeCheckpoint(dir, meta, { pgDump, filestoreTar: evil })).rejects.toThrow(
      /unsafe path/,
    );
    expect(fs.readdirSync(dir).sort()).toEqual(filesBefore);
    await expect(verifyCheckpoint(dir)).resolves.toBeDefined();
  });

  it('refuses a non-empty directory that is not a checkpoint, leaving it untouched', async () => {
    const dir = path.join(tmp, 'precious');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'keep me');
    await expect(writeCheckpoint(dir, meta, { pgDump })).rejects.toThrow(/Refusing/);
    fs.writeFileSync(path.join(dir, CHECKPOINT_MANIFEST_FILE), '{"not":"a checkpoint"}');
    await expect(writeCheckpoint(dir, meta, { pgDump })).rejects.toThrow(/not a valid checkpoint/);
    expect(fs.readdirSync(dir).sort()).toEqual([CHECKPOINT_MANIFEST_FILE, 'notes.txt']);
    expect(fs.readFileSync(path.join(dir, 'notes.txt'), 'utf8')).toBe('keep me');
  });

  it('accepts an existing empty directory', async () => {
    const dir = path.join(tmp, 'empty');
    fs.mkdirSync(dir);
    await expect(writeCheckpoint(dir, meta, { pgDump })).resolves.toBeDefined();
  });

  it('refuses a manifest symlink that escapes the checkpoint directory', async () => {
    const dir = writeFixture();
    const outside = path.join(tmp, 'outside.json');
    fs.renameSync(path.join(dir, CHECKPOINT_MANIFEST_FILE), outside);
    fs.symlinkSync(outside, path.join(dir, CHECKPOINT_MANIFEST_FILE));
    await expect(loadCheckpoint(dir)).rejects.toThrow(/outside the checkpoint directory/);
  });

  it('refuses to record an unsafe filestore tar', async () => {
    const dir = path.join(tmp, 'cp');
    const evil = async (file: string) =>
      fs.writeFileSync(file, buildTar([{ name: '/etc/passwd', content: 'x' }]));
    await expect(writeCheckpoint(dir, meta, { pgDump, filestoreTar: evil })).rejects.toThrow(
      /unsafe path/,
    );
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  it('replaces an existing checkpoint atomically', async () => {
    const dir = path.join(tmp, 'cp');
    await writeCheckpoint(dir, meta, { pgDump, filestoreTar });
    const second = await writeCheckpoint(dir, meta, {
      pgDump: async (file) => fs.writeFileSync(file, 'dump2'),
    });
    expect(second.pgDumpSha256).toBe(sha256('dump2'));
    expect(second.filestoreTarFile).toBeUndefined();
    expect(fs.readdirSync(dir).sort()).toEqual(
      [CHECKPOINT_MANIFEST_FILE, second.pgDumpFile].sort(),
    );
    expect(fs.readdirSync(tmp)).toEqual(['cp']);
  });

  it('rejects an unsafe database name before writing anything', async () => {
    await expect(
      writeCheckpoint(path.join(tmp, 'cp'), { odooVersion: '18', database: '../x' }, { pgDump }),
    ).rejects.toThrow(/database name/);
    expect(fs.readdirSync(tmp)).toEqual([]);
  });
});
