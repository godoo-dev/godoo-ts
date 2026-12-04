import { createHash } from 'node:crypto';
import type { IntrospectionClient } from '../introspection/introspect.js';
import type { AudienceEvidence, AudienceManifest } from './manifest.js';
import { templateNodes } from './qweb.js';

const task = 'project.task';
const root = 'project.portal_my_task';
const previewLayout = 'project.task_link_preview_front_end';
const taskCalls = new Set([
  'project.portal_my_task_allocated_hours_template',
  'project.task_link_preview_portal_layout',
  previewLayout,
]);
const directives = ['t-field', 't-out', 't-esc'];
const context = { lang: 'en_US' };

// https://github.com/odoo/odoo/blob/18.0/addons/project/controllers/portal.py
// https://github.com/odoo/odoo/blob/18.0/addons/project/views/project_portal_project_task_templates.xml
// https://github.com/odoo/odoo/blob/18.0/addons/portal/views/portal_templates.xml
// atlas: project/task-token-page-description
type FieldDefinitions = Record<string, { type?: string; groups?: string | false }>;
type ViewRow = { id: number; active: boolean };
type ModuleRow = { name: string; latest_version: string | false };
type ScanClient = IntrospectionClient & {
  getServerInfo(): Promise<{ version: string | null; major: number | null }>;
};

/** Use the same base URL and database binding as the consumer. */
function canonicalUrl(value: string): string {
  const url = new URL(value);
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new TypeError('Invalid metadata target URL');
  return url.href.replace(/\/+$/, '');
}

async function combinedArch(client: IntrospectionClient, key: string): Promise<string> {
  const views = await client.searchRead<ViewRow>(
    'ir.ui.view',
    [
      ['key', '=', key],
      ['type', '=', 'qweb'],
    ],
    {
      fields: ['active'],
      context: { ...context, active_test: false },
    },
  );
  const [view] = views;
  if (views.length !== 1 || !view?.active)
    throw new Error('Expected one active QWeb view for the task page');
  const arch = await client.call<string>('ir.ui.view', 'get_combined_arch', [[view.id]], {
    context,
  });
  if (typeof arch !== 'string' || !arch.trim())
    throw new Error('Missing combined QWeb architecture');
  return arch;
}

const taskReference = /^task\.([a-z_][a-z_0-9]*)(?:\.[a-z_][a-z_0-9]*)*$/;
export const unsupportedAudienceVersion = 'Field audience scanning requires Odoo 18';

/** The task route binds preview_object to the task for this layout. */
function previewField(attributes: Record<string, string>): string | undefined {
  const expression = attributes['t-att-content']?.trim().replace(/\s+/g, ' ');
  if (expression === 'preview_object.name') return 'name';
  if (expression === "preview_object.description.striptags() if preview_object.description else ''")
    return 'description';
}

function* renderedFields(key: string, attributes: Record<string, string>): Generator<string> {
  for (const directive of directives) {
    const field = taskReference.exec(attributes[directive]?.trim() ?? '')?.[1];
    if (field) yield field;
  }
  if (key === previewLayout) {
    const field = previewField(attributes);
    if (field) yield field;
  }
}

async function scanTask(client: IntrospectionClient, fields: FieldDefinitions) {
  const views = new Map<string, string>();
  const visited = new Set<string>();
  const evidence = new Map<string, AudienceEvidence[]>();

  function add(field: string, via: string, templateGroups: boolean): void {
    const metadata = fields[field];
    if (!metadata) throw new Error('Missing metadata for a rendered task field');
    const entries = evidence.get(field) ?? [];
    if (entries.some((entry) => entry.via === via && entry.templateGroups === templateGroups))
      return;
    entries.push({
      audience: 'token-link',
      kind: 'rendered',
      via,
      templateGroups,
      fieldGroups: Boolean(metadata.groups),
    });
    evidence.set(field, entries);
  }

  async function visit(key: string, grouped: boolean): Promise<void> {
    const visitKey = JSON.stringify([key, grouped]);
    if (visited.has(visitKey)) return;
    visited.add(visitKey);
    const arch = views.get(key) ?? (await combinedArch(client, key));
    views.set(key, arch);
    for (const { attributes, grouped: localGroups } of templateNodes(arch)) {
      const groups = grouped || localGroups;
      for (const field of renderedFields(key, attributes)) add(field, key, groups);
      const call = attributes['t-call'];
      if (call && taskCalls.has(call)) await visit(call, groups);
    }
  }

  await visit(root, false);
  return { views, fields: Object.fromEntries(evidence) };
}

/**
 * Scan the Odoo 18 token task page under a designated metadata identity.
 * The result contains view identifiers and hashes, never record data or template source.
 */
export async function scanFieldAudience(
  client: ScanClient,
  connection: { url: string; database: string },
): Promise<AudienceManifest> {
  const url = canonicalUrl(connection.url);
  const version = await client.getServerInfo();
  if (version.major !== 18 || !version.version) throw new Error(unsupportedAudienceVersion);
  const [uuid, modules] = await Promise.all([
    client.call<string>('ir.config_parameter', 'get_param', ['database.uuid']),
    client.searchRead<ModuleRow>('ir.module.module', [['state', '=', 'installed']], {
      fields: ['name', 'latest_version'],
      order: 'name',
    }),
  ]);
  if (typeof uuid !== 'string' || !uuid) throw new Error('Missing Odoo database UUID');
  const target = { url, database: connection.database, uuid, version: version.version };
  const models: AudienceManifest['models'] = {};
  const inputs: unknown[] = [
    1,
    target,
    modules.map((module) => [module.name, module.latest_version]),
  ];
  if (modules.some((module) => module.name === 'project')) {
    const fields = await client.call<FieldDefinitions>(task, 'fields_get', [], {
      attributes: ['type', 'groups'],
      context,
    });
    // In Odoo 18 ir.model.inherited_model_ids only describes delegated inheritance.
    if (fields.access_url?.type !== 'char' || fields.access_token?.type !== 'char')
      throw new Error('Task portal mixin fields are unavailable');
    const scan = await scanTask(client, fields);
    models[task] = {
      coverage: { surface: 'task-token-page', views: [...scan.views.keys()] },
      fields: scan.fields,
    };
    inputs.push(
      [...scan.views],
      Object.entries(fields).sort(([a], [b]) => a.localeCompare(b)),
    );
  }
  return {
    schemaVersion: 1,
    target,
    generatedAt: new Date().toISOString(),
    fingerprint: createHash('sha256')
      .update(JSON.stringify([...inputs, models]))
      .digest('hex'),
    models,
  };
}
