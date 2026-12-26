/**
 * Custom Testcontainer module for Odoo development.
 *
 * Provides high-level API for starting Odoo with specific modules,
 * custom addons, and proper cleanup.
 */

import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  ModuleLifecycleError,
  ModuleManager,
  type ModulePrerequisiteInspection,
  OdooClient,
  OdooNetworkError,
  OdooSafetyError,
} from '@godoo-dev/client';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import Dockerode, { type HostConfig } from 'dockerode';
import {
  GenericContainer,
  Network,
  type StartedNetwork,
  type StartedTestContainer,
  Wait,
} from 'testcontainers';
import {
  type CaptureCheckpointOptions,
  type CheckpointArtifact,
  FILESTORE_TAR_ROOT,
  type StagedCheckpoint,
  stageVerifiedCheckpoint,
  writeCheckpoint,
} from './checkpoint.js';
import {
  archiveFilestore,
  dumpDatabase,
  reloadOdoo,
  replaceFilestore,
  restoreDatabase,
} from './checkpoint-docker.js';
import { POSTGRES_COMMAND, postgresHealthCheck, postgresImage } from './postgres-image.js';
import {
  createSnapshotCache,
  ensureSnapshotDir,
  hasSnapshot,
  restoreSnapshot,
  type SnapshotCache,
  type SnapshotCacheOptions,
  saveSnapshot,
  snapshotBindMount,
} from './snapshot-cache.js';
import { normaliseOdooVersion } from './version.js';

/** Bind only the run's ephemeral published ports, never a shared LAN interface. */
function bindLoopback(config: HostConfig): void {
  for (const bindings of Object.values(config.PortBindings ?? {}) as { HostIp?: string }[][]) {
    for (const binding of bindings ?? []) binding.HostIp = '127.0.0.1';
  }
}
class LoopbackOdooContainer extends GenericContainer {
  protected async beforeContainerCreated(): Promise<void> {
    bindLoopback(this.hostConfig);
  }
}
class LoopbackPostgresContainer extends PostgreSqlContainer {
  protected async beforeContainerCreated(): Promise<void> {
    bindLoopback(this.hostConfig);
  }
}

/** Remove only this invocation's labeled containers and exact newly created network. */
async function cleanupOwnedRun(
  containers: StartedTestContainer[],
  network: StartedNetwork,
  runId: string,
): Promise<void> {
  const docker = new Dockerode();
  await Promise.allSettled(containers.map((c) => c.stop()));
  const filters = { label: [`dev.godoo.test-run=${runId}`] };
  const remaining = await docker.listContainers({ all: true, filters });
  for (const info of remaining) {
    if (info.Labels['dev.godoo.test-run'] !== runId)
      throw new Error('Container ownership mismatch');
    await docker.getContainer(info.Id).remove({ force: true, v: true });
  }
  try {
    await network.stop();
  } catch (error) {
    // A shared/foreign endpoint must not be force-disconnected to make cleanup green.
    const networks = await docker.listNetworks({ filters: { id: [network.getId()] } });
    if (networks.length) throw error;
  }
  const leaked = await docker.listContainers({ all: true, filters });
  if (leaked.length)
    throw new Error(`Owned containers leaked: ${leaked.map((c) => c.Id).join(',')}`);
  const networks = await docker.listNetworks({ filters: { id: [network.getId()] } });
  if (networks.length) throw new Error(`Owned network leaked: ${network.getId()}`);
  console.log(
    'GODOO_CLEANUP_PROOF ' +
      JSON.stringify({
        runId,
        networkId: network.getId(),
        containers: containers.map((c) => c.getId()),
        remainingContainers: 0,
        remainingNetworks: 0,
      }),
  );
}

// ── Public types ────────────────────────────────────────────────────

export interface AddonsMount {
  /** Local source directory (e.g., './oca-addons' or './my-custom-addons') */
  source: string;
  /** Mount point inside container (e.g., '/mnt/oca-addons') */
  target?: string;
  /** Mount mode (default: 'ro' for read-only) */
  mode?: 'ro' | 'rw';
}

export interface OdooTestContainerOptions {
  /** Odoo modules to install (e.g., ['hr_attendance', 'project', 'sale']) */
  modules?: string[];
  /** Custom addons to mount - can be string (single path) or AddonsMount[] (multiple) */
  addonsPath?: string | AddonsMount[];
  /** Database name (default: 'test_odoo') */
  database?: string;
  /** Admin password (default: 'admin') */
  adminPassword?: string;
  /** Additional environment variables */
  env?: Record<string, string>;
  /** Startup timeout in ms (default: 180000) */
  startupTimeout?: number;
  /**
   * Cache the post-init/module-install database baseline as a local pg_dump.
   * Enabled by default. Set false to force a cold Odoo init every time.
   */
  snapshot?: boolean | SnapshotCacheOptions;
  /**
   * Start from a checkpoint (directory, `checkpoint.json` path or loaded artifact).
   * The manifest, digests and Odoo version are verified first; the database and
   * filestore are restored before Odoo starts, and snapshot caching is skipped.
   * `database` defaults to the checkpoint's database and must match it if given.
   */
  fromCheckpoint?: CheckpointArtifact | string;
}

export interface StartedOdooContainer {
  odooContainer: StartedTestContainer;
  postgresContainer: StartedPostgreSqlContainer | StartedTestContainer;
  client: OdooClient;
  moduleManager: ModuleManager;
  url: string;
  database: string;
  /** Normalised Odoo version of the running container (e.g. '18.0'). */
  odooVersion: string;
  /**
   * Write a checkpoint of the database (`pg_dump -Fc`) and, unless
   * `includeFilestore` is false, its filestore into `dir`, atomically.
   */
  captureCheckpoint: (
    dir: string,
    options?: CaptureCheckpointOptions,
  ) => Promise<CheckpointArtifact>;
  /**
   * Verify and restore a checkpoint into this container's database and filestore,
   * restart the Odoo server process for a fresh Registry, and re-authenticate
   * `client` in place. `url`, mapped ports and `client` stay valid.
   */
  restoreCheckpoint: (checkpoint: CheckpointArtifact | string) => Promise<void>;
  cleanup: () => Promise<void>;
}

/** Prepare the snapshot directory when caching and log how this start will proceed. */
function announceStart(snapshot: SnapshotCache, snapshotHit: boolean, modules: string[]): void {
  if (snapshot.enabled) {
    ensureSnapshotDir(snapshot);
    console.log(
      snapshotHit
        ? `⚡ Starting Odoo testcontainer from snapshot ${snapshot.key}`
        : `🚀 Starting Odoo testcontainer cold; will save snapshot ${snapshot.key}`,
    );
  } else {
    console.log(`🚀 Starting Odoo testcontainer with modules: ${modules.join(', ')}`);
  }
}

function odooStartCommand(database: string, snapshotHit: boolean): string[] {
  return snapshotHit
    ? ['--database', database, '--without-demo', 'all', '--max-cron-threads', '0']
    : [
        '--database',
        database,
        '--init',
        'base',
        '--without-demo',
        'all',
        '--max-cron-threads',
        '0',
      ];
}

/**
 * Wait for Odoo's ORM/session layer to be ready.
 *
 * /web/health returns 200 as soon as the HTTP listener binds, but the
 * ORM and session handler (/web/session/authenticate) may not be ready
 * for several more seconds. Polling authenticate — the same endpoint
 * that clients will use immediately after startup — ensures the server
 * is truly ready before we hand it to the test.
 *
 * @see atlas:base/session-authenticate-replies
 */
async function waitForOdooReady(
  url: string,
  database: string,
  adminPassword: string,
  maxAttempts = 30,
): Promise<void> {
  const authPayload = JSON.stringify({
    jsonrpc: '2.0',
    method: 'call',
    params: { db: database, login: 'admin', password: adminPassword },
  });

  for (let i = 0; i < maxAttempts; i++) {
    try {
      const response = await fetch(`${url}/web/session/authenticate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: authPayload,
      });

      if (response.ok) {
        // Odoo 18 answers a failed login with HTTP 200 too, with an error and
        // no result. Only proceed when the reply carries a uid (auth succeeded).
        const data = (await response.json()) as { result?: { uid?: number | false } };
        if (data.result?.uid) {
          console.log(`✅ Odoo session handler ready (attempt ${i + 1})`);
          return;
        }
      }
    } catch {
      // not ready yet — swallow and retry
    }

    console.log(`⏳ Waiting for Odoo session handler... (attempt ${i + 1}/${maxAttempts})`);
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  throw new Error('Odoo session handler did not become ready within timeout');
}

const REFUSED_ACTION_KEYS = [
  'error',
  'errors',
  'warning',
  'refused',
  'deferred',
  'status',
  'success',
] as const;

function isBatchCompletionResponse(response: unknown): boolean {
  if (!response || typeof response !== 'object' || Array.isArray(response)) return false;
  const action = response as Record<string, unknown>;
  if (Object.keys(action).length === 0) return true;
  if (REFUSED_ACTION_KEYS.some((key) => Object.hasOwn(action, key))) return false;
  const model = action.res_model;
  if (
    typeof model === 'string' &&
    (model.startsWith('base.module.') || model === 'ir.module.module')
  ) {
    return false;
  }
  if (action.type === 'ir.actions.client') return action.tag === 'reload';
  if (action.type === 'ir.actions.act_url') {
    return (action.url === '/web' || action.url === '/odoo') && action.target === 'self';
  }
  if (action.type !== 'ir.actions.act_window') return false;
  const context = action.context;
  return (
    typeof action.id === 'number' &&
    Number.isSafeInteger(action.id) &&
    action.id > 0 &&
    typeof model === 'string' &&
    /^[a-z_][a-z0-9_.]*$/.test(model) &&
    typeof action.view_mode === 'string' &&
    action.view_mode.split(',').every((mode) => /^[a-z][a-z0-9_]*$/.test(mode)) &&
    typeof action.target === 'string' &&
    ['current', 'new', 'inline', 'fullscreen', 'main'].includes(action.target) &&
    !!context &&
    typeof context === 'object' &&
    !Array.isArray(context) &&
    (context as Record<string, unknown>).disable_log === true
  );
}

function assertClosure(
  inspection: ModulePrerequisiteInspection,
  installed: boolean,
  phase: ModuleLifecycleError['phase'],
  invalidated: boolean,
): void {
  const valid =
    inspection.closureComplete &&
    inspection.diagnostics.length === 0 &&
    inspection.cycleEdges.length === 0 &&
    inspection.modules.every(
      (module) =>
        module.id !== null &&
        (module.status === 'installed' || (!installed && module.status === 'uninstalled')),
    );
  if (!valid) {
    throw new ModuleLifecycleError(
      `Module ${phase} failed: dependency closure must be complete with ${installed ? 'installed' : 'installed or uninstalled'} states`,
      phase,
      inspection,
      invalidated,
    );
  }
}

function assertIdentities(
  before: ModulePrerequisiteInspection,
  after: ModulePrerequisiteInspection,
): void {
  for (const previous of before.modules) {
    const current = after.modules.find((module) => module.name === previous.name);
    if (!current || current.id !== previous.id) {
      throw new ModuleLifecycleError(
        `Module '${previous.name}' changed identity during lifecycle operation`,
        'postcondition',
        after,
        true,
      );
    }
  }
}

export type BatchInstallOutcome = 'installed' | 'skipped' | 'fallback';

/**
 * Install all missing modules in one Odoo operation. Odoo rebuilds its registry after every
 * operation, so one call costs less than one call per module. Verifies prerequisite closure,
 * the batch response, post-install dependency closure and module identities like
 * `ModuleManager.installModule()`. The per-module pass that follows verifies each module, and
 * installs and reports whatever this call could not.
 * @see atlas:base/modules-install-lifecycle
 */
export async function installTogether(
  client: Pick<OdooClient, 'call' | 'searchRead'>,
  moduleManager: Pick<ModuleManager, 'inspectPrerequisites'>,
  modules: string[],
  onNetworkError?: () => Promise<void>,
): Promise<BatchInstallOutcome> {
  if (new Set(modules).size < 2) return 'skipped';
  const missing = await client.searchRead<{ id: number; name: string }>(
    'ir.module.module',
    [
      ['name', 'in', modules],
      ['state', '=', 'uninstalled'],
    ],
    { fields: ['id', 'name'] },
  );
  if (missing.length < 2) return 'skipped';
  const installedNames = missing.map((m) => m.name);
  const before = await moduleManager.inspectPrerequisites(installedNames);
  assertClosure(before, false, 'prerequisite', false);
  const targetIds = missing.map((m) => {
    const current = before.modules.find((mod) => mod.name === m.name);
    if (!current || current.id !== m.id || current.status !== 'uninstalled') {
      throw new ModuleLifecycleError(
        `Module '${m.name}' changed identity or state before batch install`,
        'prerequisite',
        before,
        false,
      );
    }
    return current.id;
  });
  const closureNames = before.modules.map((m) => m.name);
  let response: unknown;
  try {
    response = await client.call('ir.module.module', 'button_immediate_install', [targetIds]);
  } catch (error) {
    if (error instanceof OdooSafetyError) throw error;
    console.log(`⚠️ Installing modules one at a time after: ${String(error)}`);
    if (error instanceof OdooNetworkError && onNetworkError) {
      await onNetworkError();
    }
    return 'fallback';
  }
  const after = await moduleManager.inspectPrerequisites(closureNames);
  assertClosure(after, true, 'postcondition', true);
  assertIdentities(before, after);
  if (!isBatchCompletionResponse(response)) {
    throw new ModuleLifecycleError(
      `Batch module install (${installedNames.join(', ')}) returned an unsupported, refused or deferred action; completion is unverified`,
      'postcondition',
      after,
      true,
    );
  }
  return 'installed';
}

function checkpointFilestoreArchives(
  checkpoint: StagedCheckpoint | undefined,
): { tar: ReturnType<typeof createReadStream>; target: string }[] {
  const tarPath = checkpoint?.filestoreTarPath;
  return tarPath ? [{ tar: createReadStream(tarPath), target: FILESTORE_TAR_ROOT }] : [];
}

function assertCheckpointDatabase(artifact: CheckpointArtifact, database: string): void {
  if (artifact.database !== database) {
    throw new Error(
      `Checkpoint database ${artifact.database} does not match target database ${database}`,
    );
  }
}

/**
 * Keep the process that calls `start()` alive while other processes use its URL.
 * A pending Promise alone cannot keep Node running. On exit, Ryuk can remove
 * the containers without a guaranteed grace period. After the last consumer
 * finishes, release any keep-alive timer and await the result's `cleanup()`.
 */
export class OdooTestContainer {
  private options: Required<
    Omit<OdooTestContainerOptions, 'addonsPath' | 'env' | 'snapshot' | 'fromCheckpoint'>
  > & {
    addonsPath?: string | AddonsMount[];
    env: Record<string, string>;
    snapshot?: boolean | SnapshotCacheOptions;
    fromCheckpoint?: CheckpointArtifact | string;
  };
  private explicitDatabase: string | undefined;

  constructor(options: OdooTestContainerOptions = {}) {
    this.explicitDatabase = options.database;
    this.options = {
      modules: [],
      database: 'test_odoo',
      adminPassword: 'admin',
      startupTimeout: 300_000, // 5 min — DB init can take 3–4 min in CI
      env: {},
      ...options,
    };
  }

  /**
   * Start Odoo container with PostgreSQL and install requested modules.
   *
   * When snapshot caching is enabled, the first run for a given
   * Odoo/modules/addons/env hash writes a local pg_dump. Later starts restore
   * that baseline and skip Odoo --init plus module installation.
   */
  async start(): Promise<StartedOdooContainer> {
    const odooVer = normaliseOdooVersion(process.env.ODOO_VERSION);
    const pgImage = postgresImage();
    const baseline = await this.prepareBaseline(odooVer, pgImage);
    try {
      return await this.startContainers(odooVer, pgImage, baseline);
    } finally {
      // The staged checkpoint copy is private to this start; drop it once used.
      await baseline.checkpoint?.cleanup();
    }
  }

  private async startContainers(
    odooVer: string,
    pgImage: string,
    baseline: { checkpoint?: StagedCheckpoint; snapshot: SnapshotCache; snapshotHit: boolean },
  ): Promise<StartedOdooContainer> {
    const { checkpoint, snapshot, snapshotHit } = baseline;

    // Create a network for container communication
    const runId = randomUUID();
    const labels = { 'dev.godoo.test-run': runId };
    const network = await new Network().start();

    // Track started containers for cleanup on error
    const startedContainers: StartedTestContainer[] = [];

    try {
      // ── Postgres ──────────────────────────────────────────────────────
      const pgUser = 'odoo';
      const pgPassword = 'odoo';

      const postgresContainer: StartedPostgreSqlContainer | StartedTestContainer =
        await new LoopbackPostgresContainer(pgImage)
          .withLabels(labels)
          .withDatabase(this.options.database)
          .withUsername(pgUser)
          .withPassword(pgPassword)
          .withNetwork(network)
          .withNetworkAliases('db')
          .withCommand(POSTGRES_COMMAND)
          .withHealthCheck(postgresHealthCheck(pgUser, this.options.database))
          .withBindMounts(snapshotBindMount(snapshot))
          .start();

      startedContainers.push(postgresContainer);
      console.log(
        `✅ PostgreSQL ready at ` +
          `${postgresContainer.getHost()}:${postgresContainer.getMappedPort(5432)}`,
      );

      if (checkpoint) {
        await restoreDatabase(
          postgresContainer,
          this.options.database,
          pgUser,
          checkpoint.pgDumpPath,
        );
        console.log('✅ Restored checkpoint database');
      } else if (snapshotHit) {
        await restoreSnapshot(postgresContainer, snapshot, this.options.database, pgUser);
        console.log(`✅ Restored Odoo database snapshot ${snapshot.key}`);
      }

      // ── Odoo ──────────────────────────────────────────────────────────
      //
      // --max-cron-threads 0 disables the cron scheduler:
      //   • Eliminates ir_cron advisory-lock races during DB init
      //   • Saves ~60–90 s of startup time in CI
      //   • Safe for test environments (no scheduled jobs needed)
      //
      // Snapshot hit: no --init (database already exists + modules installed).
      // Snapshot miss: --init base creates the database structure.
      const odooCommand = odooStartCommand(
        this.options.database,
        snapshotHit || checkpoint !== undefined,
      );

      let odooContainer = new LoopbackOdooContainer(`odoo:${odooVer}`)
        .withLabels(labels)
        .withNetwork(network)
        .withEnvironment({
          HOST: 'db',
          PORT: '5432',
          USER: pgUser,
          PASSWORD: pgPassword,
          ...this.options.env,
        })
        .withCommand(odooCommand)
        .withStartupTimeout(this.options.startupTimeout)
        .withExposedPorts(8069)
        .withWaitStrategy(
          // /web/health fires as soon as the HTTP listener binds (before
          // the ORM is ready). waitForOdooReady() then probes
          // /web/session/authenticate until auth succeeds.
          // atlas: base/session-authenticate-replies
          Wait.forHttp('/web/health', 8069)
            .forStatusCode(200)
            .withStartupTimeout(this.options.startupTimeout),
        )
        // The checkpoint filestore lands before the Odoo process first starts.
        .withCopyArchivesToContainer(checkpointFilestoreArchives(checkpoint));

      // Mount custom addons if specified
      if (this.options.addonsPath) {
        const { bindMounts, addonsPaths } = this.prepareAddonMounts(this.options.addonsPath);

        odooContainer = odooContainer.withBindMounts(bindMounts);

        // Tell Odoo where to find all the addons
        const allAddonsPaths = [
          '/usr/lib/python3/dist-packages/odoo/addons', // Core Odoo addons
          ...addonsPaths, // Custom addon paths
        ].join(',');

        odooContainer = odooContainer.withCommand([
          ...odooCommand,
          '--addons-path',
          allAddonsPaths,
        ]);
      }

      const startedOdooContainer = await odooContainer.start();
      startedContainers.push(startedOdooContainer);
      const url = `http://${startedOdooContainer.getHost()}:${startedOdooContainer.getMappedPort(8069)}`;

      console.log(`✅ Odoo ready at ${url}`);

      // Wait for ORM/session to be ready (not just HTTP listener)
      await waitForOdooReady(url, this.options.database, this.options.adminPassword);

      // Create authenticated client
      const client = new OdooClient({
        url,
        database: this.options.database,
        username: 'admin',
        password: this.options.adminPassword,
      });

      await client.authenticate();
      const server = await client.getServerInfo();
      if (server.major !== Number.parseInt(odooVer, 10)) {
        throw new Error(`Requested Odoo ${odooVer}, observed ${server.version}`);
      }
      const docker = new Dockerode();
      const owned = await Promise.all(
        [startedOdooContainer, postgresContainer].map(async (container) => {
          const info = await docker.getContainer(container.getId()).inspect();
          const image = await docker.getImage(info.Image).inspect();
          return {
            id: container.getId(),
            imageId: info.Image,
            imageDigests: image.RepoDigests,
            ports: info.NetworkSettings.Ports,
          };
        }),
      );
      console.log(
        'GODOO_ODOO_PROOF ' +
          JSON.stringify({
            runId,
            requested: odooVer,
            observed: server,
            modules: this.options.modules,
            networkId: network.getId(),
            containers: owned,
          }),
      );

      const moduleManager = new ModuleManager(client);

      // ── Module installation ───────────────────────────────────────────
      if (!snapshotHit && this.options.modules.length > 0) {
        await this.installModules(client, moduleManager, this.options.modules, url);
      } else if (snapshotHit) {
        console.log('✅ All requested modules already present in snapshot');
      }

      if (!snapshotHit && snapshot.enabled) {
        await saveSnapshot(postgresContainer, snapshot, this.options.database, pgUser);
        console.log(`✅ Saved Odoo database snapshot ${snapshot.key}`);
      }

      const database = this.options.database;
      const { adminPassword, startupTimeout } = this.options;
      return {
        odooContainer: startedOdooContainer,
        postgresContainer,
        client,
        moduleManager,
        url,
        database,
        odooVersion: odooVer,
        captureCheckpoint: (dir, options = {}) =>
          writeCheckpoint(
            dir,
            { odooVersion: odooVer, database },
            {
              pgDump: (file) => dumpDatabase(postgresContainer, database, pgUser, file),
              filestoreTar:
                options.includeFilestore === false
                  ? undefined
                  : (file) => archiveFilestore(startedOdooContainer, database, file),
            },
          ),
        restoreCheckpoint: async (source) => {
          // Verify private staged copies before the first destructive step,
          // then restore from those exact files.
          const staged = await stageVerifiedCheckpoint(source, { odooVersion: odooVer });
          try {
            assertCheckpointDatabase(staged.artifact, database);
            client.logout();
            await restoreDatabase(postgresContainer, database, pgUser, staged.pgDumpPath);
            await replaceFilestore(startedOdooContainer, database, staged.filestoreTarPath);
            await reloadOdoo(startedOdooContainer, startupTimeout);
            await waitForOdooReady(url, database, adminPassword);
            await client.authenticate();
          } finally {
            await staged.cleanup();
          }
        },
        cleanup: async () => {
          console.log('🧹 Cleaning up Odoo testcontainer...');
          client.logout();
          await cleanupOwnedRun(startedContainers, network, runId);
          console.log('✅ Cleanup complete');
        },
      };
    } catch (error) {
      try {
        await cleanupOwnedRun(startedContainers, network, runId);
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'Startup failed and owned cleanup failed');
      }
      throw error;
    }
  }

  // ── Addon helpers ─────────────────────────────────────────────────────

  /**
   * Prepare addon mounts from various input formats.
   */
  private prepareAddonMounts(addonsPath: string | AddonsMount[]): {
    bindMounts: Array<{ source: string; target: string; mode?: 'ro' | 'rw' }>;
    addonsPaths: string[];
  } {
    const bindMounts: Array<{ source: string; target: string; mode?: 'ro' | 'rw' }> = [];
    const addonsPaths: string[] = [];

    if (typeof addonsPath === 'string') {
      // Simple string path
      const target = '/mnt/extra-addons';
      bindMounts.push({
        source: addonsPath,
        target,
        mode: 'ro',
      });
      addonsPaths.push(target);
    } else {
      // Array of AddonsMount objects
      addonsPath.forEach((mount, index) => {
        const target = mount.target || `/mnt/addons-${index}`;
        bindMounts.push({
          source: mount.source,
          target,
          mode: mount.mode ?? 'ro',
        });
        addonsPaths.push(target);
      });
    }

    return { bindMounts, addonsPaths };
  }

  /**
   * Choose the database baseline: a verified checkpoint (snapshot caching off),
   * a snapshot cache hit, or a cold init.
   */
  private async prepareBaseline(
    odooVersion: string,
    pgImage: string,
  ): Promise<{ checkpoint?: StagedCheckpoint; snapshot: SnapshotCache; snapshotHit: boolean }> {
    const checkpoint = await this.verifyStartCheckpoint(odooVersion);
    try {
      if (checkpoint) this.options.database = checkpoint.artifact.database;
      const snapshot = createSnapshotCache(checkpoint ? false : this.options.snapshot, {
        odooVersion,
        postgresImage: pgImage,
        modules: this.options.modules,
        addonsPath: this.options.addonsPath,
        database: this.options.database,
        adminPassword: this.options.adminPassword,
        env: this.options.env,
      });
      const snapshotHit = hasSnapshot(snapshot);
      if (checkpoint) console.log('⚡ Starting Odoo testcontainer from checkpoint');
      else announceStart(snapshot, snapshotHit, this.options.modules);
      return { checkpoint, snapshot, snapshotHit };
    } catch (error) {
      await checkpoint?.cleanup();
      throw error;
    }
  }

  /** Verify fromCheckpoint before any container starts. */
  private async verifyStartCheckpoint(odooVersion: string): Promise<StagedCheckpoint | undefined> {
    if (this.options.fromCheckpoint === undefined) return undefined;
    const staged = await stageVerifiedCheckpoint(this.options.fromCheckpoint, { odooVersion });
    try {
      if (this.explicitDatabase !== undefined) {
        assertCheckpointDatabase(staged.artifact, this.explicitDatabase);
      }
    } catch (error) {
      await staged.cleanup();
      throw error;
    }
    return staged;
  }

  // ── Module installation ───────────────────────────────────────────────

  /**
   * Install modules with dependency resolution.
   */
  private async installModules(
    client: OdooClient,
    moduleManager: ModuleManager,
    modules: string[],
    url: string,
  ): Promise<void> {
    console.log(`📦 Installing Odoo modules: ${modules.join(', ')}`);
    const batch = await installTogether(client, moduleManager, modules, async () => {
      await waitForOdooReady(url, this.options.database, this.options.adminPassword);
      await client.authenticate();
    });

    for (const module of modules) {
      if (batch === 'fallback' || !(await moduleManager.isModuleInstalled(module))) {
        console.log(`📦 Installing ${module}...`);
        await moduleManager.installModule(module);
        console.log(`✅ ${module} installed`);
      } else {
        console.log(`✅ ${module} already installed`);
      }
    }
  }
}
