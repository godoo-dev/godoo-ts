/**
 * Container operations for checkpoints. Every command runs as an argv array via
 * the Docker exec API; no database name or path is interpolated into a shell.
 */

import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import { finished } from 'node:stream/promises';
import Dockerode from 'dockerode';
import type { StartedTestContainer } from 'testcontainers';
import { assertSafeDatabaseName, FILESTORE_TAR_ROOT, singleFileTar } from './checkpoint.js';

const FILESTORE_PARENT = `${FILESTORE_TAR_ROOT}/filestore`;

/** Run `cmd` in the container and stream its raw stdout into `file`. */
async function execToFile(container: StartedTestContainer, cmd: string[], file: string) {
  const docker = new Dockerode();
  const exec = await docker.getContainer(container.getId()).exec({
    Cmd: cmd,
    AttachStdout: true,
    AttachStderr: true,
  });
  const stream = await exec.start({ hijack: true, stdin: false });
  const out = createWriteStream(file, { flags: 'wx' });
  const err = new PassThrough();
  const errChunks: Buffer[] = [];
  err.on('data', (chunk: Buffer) => errChunks.push(chunk));
  docker.modem.demuxStream(stream, out, err);
  await finished(stream);
  out.end();
  await finished(out);
  const { ExitCode } = await exec.inspect();
  if (ExitCode !== 0) {
    throw new Error(`${cmd[0]} failed (${ExitCode}): ${Buffer.concat(errChunks).toString()}`);
  }
}

async function run(container: StartedTestContainer, cmd: string[], user?: string): Promise<void> {
  const result = await container.exec(cmd, user ? { user } : undefined);
  if (result.exitCode !== 0) {
    throw new Error(`${cmd[0]} failed (${result.exitCode}): ${result.stderr || result.stdout}`);
  }
}

export async function dumpDatabase(
  postgres: StartedTestContainer,
  database: string,
  username: string,
  file: string,
): Promise<void> {
  assertSafeDatabaseName(database);
  await execToFile(postgres, ['pg_dump', '-U', username, '-Fc', '-d', database], file);
}

/** Archive `filestore/<database>` (relative to /var/lib/odoo), creating it if empty. */
export async function archiveFilestore(
  odoo: StartedTestContainer,
  database: string,
  file: string,
): Promise<void> {
  assertSafeDatabaseName(database);
  await run(odoo, ['mkdir', '-p', '--', `${FILESTORE_PARENT}/${database}`]);
  await execToFile(
    odoo,
    [
      'tar',
      '-C',
      FILESTORE_TAR_ROOT,
      '-cf',
      '-',
      '--no-recursion',
      'filestore',
      '--recursion',
      `filestore/${database}`,
    ],
    file,
  );
}

/** Drop (terminating sessions), recreate and `pg_restore` the database. */
export async function restoreDatabase(
  postgres: StartedTestContainer,
  database: string,
  username: string,
  dumpPath: string,
): Promise<void> {
  assertSafeDatabaseName(database);
  const containerFile = `godoo-checkpoint-${randomBytes(6).toString('hex')}.dump`;
  const { size } = await stat(dumpPath);
  await postgres.copyArchiveToContainer(singleFileTar(containerFile, dumpPath, size), '/tmp');
  const inContainer = `/tmp/${containerFile}`;
  try {
    await run(postgres, ['dropdb', '-U', username, '--if-exists', '--force', '--', database]);
    await run(postgres, ['createdb', '-U', username, '--', database]);
    await run(postgres, [
      'pg_restore',
      '-U',
      username,
      '-d',
      database,
      '--no-owner',
      '--role',
      username,
      '--exit-on-error',
      inContainer,
    ]);
  } finally {
    await postgres.exec(['rm', '-f', '--', inContainer]);
  }
}

/** Replace `filestore/<database>` in a running Odoo container; no tar clears it. */
export async function replaceFilestore(
  odoo: StartedTestContainer,
  database: string,
  tarPath: string | undefined,
): Promise<void> {
  assertSafeDatabaseName(database);
  await run(odoo, ['rm', '-rf', '--', `${FILESTORE_PARENT}/${database}`]);
  if (tarPath) await odoo.copyArchiveToContainer(createReadStream(tarPath), FILESTORE_TAR_ROOT);
}

/**
 * Restart the Odoo server process in place with SIGHUP. Odoo re-execs itself
 * (dropping --init), so the container, its mapped ports and the client URL stay
 * valid while the Registry is rebuilt from the restored database.
 */
export async function reloadOdoo(odoo: StartedTestContainer, timeoutMs: number): Promise<void> {
  const docker = new Dockerode();
  const container = docker.getContainer(odoo.getId());
  const countBanners = async () => {
    const logs = await container.logs({ stdout: true, stderr: true, follow: false });
    return logs.toString('utf8').split('Odoo version').length - 1;
  };
  // Daemon-side boundary: count banners already logged, then wait for one more.
  const prior = await countBanners();
  await container.kill({ signal: 'SIGHUP' });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await countBanners()) > prior) return;
    const info = await container.inspect();
    if (!info.State.Running) throw new Error('Odoo container exited while reloading');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Odoo did not restart after SIGHUP within timeout');
}
