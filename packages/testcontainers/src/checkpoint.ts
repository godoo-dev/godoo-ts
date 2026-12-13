/**
 * Post-seed checkpoints: a PostgreSQL `pg_dump -Fc` plus an optional tar of the
 * database's Odoo filestore, described by a versioned `checkpoint.json` manifest.
 *
 * This module holds the host-side, Docker-free parts: manifest validation, path
 * containment, digest verification, tar entry inspection and atomic writes.
 */

import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, constants as fsConstants } from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { normaliseOdooVersion } from './version.js';

export const CHECKPOINT_MANIFEST_FILE = 'checkpoint.json';
export const CHECKPOINT_FORMAT = 'godoo-odoo-checkpoint';
export const CHECKPOINT_VERSION = 1;
const PG_DUMP_FILE = 'database.dump';
const FILESTORE_TAR_FILE = 'filestore.tar';

export interface CheckpointArtifact {
  readonly format: 'godoo-odoo-checkpoint';
  readonly version: 1;
  readonly odooVersion: string;
  readonly database: string;
  /** Path of the `pg_dump -Fc` file, relative to the checkpoint directory. */
  readonly pgDumpFile: string;
  readonly pgDumpSha256: string;
  /** Path of the filestore tar, relative to the checkpoint directory. */
  readonly filestoreTarFile?: string;
  readonly filestoreTarSha256?: string;
}

export interface CaptureCheckpointOptions {
  /** Also archive `/var/lib/odoo/filestore/<database>` (default: true). */
  includeFilestore?: boolean;
}

export interface VerifyCheckpointOptions {
  /** Reject the checkpoint unless it was captured from this Odoo version. */
  odooVersion?: string;
}

/** Directory each loaded or captured artifact's relative files resolve against. */
const checkpointDirs = new WeakMap<CheckpointArtifact, string>();

/** Odoo's own database-name rule; also keeps names safe as argv and path segments. */
const DATABASE_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

export function assertSafeDatabaseName(database: unknown): asserts database is string {
  if (typeof database !== 'string' || !DATABASE_RE.test(database)) {
    throw new Error(`Invalid checkpoint database name: ${JSON.stringify(database)}`);
  }
}

/** Validate the manifest shape and return a frozen, field-exact copy. */
export function parseCheckpointManifest(raw: unknown): CheckpointArtifact {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('Checkpoint manifest must be a JSON object');
  }
  const m = raw as Record<string, unknown>;
  if (m.format !== CHECKPOINT_FORMAT) {
    throw new Error(`Unsupported checkpoint format: ${JSON.stringify(m.format)}`);
  }
  if (m.version !== CHECKPOINT_VERSION) {
    throw new Error(`Unsupported checkpoint version: ${JSON.stringify(m.version)}`);
  }
  if (typeof m.odooVersion !== 'string' || !/^\d+(\.\d+)?$/.test(m.odooVersion)) {
    throw new Error(`Invalid checkpoint odooVersion: ${JSON.stringify(m.odooVersion)}`);
  }
  assertSafeDatabaseName(m.database);
  assertRelativeFile(m.pgDumpFile, 'pgDumpFile');
  assertSha256(m.pgDumpSha256, 'pgDumpSha256');
  const hasTar = m.filestoreTarFile !== undefined;
  if (hasTar !== (m.filestoreTarSha256 !== undefined)) {
    throw new Error('filestoreTarFile and filestoreTarSha256 must be given together');
  }
  if (hasTar) {
    assertRelativeFile(m.filestoreTarFile, 'filestoreTarFile');
    assertSha256(m.filestoreTarSha256, 'filestoreTarSha256');
  }
  return Object.freeze({
    format: CHECKPOINT_FORMAT,
    version: CHECKPOINT_VERSION,
    odooVersion: m.odooVersion,
    database: m.database,
    pgDumpFile: m.pgDumpFile as string,
    pgDumpSha256: m.pgDumpSha256 as string,
    ...(hasTar
      ? {
          filestoreTarFile: m.filestoreTarFile as string,
          filestoreTarSha256: m.filestoreTarSha256 as string,
        }
      : {}),
  });
}

function assertSha256(value: unknown, field: string): void {
  if (typeof value !== 'string' || !SHA256_RE.test(value)) {
    throw new Error(`Invalid checkpoint ${field}: expected a lowercase hex SHA-256`);
  }
}

/** Reject anything but a plain relative path that stays below its base directory. */
function assertRelativeFile(value: unknown, field: string): asserts value is string {
  if (typeof value !== 'string' || value === '' || value.includes('\0')) {
    throw new Error(`Invalid checkpoint ${field}`);
  }
  if (path.posix.isAbsolute(value) || path.win32.isAbsolute(value) || value.includes('\\')) {
    throw new Error(`Checkpoint ${field} must be a relative path: ${value}`);
  }
  if (value.split('/').some((segment) => segment === '..' || segment === '')) {
    throw new Error(`Checkpoint ${field} must not traverse directories: ${value}`);
  }
}

/** Resolve a manifest file inside `dir`, following symlinks, and refuse escapes. */
export async function resolveCheckpointFile(dir: string, relative: string): Promise<string> {
  const realDir = await fsp.realpath(dir);
  const candidate = path.resolve(realDir, relative);
  const real = await fsp.realpath(candidate);
  const rel = path.relative(realDir, real);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Checkpoint file resolves outside the checkpoint directory: ${relative}`);
  }
  const stat = await fsp.stat(real);
  if (!stat.isFile()) throw new Error(`Checkpoint file is not a regular file: ${relative}`);
  return real;
}

/**
 * Load `checkpoint.json` from a checkpoint directory or the manifest path itself.
 * A manifest found inside a directory must resolve inside that directory (no
 * symlink escape). The returned artifact is bound to the manifest's directory.
 */
export async function loadCheckpoint(location: string): Promise<CheckpointArtifact> {
  const stat = await fsp.stat(location);
  let manifestPath: string;
  let dir: string;
  if (stat.isDirectory()) {
    dir = await fsp.realpath(location);
    manifestPath = await resolveCheckpointFile(dir, CHECKPOINT_MANIFEST_FILE);
  } else {
    manifestPath = path.resolve(location);
    dir = path.dirname(manifestPath);
  }
  const raw = JSON.parse(await fsp.readFile(manifestPath, 'utf8')) as unknown;
  const artifact = parseCheckpointManifest(raw);
  checkpointDirs.set(artifact, dir);
  return artifact;
}

export interface VerifiedCheckpoint {
  artifact: CheckpointArtifact;
  pgDumpPath: string;
  filestoreTarPath?: string;
}

/** Resolve, parse and version-check a checkpoint into a manifest bound to its directory. */
async function prepareCheckpoint(
  checkpoint: CheckpointArtifact | string,
  options: VerifyCheckpointOptions,
): Promise<{ artifact: CheckpointArtifact; dir: string }> {
  const loaded = typeof checkpoint === 'string' ? await loadCheckpoint(checkpoint) : checkpoint;
  const dir = checkpointDirs.get(loaded);
  if (!dir) {
    throw new Error(
      'Checkpoint artifact has no known directory; pass the checkpoint directory path ' +
        'or an artifact returned by captureCheckpoint()/loadCheckpoint()',
    );
  }
  const artifact = parseCheckpointManifest(loaded);
  checkpointDirs.set(artifact, dir);
  if (
    options.odooVersion !== undefined &&
    normaliseOdooVersion(artifact.odooVersion) !== normaliseOdooVersion(options.odooVersion)
  ) {
    throw new Error(
      `Checkpoint was captured from Odoo ${artifact.odooVersion}, ` +
        `but this container runs Odoo ${options.odooVersion}`,
    );
  }
  return { artifact, dir };
}

/**
 * Validate a checkpoint in place: manifest schema, Odoo version, file
 * containment, SHA-256 digests and filestore tar entries. The files may change
 * after this returns; use {@link stageVerifiedCheckpoint} before restoring.
 */
export async function verifyCheckpoint(
  checkpoint: CheckpointArtifact | string,
  options: VerifyCheckpointOptions = {},
): Promise<VerifiedCheckpoint> {
  const { artifact, dir } = await prepareCheckpoint(checkpoint, options);
  const pgDumpPath = await resolveCheckpointFile(dir, artifact.pgDumpFile);
  await assertDigest(pgDumpPath, artifact.pgDumpSha256, 'pgDumpFile');
  if (artifact.filestoreTarFile === undefined) return { artifact, pgDumpPath };

  const filestoreTarPath = await resolveCheckpointFile(dir, artifact.filestoreTarFile);
  await assertDigest(filestoreTarPath, artifact.filestoreTarSha256 as string, 'filestoreTarFile');
  await assertSafeFilestoreTar(filestoreTarPath, artifact.database);
  return { artifact, pgDumpPath, filestoreTarPath };
}

export interface StagedCheckpoint extends VerifiedCheckpoint {
  /** Remove the private staging directory. Safe to call more than once. */
  cleanup: () => Promise<void>;
}

/**
 * Copy the checkpoint's files into a fresh private directory, then verify the
 * digests and inspect the tar on those exact copies. Restore from the returned
 * paths so the bytes that were verified are the bytes that are used.
 */
export async function stageVerifiedCheckpoint(
  checkpoint: CheckpointArtifact | string,
  options: VerifyCheckpointOptions = {},
): Promise<StagedCheckpoint> {
  const { artifact, dir } = await prepareCheckpoint(checkpoint, options);
  const staging = await fsp.mkdtemp(path.join(os.tmpdir(), 'godoo-checkpoint-stage-'));
  const cleanup = () => fsp.rm(staging, { recursive: true, force: true });
  try {
    const pgDumpPath = path.join(staging, PG_DUMP_FILE);
    await stageFile(dir, artifact.pgDumpFile, pgDumpPath);
    await assertDigest(pgDumpPath, artifact.pgDumpSha256, 'pgDumpFile');
    if (artifact.filestoreTarFile === undefined) return { artifact, pgDumpPath, cleanup };

    const filestoreTarPath = path.join(staging, FILESTORE_TAR_FILE);
    await stageFile(dir, artifact.filestoreTarFile, filestoreTarPath);
    await assertDigest(filestoreTarPath, artifact.filestoreTarSha256 as string, 'filestoreTarFile');
    await assertSafeFilestoreTar(filestoreTarPath, artifact.database);
    return { artifact, pgDumpPath, filestoreTarPath, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

async function stageFile(dir: string, relative: string, destination: string): Promise<void> {
  const source = await resolveCheckpointFile(dir, relative);
  await fsp.copyFile(source, destination, fsConstants.COPYFILE_EXCL);
  await fsp.chmod(destination, 0o600);
}

async function assertDigest(file: string, expected: string, field: string): Promise<void> {
  const actual = await sha256File(file);
  if (actual !== expected) {
    throw new Error(`Checkpoint ${field} SHA-256 mismatch: expected ${expected}, got ${actual}`);
  }
}

export async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

// ── Filestore tar ────────────────────────────────────────────────────────────

/** Filestore tars are rooted at /var/lib/odoo and hold `filestore/<database>/…`. */
export const FILESTORE_TAR_ROOT = '/var/lib/odoo';

export interface TarEntry {
  path: string;
  type: string;
  linkPath: string;
}

/**
 * List tar entries of the exact subset capture emits. Only per-entry PAX
 * extended headers (`x`) carrying whitelisted metadata are accepted besides
 * entries; global PAX (`g`), GNU long names (`L`/`K`) and malformed size fields
 * are rejected. Header checksums are verified. Entry types are not judged here.
 */
export async function listTarEntries(file: string): Promise<TarEntry[]> {
  const handle = await fsp.open(file, 'r');
  try {
    const { size: fileSize } = await handle.stat();
    const entries: TarEntry[] = [];
    const header = Buffer.alloc(512);
    let offset = 0;
    let pendingPath: string | undefined;
    let seenPax = false;
    while (offset + 512 <= fileSize) {
      await readExactly(handle, header, offset);
      if (header.every((byte) => byte === 0)) return entries;
      assertTarChecksum(header, offset);
      const size = parseTarSize(header);
      const type = String.fromCharCode(header[156] ?? 0);
      const dataOffset = offset + 512;
      if (dataOffset + size > fileSize) throw new Error('Filestore tar is truncated');
      offset = dataOffset + Math.ceil(size / 512) * 512;

      if (type === 'x') {
        if (seenPax) throw new Error('Filestore tar has consecutive PAX headers');
        seenPax = true;
        pendingPath = (await readPax(handle, dataOffset, size)).path;
        continue;
      }
      assertNotMetaType(type);
      entries.push(entryFromHeader(header, type, size, pendingPath));
      pendingPath = undefined;
      seenPax = false;
    }
    throw new Error('Filestore tar has no end-of-archive marker');
  } finally {
    await handle.close();
  }
}

const MAX_PAX_BYTES = 1024 * 1024;

async function readPax(
  handle: fsp.FileHandle,
  offset: number,
  size: number,
): Promise<{ path?: string }> {
  if (size > MAX_PAX_BYTES) throw new Error('Filestore tar PAX header is too large');
  const data = Buffer.alloc(size);
  await readExactly(handle, data, offset);
  return parsePax(data);
}

function assertNotMetaType(type: string): void {
  if (type === 'g') throw new Error('Filestore tar global PAX headers are not allowed');
  if (type === 'L' || type === 'K') {
    throw new Error(`Filestore tar has unsupported type ${JSON.stringify(type)} header`);
  }
}
/** PAX keys that cannot change an entry's size, link target or sparse layout. */
const SAFE_PAX_KEYS = new Set(['path', 'mtime', 'atime', 'ctime', 'uid', 'gid', 'uname', 'gname']);

function entryFromHeader(
  header: Buffer,
  type: string,
  size: number,
  pendingPath: string | undefined,
): TarEntry {
  const name = cString(header, 0, 100);
  // Only POSIX ustar ("ustar\0") has a prefix field; GNU tar reuses those bytes.
  const isPosix = header.subarray(257, 263).toString('latin1') === 'ustar\0';
  const prefix = isPosix ? cString(header, 345, 155) : '';
  if (type === '5' && size !== 0) throw new Error('Filestore tar directory entry has data');
  return {
    path: pendingPath ?? (prefix ? `${prefix}/${name}` : name),
    type,
    linkPath: cString(header, 157, 100),
  };
}

async function readExactly(
  handle: fsp.FileHandle,
  buffer: Buffer,
  position: number,
): Promise<void> {
  const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
  if (bytesRead !== buffer.length) throw new Error('Filestore tar is truncated');
}

function cString(buffer: Buffer, start: number, length: number): string {
  const slice = buffer.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString('utf8');
}

/** Strict octal size: full 12-byte field, digits 0-7 with leading spaces and trailing NUL/space only. */
function parseTarSize(header: Buffer): number {
  const raw = header.subarray(124, 136);
  let end = raw.length;
  while (end > 0 && (raw[end - 1] === 0 || raw[end - 1] === 0x20)) end--;
  let start = 0;
  while (start < end && raw[start] === 0x20) start++;
  const text = raw.subarray(start, end).toString('latin1');
  if (!/^[0-7]{1,11}$/.test(text)) {
    throw new Error(`Filestore tar has a malformed size field: ${JSON.stringify(text)}`);
  }
  return Number.parseInt(text, 8);
}

function assertTarChecksum(header: Buffer, offset: number): void {
  const stored = Number.parseInt(cString(header, 148, 8).trim(), 8);
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : (header[i] ?? 0);
  if (stored !== sum) throw new Error(`Filestore tar header checksum mismatch at byte ${offset}`);
}

/** Parse a per-entry PAX header, accepting only whitelisted keys. */
function parsePax(data: Buffer): { path?: string } {
  const result: { path?: string } = {};
  let pos = 0;
  while (pos < data.length) {
    const space = data.indexOf(0x20, pos);
    const lengthText = space === -1 ? '' : data.subarray(pos, space).toString('latin1');
    const length = /^[0-9]+$/.test(lengthText) ? Number.parseInt(lengthText, 10) : 0;
    if (length <= 0 || pos + length > data.length || data[pos + length - 1] !== 0x0a) {
      throw new Error('Malformed PAX header');
    }
    const record = data.subarray(space + 1, pos + length - 1).toString('utf8');
    const eq = record.indexOf('=');
    if (eq <= 0) throw new Error('Malformed PAX header');
    const key = record.slice(0, eq);
    if (!SAFE_PAX_KEYS.has(key)) {
      throw new Error(`Filestore tar PAX key is not allowed: ${key}`);
    }
    if (key === 'path') result.path = record.slice(eq + 1);
    pos += length;
  }
  return result;
}

const REGULAR_TYPES = new Set(['0', '\0']);

/**
 * Accept only regular files and directories under `filestore/<database>`.
 * Absolute names, `..` segments, links of any kind and device/FIFO/sparse
 * entries are rejected, so extraction cannot write or point outside it.
 */
export async function assertSafeFilestoreTar(file: string, database: string): Promise<void> {
  assertSafeDatabaseName(database);
  const root = `filestore/${database}`;
  for (const entry of await listTarEntries(file)) {
    const normalised = normaliseTarPath(entry.path);
    const isRoot = normalised === 'filestore' || normalised === root;
    if (!isRoot && !normalised.startsWith(`${root}/`)) {
      throw new Error(`Filestore tar entry is outside ${root}: ${entry.path}`);
    }
    const isDir = entry.type === '5';
    if (normalised === 'filestore' && !isDir) {
      throw new Error('Filestore tar entry "filestore" must be a directory');
    }
    if (!isDir && !REGULAR_TYPES.has(entry.type)) {
      const link = entry.linkPath ? ` (link to ${entry.linkPath})` : '';
      throw new Error(
        `Filestore tar entry ${entry.path} has unsupported type ${JSON.stringify(entry.type)}${link}`,
      );
    }
  }
}

function normaliseTarPath(raw: string): string {
  if (raw.startsWith('/') || raw.includes('\\') || raw.includes('\0')) {
    throw new Error(`Filestore tar entry has an unsafe path: ${raw}`);
  }
  const segments = raw
    .replace(/^(\.\/)+/, '')
    .replace(/\/+$/, '')
    .split('/');
  if (segments.some((segment) => segment === '..' || segment === '')) {
    throw new Error(`Filestore tar entry traverses directories: ${raw}`);
  }
  return segments.join('/');
}

/** Build a single-file ustar stream, used to place a dump inside a container. */
export function singleFileTar(name: string, file: string, size: number): Readable {
  if (Buffer.byteLength(name) > 100) throw new Error('Tar member name too long');
  const header = Buffer.alloc(512);
  header.write(name, 0, 'utf8');
  header.write('0000644\0', 100, 'latin1');
  header.write('0000000\0', 108, 'latin1');
  header.write('0000000\0', 116, 'latin1');
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'latin1');
  header.write(
    `${Math.floor(Date.now() / 1000)
      .toString(8)
      .padStart(11, '0')}\0`,
    136,
    'latin1',
  );
  header.write('        ', 148, 'latin1');
  header.write('0', 156, 'latin1');
  header.write('ustar\u000000', 257, 'latin1');
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
  const padding = Buffer.alloc((512 - (size % 512)) % 512);
  return Readable.from(
    (async function* () {
      yield header;
      for await (const chunk of createReadStream(file)) yield chunk as Buffer;
      yield padding;
      yield Buffer.alloc(1024);
    })(),
  );
}

// ── Atomic capture ───────────────────────────────────────────────────────────

export interface CheckpointProducers {
  /** Write the `pg_dump -Fc` output to `file`. */
  pgDump: (file: string) => Promise<void>;
  /** Write the filestore tar to `file`; omit to capture the database only. */
  filestoreTar?: (file: string) => Promise<void>;
}

/**
 * Write a checkpoint into `dir`. New dump/tar files get unique names, the new
 * manifest is written to a temp file and published with a single atomic
 * `rename()` over `checkpoint.json`, and only then are the files of the previous
 * manifest removed. A failure leaves any previous checkpoint fully usable.
 *
 * `dir` must be missing, empty, or already contain a valid `checkpoint.json`;
 * unrelated directories are never touched.
 */
export async function writeCheckpoint(
  dir: string,
  meta: { odooVersion: string; database: string },
  producers: CheckpointProducers,
): Promise<CheckpointArtifact> {
  assertSafeDatabaseName(meta.database);
  const target = path.resolve(dir);
  const previous = await readPreviousCheckpoint(target);
  const created = previous === 'missing';
  await fsp.mkdir(target, { recursive: true });

  const suffix = randomBytes(6).toString('hex');
  const dumpName = `database-${suffix}.dump`;
  const tarName = `filestore-${suffix}.tar`;
  const manifestTmp = `.${CHECKPOINT_MANIFEST_FILE}.${suffix}.tmp`;
  const written = [dumpName, tarName, manifestTmp].map((name) => path.join(target, name));
  try {
    await producers.pgDump(path.join(target, dumpName));
    const pgDumpSha256 = await sha256File(path.join(target, dumpName));
    let filestore: { filestoreTarFile: string; filestoreTarSha256: string } | undefined;
    if (producers.filestoreTar) {
      const tarPath = path.join(target, tarName);
      await producers.filestoreTar(tarPath);
      await assertSafeFilestoreTar(tarPath, meta.database);
      filestore = { filestoreTarFile: tarName, filestoreTarSha256: await sha256File(tarPath) };
    }
    const artifact = parseCheckpointManifest({
      format: CHECKPOINT_FORMAT,
      version: CHECKPOINT_VERSION,
      odooVersion: normaliseOdooVersion(meta.odooVersion),
      database: meta.database,
      pgDumpFile: dumpName,
      pgDumpSha256,
      ...filestore,
    });
    await fsp.writeFile(path.join(target, manifestTmp), `${JSON.stringify(artifact, null, 2)}\n`, {
      flag: 'wx',
    });
    await fsp.rename(path.join(target, manifestTmp), path.join(target, CHECKPOINT_MANIFEST_FILE));
    checkpointDirs.set(artifact, await fsp.realpath(target));
    if (previous !== 'missing' && previous !== 'empty') {
      await removeSuperseded(target, previous, artifact);
    }
    return artifact;
  } catch (error) {
    await Promise.all(written.map((file) => fsp.rm(file, { force: true })));
    if (created) await fsp.rmdir(target).catch(() => undefined);
    throw error;
  }
}

/** The previous valid manifest, or 'missing' / 'empty'; refuses unrelated content. */
async function readPreviousCheckpoint(
  target: string,
): Promise<CheckpointArtifact | 'missing' | 'empty'> {
  let entries: string[];
  try {
    entries = await fsp.readdir(target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return 'missing';
    if (code === 'ENOTDIR') throw new Error(`Checkpoint path is not a directory: ${target}`);
    throw error;
  }
  if (entries.length === 0) return 'empty';
  const refuse = (reason: string) =>
    new Error(
      `Refusing to write a checkpoint into non-empty directory ${target}: ${reason}. ` +
        'Use an empty or new directory, or one that already holds a checkpoint.',
    );
  if (!entries.includes(CHECKPOINT_MANIFEST_FILE)) throw refuse('no checkpoint.json');
  try {
    return await loadCheckpoint(target);
  } catch {
    throw refuse('its checkpoint.json is not a valid checkpoint manifest');
  }
}

/** Delete files the previous manifest referenced that the new one no longer does. */
async function removeSuperseded(
  target: string,
  previous: CheckpointArtifact,
  current: CheckpointArtifact,
): Promise<void> {
  const keep = new Set([CHECKPOINT_MANIFEST_FILE, current.pgDumpFile, current.filestoreTarFile]);
  for (const name of [previous.pgDumpFile, previous.filestoreTarFile]) {
    if (name === undefined || keep.has(name)) continue;
    try {
      const safe = await resolveCheckpointFile(target, name);
      await fsp.rm(safe, { force: true });
    } catch {
      // Ignore missing or uncontained superseded paths; never delete outside target.
    }
  }
}
