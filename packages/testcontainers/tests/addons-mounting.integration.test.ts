/**
 * Integration tests for custom addons mounting in Odoo testcontainer.
 *
 * Tests various ways to mount custom addons from local directories.
 */

import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type StartedOdooContainer, startOdoo } from '../src/index.js';

describe('Custom Addons Mounting', () => {
  let fixtureRoot: string;
  beforeAll(async () => {
    fixtureRoot = await mkdtemp(path.join(tmpdir(), 'godoo-addons-'));
    for (const name of ['oca-addons', 'custom-addons', 'oca-server-tools']) {
      const directory = path.join(fixtureRoot, name);
      await mkdir(directory);
      // Odoo runs as a different user, and the caller's umask can strip mkdir permissions.
      await chmod(directory, 0o755);
    }
  });
  afterAll(async () => {
    await rm(fixtureRoot, { recursive: true, force: true });
  });
  describe('Multiple addon directories', () => {
    let odoo: StartedOdooContainer;

    beforeAll(async () => {
      odoo = await startOdoo({
        snapshot: false,
        modules: ['base'],
        addonsPath: [
          {
            source: path.resolve(fixtureRoot, 'oca-addons'), // absolute path required for Docker on CI
            target: '/mnt/oca-addons',
            mode: 'ro',
          },
          {
            source: path.resolve(fixtureRoot, 'custom-addons'), // absolute path required for Docker on CI
            target: '/mnt/custom-addons',
            mode: 'ro',
          },
        ],
        startupTimeout: 300_000,
      });
    }, 600_000);

    afterAll(async () => {
      await odoo?.cleanup();
    });

    it('should mount multiple addon directories', () => {
      expect(odoo.url).toMatch(/^http:\/\/.*:\d+$/);
    });
  });

  describe('Single addon directory with core modules', () => {
    let odoo: StartedOdooContainer;

    beforeAll(async () => {
      odoo = await startOdoo({
        snapshot: false,
        modules: ['base', 'account'], // Core modules
        addonsPath: path.resolve(fixtureRoot, 'oca-server-tools'), // absolute path required for Docker on CI
        startupTimeout: 300_000,
      });
    }, 600_000);

    afterAll(async () => {
      await odoo?.cleanup();
    });

    it('should mount one addon directory and install core modules', () => {
      expect(odoo.url).toMatch(/^http:\/\/.*:\d+$/);
    });
  });
});
