/**
 * @godoo-dev/testcontainers
 *
 * Testcontainers module for Odoo development in Node.js.
 *
 * Features:
 * - Fresh containers for each test run (no shared state)
 * - Module auto-installation with dependency resolution
 * - High-level presets for common Odoo setups
 * - Custom addons support (mount local directories)
 * - Automatic cleanup after tests
 * - Post-seed checkpoints (database + filestore) for fast replay
 *
 * @example
 * ```typescript
 * import { startOdoo, OdooPresets } from '@godoo-dev/testcontainers';
 *
 * // Simple usage with presets
 * const odoo = await OdooPresets.hr(); // HR + Attendance pre-installed
 * const client = odoo.client; // Ready-to-use authenticated client
 *
 * // Advanced usage
 * const odoo = await startOdoo({
 *   modules: ['hr_attendance', 'project', 'sale'],
 *   addonsPath: './my-custom-addons',
 *   database: 'test_db',
 * });
 *
 * // Always cleanup
 * afterAll(() => odoo.cleanup());
 * ```
 */

export {
  type CaptureCheckpointOptions,
  CHECKPOINT_MANIFEST_FILE,
  type CheckpointArtifact,
  loadCheckpoint,
  type VerifiedCheckpoint,
  type VerifyCheckpointOptions,
  verifyCheckpoint,
} from './checkpoint.js';
export {
  type AddonsMount,
  OdooTestContainer,
  type OdooTestContainerOptions,
  type StartedOdooContainer,
} from './odoo-container.js';

export { OdooPresets, startOdoo } from './presets.js';
// Provisioners — opt-in imports for test data setup
export * from './provisioners/index.js';

export type { SnapshotCacheOptions } from './snapshot-cache.js';
export { normaliseOdooVersion } from './version.js';
