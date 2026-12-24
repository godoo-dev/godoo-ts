import { createHash } from 'node:crypto';
import type { IntrospectionClient } from '../introspection/introspect.js';
import type { AudienceManifest } from './manifest.js';
import { templateNodes } from './qweb.js';
import { AudienceScan, combinedArch, scanSurfaces } from './surfaces.js';

const task = 'project.task';
const root = 'project.portal_my_task';
const previewLayout = 'project.task_link_preview_front_end';
const taskCalls = new Set([
  'project.portal_my_task_allocated_hours_template',
  'project.task_link_preview_portal_layout',
  previewLayout,
]);
const directives = ['t-field', 't-out', 't-esc'];

// https://github.com/odoo/odoo/blob/18.0/addons/project/controllers/portal.py
// https://github.com/odoo/odoo/blob/18.0/addons/project/views/project_portal_project_task_templates.xml
// https://github.com/odoo/odoo/blob/18.0/addons/portal/views/portal_templates.xml
// atlas: project/task-token-page-description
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

const taskReference = /^task\.([a-z_][a-z_0-9]*)(?:\.[a-z_][a-z_0-9]*)*$/;
export const unsupportedAudienceVersion = 'Field audience scanning requires Odoo 18 or 19';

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

async function scanTask(scan: AudienceScan) {
  const views = new Map<string, string>();
  const visited = new Set<string>();
  async function visit(key: string, grouped: boolean): Promise<void> {
    const visitKey = JSON.stringify([key, grouped]);
    if (visited.has(visitKey)) return;
    visited.add(visitKey);
    const arch = views.get(key) ?? (await combinedArch(scan.client, key));
    if (!arch) throw new Error('Expected one active QWeb view for the task page');
    views.set(key, arch);
    const add = scan.cover(task, 'task-token-page', key);
    for (const { attributes, grouped: localGroups } of templateNodes(arch)) {
      const groups = grouped || localGroups;
      for (const field of renderedFields(key, attributes)) {
        add(field, { audience: 'token-link', kind: 'rendered', via: key }, groups);
      }
      const call = attributes['t-call'];
      if (call && taskCalls.has(call)) await visit(call, groups);
    }
  }

  await visit(root, false);
  scan.inputs.push([...views]);
}

/**
 * Scan potential Odoo 18 and 19 field exposures under a designated metadata identity.
 * The result contains view identifiers and hashes, never record data or template source.
 */
export async function scanFieldAudience(
  client: ScanClient,
  connection: { url: string; database: string },
): Promise<AudienceManifest> {
  const url = canonicalUrl(connection.url);
  const version = await client.getServerInfo();
  if ((version.major !== 18 && version.major !== 19) || !version.version)
    throw new Error(unsupportedAudienceVersion);
  const [uuid, modules] = await Promise.all([
    client.call<string>('ir.config_parameter', 'get_param', ['database.uuid']),
    client.searchRead<ModuleRow>('ir.module.module', [['state', '=', 'installed']], {
      fields: ['name', 'latest_version'],
      order: 'name',
    }),
  ]);
  if (typeof uuid !== 'string' || !uuid) throw new Error('Missing Odoo database UUID');
  const target = { url, database: connection.database, uuid, version: version.version };
  const scan = new AudienceScan(client);
  const { inputs, models } = scan;
  inputs.push(
    2,
    target,
    modules.map((module) => [module.name, module.latest_version]),
  );
  if (modules.some((module) => module.name === 'project')) {
    const fields = await scan.fields(task);
    // In Odoo 18 ir.model.inherited_model_ids only describes delegated inheritance.
    // atlas: base/model-inheritance-metadata
    if (fields.access_url?.type !== 'char' || fields.access_token?.type !== 'char')
      throw new Error('Task portal mixin fields are unavailable');
    await scanTask(scan);
  }
  await scanSurfaces(
    scan,
    modules.some((module) => module.name === 'mail'),
  );
  return {
    schemaVersion: 2,
    target,
    generatedAt: new Date().toISOString(),
    fingerprint: createHash('sha256')
      .update(JSON.stringify([...inputs, models]))
      .digest('hex'),
    models,
  };
}
