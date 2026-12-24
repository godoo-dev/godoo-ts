import type { IntrospectionClient } from '../introspection/introspect.js';
import type { AudienceCoverage, AudienceEvidence } from './manifest.js';
import { templateNodes } from './qweb.js';

const context = { lang: 'en_US' };
type FieldDefinitions = Record<string, { type?: string; groups?: string | false }>;
type Model = { coverage: AudienceCoverage[]; fields: Record<string, AudienceEvidence[]> };
type Source = Pick<AudienceEvidence, 'audience' | 'kind' | 'via' | 'when'>;

export class AudienceScan {
  readonly models: Record<string, Model> = Object.create(null);
  readonly inputs: unknown[] = [];
  private readonly definitions = new Map<string, FieldDefinitions>();
  constructor(readonly client: IntrospectionClient) {}

  async fields(model: string) {
    const cached = this.definitions.get(model);
    if (cached) return cached;
    const fields = await this.client.call<FieldDefinitions>(model, 'fields_get', [], {
      attributes: ['type', 'groups'],
      context,
    });
    this.definitions.set(model, fields);
    this.inputs.push([model, Object.entries(fields).sort(([a], [b]) => a.localeCompare(b))]);
    return fields;
  }

  cover(model: string, surface: AudienceCoverage['surface'], via?: string) {
    this.models[model] ??= { coverage: [], fields: Object.create(null) };
    const entry = this.models[model];
    let coverage = entry.coverage.find((item) => item.surface === surface);
    if (!coverage) {
      coverage = { surface, views: [] };
      entry.coverage.push(coverage);
    }
    if (via && !coverage.views.includes(via)) coverage.views.push(via);
    return (field: string, source: Source, grouped = false) => {
      const metadata = this.definitions.get(model)?.[field];
      if (!metadata && surface === 'task-token-page')
        throw new Error('Missing metadata for a rendered task field');
      if (!metadata) return;
      entry.fields[field] ??= [];
      const entries = entry.fields[field];
      if (
        entries.some(
          (item) =>
            item.via === source.via &&
            item.audience === source.audience &&
            item.templateGroups === grouped,
        )
      )
        return;
      entries.push({ ...source, templateGroups: grouped, fieldGroups: Boolean(metadata.groups) });
    };
  }
}

function* outputs(attributes: Record<string, string>, alias: string | undefined) {
  if (!alias) return;
  for (const directive of ['t-field', 't-out', 't-esc']) {
    const expression = attributes[directive]?.trim();
    const match = expression?.match(/^([a-z_]\w*)\.([a-z_]\w*)(?:\.\w+)*(?:\s+or\s+(?:''|""))?$/i);
    if (match?.[1] === alias && match[2]) yield match[2];
  }
}

type Template = { id: number; model: string; subject: string | false; body_html: string | false };
async function scanMail(scan: AudienceScan) {
  const templates = await scan.client.searchRead<Template>(
    'mail.template',
    [['active', '=', true]],
    {
      fields: ['model', 'subject', 'body_html'],
      order: 'id',
      context,
    },
  );
  scan.inputs.push(templates);
  for (const template of templates) {
    const { model, subject, body_html } = template;
    if (!model) continue;
    await scan.fields(model);
    const via = `mail.template,${template.id}`;
    const add = scan.cover(model, 'mail-template', via);
    const source = { audience: 'email', kind: 'rendered', via } as const;
    for (const match of (subject || '').matchAll(/\{\{\s*object\.([a-z_]\w*)\b[^}]*\}\}/gi)) {
      if (match[1]) add(match[1], source);
    }
    for (const { attributes, grouped } of templateNodes(body_html || '', undefined, true)) {
      for (const field of outputs(attributes, 'object')) add(field, source, grouped);
    }
  }
}

async function scanTracking(scan: AudienceScan) {
  const tracked = await scan.client.searchRead<{ model: string; name: string }>(
    'ir.model.fields',
    [
      // atlas: base/model-inheritance-metadata
      ['model_id.is_mail_thread', '=', true],
      ['tracking', '!=', false],
      ['tracking', '!=', 0],
    ],
    { fields: ['model', 'name', 'tracking'], order: 'model,name', context },
  );
  scan.inputs.push(tracked);
  for (const { model, name } of tracked) {
    await scan.fields(model);
    scan.cover(model, 'tracking')(name, {
      audience: 'followers',
      kind: 'tracked',
      via: 'ir.model.fields.tracking',
    });
  }
}

async function scanReport(
  scan: AudienceScan,
  views: Map<string, string>,
  model: string,
  root: string,
) {
  const seen = new Set<string>();
  async function visit(key: string, alias?: string, grouped = false): Promise<void> {
    const identity = JSON.stringify([key, alias, grouped]);
    if (seen.has(identity)) return;
    seen.add(identity);
    const arch = views.get(key) ?? (await combinedArch(scan.client, key));
    views.set(key, arch);
    if (!arch) return;
    const add = scan.cover(model, 'qweb-report', key);
    for (const node of templateNodes(arch, alias)) {
      const groups = grouped || node.grouped;
      for (const field of outputs(node.attributes, node.alias))
        add(field, { audience: 'report', kind: 'rendered', via: key }, groups);
      const call = node.attributes['t-call'];
      if (call && /^[\w.]+$/.test(call)) await visit(call, node.alias, groups);
    }
  }
  await visit(root);
}

type Report = { id: number; model: string; report_name: string };
async function scanReports(scan: AudienceScan) {
  const reports = await scan.client.searchRead<Report>(
    'ir.actions.report',
    [['report_type', 'in', ['qweb-html', 'qweb-pdf']]],
    { fields: ['model', 'report_name', 'report_type'], order: 'id', context },
  );
  scan.inputs.push(reports);
  const views = new Map<string, string>();
  for (const report of reports) {
    const { model, report_name } = report;
    if (!model || !report_name) continue;
    await scan.fields(model);
    await scanReport(scan, views, model, report_name);
  }
  scan.inputs.push([...views]);
}

export async function scanSurfaces(scan: AudienceScan, mail: boolean) {
  const attachment = 'ir.attachment';
  const fields = await scan.fields(attachment);
  if (fields.public?.type === 'boolean' && fields.datas?.type === 'binary')
    scan.cover(attachment, 'public-attachment')('datas', {
      audience: 'public',
      kind: 'download',
      via: '/web/content/<id>',
      when: { public: true },
    });
  if (mail) {
    await scanMail(scan);
    await scanTracking(scan);
  }
  await scanReports(scan);
}
type ViewRow = { id: number; active: boolean };
export async function combinedArch(client: IntrospectionClient, key: string): Promise<string> {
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
  if (views.length !== 1 || !view?.active) return '';
  const arch = await client.call<string>('ir.ui.view', 'get_combined_arch', [[view.id]], {
    context,
  });
  if (typeof arch !== 'string' || !arch.trim())
    throw new Error('Missing combined QWeb architecture');
  return arch;
}
