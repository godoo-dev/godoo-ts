import { readFileSync } from 'node:fs';

const DOCKERFILE = new URL('../postgres.Dockerfile', import.meta.url);

/** Return the image of the first `FROM` line, ignoring `--platform=` and `AS name`. */
export function parseFromImage(dockerfile: string): string {
  for (const line of dockerfile.split('\n')) {
    const words = line.trim().split(/\s+/);
    if (words[0]?.toUpperCase() !== 'FROM') continue;
    const image = words.slice(1).find((word) => !word.startsWith('--'));
    if (image) return image;
  }
  throw new Error('postgres.Dockerfile has no FROM image');
}

/** The Postgres image pinned in the package's `postgres.Dockerfile`. */
export function postgresImage(): string {
  return parseFromImage(readFileSync(DOCKERFILE, 'utf8'));
}

/** The test database is disposable, so the server skips the disk flushes that make it durable. */
export const POSTGRES_COMMAND = [
  'postgres',
  '-c',
  'fsync=off',
  '-c',
  'synchronous_commit=off',
  '-c',
  'full_page_writes=off',
];

/**
 * Ready means accepting TCP connections: the server the image runs while it initialises the data
 * directory listens only on the Unix socket. Failed checks during that time count as retries, so
 * they cover the whole 120 s startup timeout.
 */
export function postgresHealthCheck(username: string, database: string) {
  const test: ['CMD', ...string[]] = [
    'CMD',
    'pg_isready',
    '-h',
    '127.0.0.1',
    '-U',
    username,
    '-d',
    database,
  ];
  return {
    test,
    interval: 1000,
    timeout: 3000,
    retries: 120,
  };
}
