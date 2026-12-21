export interface AudienceEvidence {
  audience: 'token-link' | 'email' | 'report' | 'followers' | 'public';
  kind: 'rendered' | 'tracked' | 'download';
  when?: { public: true };
  via: string;
  /** A template group check may apply. */
  templateGroups: boolean;
  /** The field has an ORM group restriction. */
  fieldGroups: boolean;
}

export interface AudienceCoverage {
  surface: 'task-token-page' | 'mail-template' | 'qweb-report' | 'tracking' | 'public-attachment';
  views: string[];
}

export interface AudienceManifest {
  schemaVersion: 1 | 2;
  target: { url: string; database: string; uuid: string; version: string };
  generatedAt: string;
  fingerprint: string;
  models: Record<
    string,
    {
      coverage: AudienceCoverage | AudienceCoverage[];
      fields: Record<string, AudienceEvidence[]>;
    }
  >;
}

export interface FieldAudience {
  status: 'potential-exposure' | 'no-known-exposure' | 'not-covered';
  coverage?: AudienceCoverage | AudienceCoverage[];
  evidence: AudienceEvidence[];
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function exposure(value: Record<string, unknown>, version: number): boolean {
  if (value.audience !== 'public' && value.when !== undefined) return false;
  if (value.audience === 'token-link') return value.kind === 'rendered';
  if (version === 1) return false;
  switch (value.audience) {
    case 'email':
    case 'report':
      return value.kind === 'rendered';
    case 'followers':
      return value.kind === 'tracked';
    case 'public':
      return (
        value.kind === 'download' &&
        record(value.when) &&
        Object.keys(value.when).length === 1 &&
        value.when.public === true
      );
    default:
      return false;
  }
}

function evidence(value: unknown, version: number): boolean {
  return (
    record(value) &&
    exposure(value, version) &&
    nonempty(value.via) &&
    typeof value.templateGroups === 'boolean' &&
    typeof value.fieldGroups === 'boolean'
  );
}

function coverage(value: unknown): boolean {
  return (
    record(value) &&
    nonempty(value.surface) &&
    ['task-token-page', 'mail-template', 'qweb-report', 'tracking', 'public-attachment'].includes(
      value.surface,
    ) &&
    Array.isArray(value.views) &&
    value.views.every(nonempty)
  );
}

function model(value: unknown, version: number): boolean {
  if (!record(value) || !record(value.fields)) return false;
  const checked = value.coverage;
  const valid =
    version === 1
      ? record(checked) && checked.surface === 'task-token-page' && coverage(checked)
      : Array.isArray(checked) && checked.length > 0 && checked.every(coverage);
  return (
    valid &&
    Object.values(value.fields).every(
      (entries) =>
        Array.isArray(entries) &&
        entries.length > 0 &&
        entries.every((item) => evidence(item, version)),
    )
  );
}

function target(value: unknown): boolean {
  return (
    record(value) &&
    nonempty(value.url) &&
    nonempty(value.database) &&
    nonempty(value.uuid) &&
    nonempty(value.version)
  );
}

/** Inspect an untrusted or persisted v1 or v2 manifest without doing any Odoo RPC. */
export function parseAudienceManifest(value: unknown): AudienceManifest {
  if (
    !record(value) ||
    (value.schemaVersion !== 1 && value.schemaVersion !== 2) ||
    !target(value.target) ||
    typeof value.generatedAt !== 'string' ||
    !Number.isFinite(Date.parse(value.generatedAt)) ||
    typeof value.fingerprint !== 'string' ||
    !/^[0-9a-f]{64}$/.test(value.fingerprint) ||
    !record(value.models) ||
    !Object.values(value.models).every((entry) => model(entry, Number(value.schemaVersion)))
  ) {
    throw new TypeError('Invalid field audience manifest');
  }
  return value as unknown as AudienceManifest;
}

/** Look up scan results separately from native fields_get metadata. */
export function getFieldAudience(
  manifest: AudienceManifest,
  modelName: string,
  field: string,
): FieldAudience {
  const entry = Object.hasOwn(manifest.models, modelName) ? manifest.models[modelName] : undefined;
  if (!entry) return { status: 'not-covered', evidence: [] };
  const { coverage, fields } = entry;
  const evidence = (Object.hasOwn(fields, field) && fields[field]) || [];
  return {
    status: evidence.length > 0 ? 'potential-exposure' : 'no-known-exposure',
    coverage,
    evidence,
  };
}

/** Compare two scans, including target identity and the effective scan input. */
export function isAudienceManifestStale(
  saved: AudienceManifest,
  current: AudienceManifest,
): boolean {
  return saved.fingerprint !== current.fingerprint;
}
