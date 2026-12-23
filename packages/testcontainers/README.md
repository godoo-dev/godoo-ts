# @godoo-dev/testcontainers

A custom Testcontainers module for Odoo development in Node.js.

## Features

- 🐳 **Fresh containers** for each test run (no shared state!)
- 📦 **Module auto-installation** with dependency resolution
- ⚡ **Local DB snapshots** so repeated `startOdoo()` calls skip Odoo init/module install
- 💾 **Post-seed checkpoints** of the database and filestore for fast replay across files and CI jobs
- 🎯 **High-level presets** for common Odoo setups
- 🔧 **Custom addons support** (mount your own modules)
- ⚡ **Parallel test execution** (each test gets its own Odoo)
- 🧹 **Automatic cleanup** after tests

Odoo18 is the default provisioned version and the required verification baseline.
The verifier rejects17 before provisioning;19 qualification is manual after18 on
the same candidate. Published Odoo/Postgres ports bind only127.0.0.1.

The Odoo image is `odoo:<version>`, chosen by `ODOO_VERSION` (default `18.0`); it
is a caller choice, not a pinned dependency. The Postgres image comes from the
package's `postgres.Dockerfile`, where Dockerfile-aware update tools can find it. A Postgres major
bump changes snapshot keys, so it is reviewed like any other dependency update.

Postgres runs with `fsync`, `synchronous_commit` and `full_page_writes` off: the database is
disposable, and skipping the flushes keeps cold starts fast on slow disks. It counts as ready once it
accepts TCP connections, after the image has finished initialising it.

## Installation

```bash
pnpm add -D @godoo-dev/testcontainers
```

## Quick Start

```typescript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { OdooPresets } from '@godoo-dev/testcontainers';

describe('My Odoo Integration', () => {
  let odoo;

  beforeAll(async () => {
    // Start Odoo with HR modules pre-installed!
    odoo = await OdooPresets.hr();
  }, 300_000); // 5 minute timeout for container startup

  afterAll(async () => {
    await odoo.cleanup();
  });

  it('should create an employee', async () => {
    const employeeId = await odoo.client.create('hr.employee', {
      name: 'Test Employee',
    });
    expect(employeeId).toBeGreaterThan(0);
  });
});
```

## Usage

### Basic Usage

```typescript
import { startOdoo } from '@godoo-dev/testcontainers';

const odoo = await startOdoo({
  modules: ['hr_attendance', 'project', 'sale'],
  database: 'test_db',
  adminPassword: 'admin',
  snapshot: { key: 'my-suite-v1' },
});

// Use the authenticated client
const client = odoo.client;
const records = await client.searchRead('res.partner', []);

// Always cleanup
await odoo.cleanup();
```

### Share Odoo with other processes

Keep the Node.js process that called `start()` running until the last consumer
finishes. Passing the URL to another process leaves ownership with the starter.
Once it exits, Testcontainers' resource reaper (Ryuk) can remove the containers.
There is no guaranteed grace period.

An unresolved Promise alone lets Node exit when the event loop drains. This
standalone script keeps a timer active and waits for a shutdown signal. Run it
as an ES module on a Unix host, then use the URL from the `READY` line in other
processes on the same host. After the last consumer finishes, send `SIGTERM`
to the printed PID with `kill -TERM <pid>`.

```typescript
import { once } from 'node:events';
import { OdooTestContainer } from '@godoo-dev/testcontainers';

const odoo = await new OdooTestContainer({ modules: ['base'], snapshot: false }).start();
const keepAlive = setInterval(() => {}, 60_000);
try {
  const shutdown = once(process, 'SIGTERM');
  console.log('READY', process.pid, odoo.url);
  await shutdown;
} finally {
  clearInterval(keepAlive);
  await odoo.cleanup();
}
```

Wait for the script to exit so cleanup can remove Odoo, Postgres and their
network. In CI, run the script and consumers in a job that keeps the owner
process alive and can signal it even if a consumer fails.

### Custom Addons

```typescript
// Single addon directory
const odoo = await startOdoo({
  modules: ['base'],
  addonsPath: './my-custom-addons',
});

// Multiple addon directories
const odoo = await startOdoo({
  modules: ['base'],
  addonsPath: [
    {
      source: './oca-addons',
      target: '/mnt/oca-addons',
      mode: 'ro',
    },
    {
      source: './custom-addons',
      target: '/mnt/custom-addons',
      mode: 'ro',
    },
  ],
});
```

### Snapshot Cache

`startOdoo()` caches the database baseline after Odoo init and requested module installation.
The cache is a local `pg_dump -Fc` file under `.odoo-testcontainers/snapshots` by default.
Later calls with the same Odoo version, modules, addons, database, admin password, and env restore
that snapshot and skip module installation.

```typescript
const odoo = await startOdoo({
  modules: ['base', 'account'],
  snapshot: {
    key: 'accounting-suite-v1', // bump when your expected baseline changes
    cacheDir: '.cache/odoo-snapshots',
  },
});
```

Disable snapshots when you need to measure cold-start behavior:

```typescript
const odoo = await startOdoo({
  modules: ['base', 'account'],
  snapshot: false,
});
```

You can also set `ODOO_TESTCONTAINERS_SNAPSHOT=disabled` or
`ODOO_TESTCONTAINERS_SNAPSHOT_DIR=/path/to/cache`.

### Checkpoints

A checkpoint captures the state of a running container after your own seeding: a
`pg_dump -Fc` of the database plus a tar of `/var/lib/odoo/filestore/<database>`, described by a
`checkpoint.json` manifest with SHA-256 digests of both files.

```typescript
const odoo = await startOdoo({ modules: ['sale'] });
await seedMyFixtures(odoo.client);

// Capture once (written atomically: a failed capture never leaves a partial checkpoint)
await odoo.captureCheckpoint('.cache/checkpoints/sales-seed');

// Roll the same container back between tests
await odoo.restoreCheckpoint('.cache/checkpoints/sales-seed');

// Or start a new container directly from the checkpoint (another test file, a CI job, ...)
const replay = await startOdoo({ fromCheckpoint: '.cache/checkpoints/sales-seed' });
```

- `captureCheckpoint(dir, { includeFilestore })` writes a uniquely named `database-<id>.dump`,
  `filestore-<id>.tar` (unless `includeFilestore: false`) and `checkpoint.json` into `dir`. The new
  manifest atomically replaces the old one, and only then are the previous checkpoint's files
  deleted, so a failed capture leaves the previous checkpoint usable. `dir` must be new, empty or
  already hold a checkpoint; other non-empty directories are refused. Let writers finish before
  capturing so the database and filestore reflect the same state.
- `restoreCheckpoint(checkpoint)` accepts the checkpoint directory, its `checkpoint.json` path or
  the artifact returned by `captureCheckpoint()`/`loadCheckpoint()`. It drops and restores the
  database (terminating open sessions), replaces the filestore (clearing it when the checkpoint has
  none), then restarts the Odoo server process in place (`SIGHUP`) so the Registry and caches are
  rebuilt from the restored data. The container, its mapped ports and `url` are unchanged, and
  `client` is re-authenticated in place.
- `startOdoo({ fromCheckpoint })` restores the database and filestore before Odoo first starts and
  skips Odoo init and the snapshot cache. `database` defaults to the checkpoint's database and must
  match it when given; requested `modules` are still installed if missing.

Before anything is dropped or started, the checkpoint is verified: manifest `format` and `version`,
the Odoo version (it must match the container's), a safe database name, file paths that stay inside
the checkpoint directory, both SHA-256 digests, and every filestore tar entry. Restore and
`fromCheckpoint` copy the files into a private temporary directory, verify those copies and restore
from them, so the verified bytes are the restored bytes. Tars are limited to what capture emits:
regular files and directories under `filestore/<database>` plus per-entry PAX headers with safe
metadata; absolute paths, `..`, links, sparse files, global/GNU extension headers, size or
`linkpath` overrides and special files are rejected.

`loadCheckpoint(path)` only parses and validates the manifest and binds it to its directory;
`verifyCheckpoint(checkpoint, { odooVersion })` additionally checks file containment, SHA-256
digests and tar entries, without a container. The digests live in the manifest itself, so they prove
integrity only if the manifest comes from a trusted source; they do not authenticate it.

Checkpoints hold your test data, including password hashes and attachment contents; keep them
out of version control unless the seed data is meant to be shared.

### With OCA Modules

```typescript
// Mount OCA server-tools
const odoo = await startOdoo({
  modules: ['base', 'account'],
  addonsPath: './oca-server-tools', // git clone of OCA/server-tools
});

// Now you can install OCA modules
await odoo.moduleManager.installModule('base_technical_user');
```

## Presets

Pre-configured setups for common development scenarios:

```typescript
import { OdooPresets } from '@godoo-dev/testcontainers';

// HR & Attendance
const odoo = await OdooPresets.hr();

// Project Management
const odoo = await OdooPresets.project();

// Sales & CRM
const odoo = await OdooPresets.sales();

// Manufacturing
const odoo = await OdooPresets.manufacturing();

// Full development environment
const odoo = await OdooPresets.full();

// OCA development
const odoo = await OdooPresets.oca('./oca-server-tools');
```

## API Reference

### startOdoo(options?)

Creates and starts an Odoo testcontainer.

**Options:**

- `modules?: string[]` - Odoo modules to install
- `addonsPath?: string | AddonsMount[]` - Custom addons to mount
- `database?: string` - Database name (default: 'test_odoo')
- `adminPassword?: string` - Admin password (default: 'admin')
- `env?: Record<string, string>` - Additional environment variables
- `startupTimeout?: number` - Startup timeout in ms (default: 180000)
- `snapshot?: boolean | SnapshotCacheOptions` - Local DB snapshot caching (default: enabled)
- `fromCheckpoint?: CheckpointArtifact | string` - Start from a verified checkpoint

**Returns:** `StartedOdooContainer`

- `client: OdooClient` - Authenticated Odoo client
- `moduleManager: ModuleManager` - Module management operations
- `url: string` - Odoo URL
- `database: string` - Database name
- `odooVersion: string` - Normalised Odoo version (e.g. `'18.0'`)
- `captureCheckpoint(dir, options?): Promise<CheckpointArtifact>` - Write a checkpoint
- `restoreCheckpoint(checkpoint): Promise<void>` - Restore a checkpoint in place
- `cleanup(): Promise<void>` - Cleanup function

### CheckpointArtifact

The parsed `checkpoint.json` (`CHECKPOINT_MANIFEST_FILE`); file paths are relative to the
checkpoint directory.

```typescript
interface CheckpointArtifact {
  readonly format: 'godoo-odoo-checkpoint';
  readonly version: 1;
  readonly odooVersion: string;
  readonly database: string;
  readonly pgDumpFile: string;
  readonly pgDumpSha256: string;
  readonly filestoreTarFile?: string;
  readonly filestoreTarSha256?: string;
}
```

### AddonsMount

Interface for mounting custom addons:

```typescript
interface AddonsMount {
  source: string; // Local directory path
  target?: string; // Mount point in container
  mode?: 'ro' | 'rw'; // Mount mode (default: 'ro')
}
```

### SnapshotCacheOptions

```typescript
interface SnapshotCacheOptions {
  enabled?: boolean;
  key?: string;
  cacheDir?: string;
}
```

## Real-World Example

```typescript
describe('OCA Timesheet Extensions', () => {
  let odoo;

  beforeAll(async () => {
    // Start with project modules + OCA addons
    odoo = await startOdoo({
      modules: ['project', 'hr_timesheet'],
      addonsPath: [
        { source: './oca-project', target: '/mnt/oca-project' },
        { source: './oca-server-tools', target: '/mnt/oca-tools' },
      ],
    });

    // Install OCA modules
    await odoo.moduleManager.installModule('project_task_default_stage');
  }, 300_000);

  afterAll(() => odoo.cleanup());

  it('should create projects with default stages', async () => {
    const projectId = await odoo.client.create('project.project', {
      name: 'Test Project with OCA Extensions',
    });

    const stages = await odoo.client.searchRead('project.task.type', [
      ['project_ids', 'in', [projectId]],
    ]);

    expect(stages.length).toBeGreaterThan(0);
  });
});
```

## Benefits Over Manual Docker

- **Zero configuration** - just specify modules you need
- **Perfect isolation** - no test interference between runs
- **Parallel execution** - each test gets fresh containers
- **Module presets** - common setups ready to go
- **Health checks** - waits for Odoo to be truly ready
- **Network isolation** - containers can't interfere with each other
- **Automatic cleanup** - no leftover containers or volumes

## Why Use This?

**Current problems with manual Docker:**

- Complex setup and configuration
- Shared database state causes flaky tests
- Hard to test against specific module combinations
- CI/CD setup is complicated
- No easy way to mount custom addons

**This solves:**

- ✅ **One-line Odoo setup** with any module combination
- ✅ **Perfect test isolation** (fresh containers every time)
- ✅ **Parallel test execution** (no shared state conflicts)
- ✅ **Reproducible environments** (same containers everywhere)
- ✅ **Easy custom addon mounting** (OCA modules, your own addons)

## Requirements

- Docker Desktop or Docker Engine
- Node.js >=22.18.0
- Testcontainers-compatible environment

## License

LGPL-3.0 - Same as Odoo
