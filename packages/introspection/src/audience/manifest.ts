export interface AudienceEvidence {
  audience: 'token-link';
  kind: 'rendered';
  via: string;
  /** Applies to a valid task token. A group check may also apply in the template. */
  templateGroups: boolean;
  /** The field has an ORM group restriction. The page reads a sudoed task. */
  fieldGroups: boolean;
}

export interface AudienceCoverage {
  surface: 'task-token-page';
  views: string[];
}

export interface AudienceManifest {
  schemaVersion: 1;
  target: { url: string; database: string; uuid: string; version: string };
  generatedAt: string;
  fingerprint: string;
  models: Record<
    string,
    {
      coverage: AudienceCoverage;
      fields: Record<string, AudienceEvidence[]>;
    }
  >;
}

export interface FieldAudience {
  status: 'potential-exposure' | 'no-known-exposure' | 'not-covered';
  coverage?: AudienceCoverage;
  evidence: AudienceEvidence[];
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function evidence(value: unknown): boolean {
  return (
    record(value) &&
    value.audience === 'token-link' &&
    value.kind === 'rendered' &&
    nonempty(value.via) &&
    typeof value.templateGroups === 'boolean' &&
    typeof value.fieldGroups === 'boolean'
  );
}

function model(value: unknown): boolean {
  return (
    record(value) &&
    record(value.coverage) &&
    value.coverage.surface === 'task-token-page' &&
    Array.isArray(value.coverage.views) &&
    value.coverage.views.every(nonempty) &&
    record(value.fields) &&
    Object.values(value.fields).every(
      (entries) => Array.isArray(entries) && entries.length > 0 && entries.every(evidence),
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

/** Inspect an untrusted or persisted v1 manifest without doing any Odoo RPC. */
export function parseAudienceManifest(value: unknown): AudienceManifest {
  if (
    !record(value) ||
    value.schemaVersion !== 1 ||
    !target(value.target) ||
    typeof value.generatedAt !== 'string' ||
    !Number.isFinite(Date.parse(value.generatedAt)) ||
    typeof value.fingerprint !== 'string' ||
    !/^[0-9a-f]{64}$/.test(value.fingerprint) ||
    !record(value.models) ||
    !Object.values(value.models).every(model)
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
