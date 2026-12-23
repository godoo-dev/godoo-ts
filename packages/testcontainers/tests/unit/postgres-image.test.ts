import { describe, expect, it } from 'vitest';
import {
  POSTGRES_COMMAND,
  parseFromImage,
  postgresHealthCheck,
  postgresImage,
} from '../../src/postgres-image.js';

describe('postgres image', () => {
  it('reads the shipped Dockerfile', () => {
    expect(postgresImage()).toMatch(/^postgres:\d+/);
  });

  it('accepts platform flags, digests and stage names', () => {
    expect(
      parseFromImage('# pinned\nFROM --platform=linux/amd64 postgres:16-alpine@sha256:ab AS db\n'),
    ).toBe('postgres:16-alpine@sha256:ab');
  });

  it('rejects a file without FROM', () => {
    expect(() => parseFromImage('# empty\n')).toThrow('no FROM image');
  });
});

describe('disposable postgres server', () => {
  it('turns durability flushes off', () => {
    expect(POSTGRES_COMMAND.join(' ')).toBe(
      'postgres -c fsync=off -c synchronous_commit=off -c full_page_writes=off',
    );
  });

  it('checks readiness over TCP for the whole startup timeout', () => {
    const check = postgresHealthCheck('odoo', 'db');
    expect(check.test.join(' ')).toBe('CMD pg_isready -h 127.0.0.1 -U odoo -d db');
    expect(check.interval * check.retries).toBeGreaterThanOrEqual(120_000);
  });
});
