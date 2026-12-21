import { type StartedOdooContainer, startOdoo } from '@godoo-dev/testcontainers';
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  getFieldAudience,
  isAudienceManifestStale,
  parseAudienceManifest,
  scanFieldAudience,
} from '../src/index.js';

let odoo: StartedOdooContainer;

beforeAll(async () => {
  odoo = await startOdoo({ modules: ['project'], snapshot: false });
});

afterAll(async () => {
  await odoo?.cleanup();
});

test('tracks description rendered on an internal task token page across view inheritance', async () => {
  const { client, url, database } = odoo;
  const target = { url, database };
  expect((await client.getServerInfo()).major).toBe(
    Number.parseInt(process.env.ODOO_VERSION ?? '18', 10),
  );
  const bodyView = 'project.portal_my_task';
  const previewView = 'project.task_link_preview_front_end';
  const marker = 'GodooAudienceDescription18';
  const project = await client.create('project.project', {
    name: 'Audience fixture',
    privacy_visibility: 'employees',
  });
  const task = await client.create('project.task', {
    name: 'Token page fixture',
    project_id: project,
    description: `<p>${marker}</p>`,
  });
  const token = await client.call<string>('project.task', 'get_portal_url', [[task]]);
  const inherit = async (key: string, xml: string) => {
    const [parent] = await client.searchRead<{ id: number }>('ir.ui.view', [['key', '=', key]], {
      fields: ['id'],
    });
    if (!parent) throw new Error('Fixture cannot find QWeb view');
    return client.create('ir.ui.view', {
      name: 'Task page audience fixture',
      type: 'qweb',
      inherit_id: parent.id,
      arch_db: xml,
    });
  };
  const page = async () => {
    const response = await fetch(new URL(token, url), { redirect: 'manual' });
    expect(response.status).toBe(200);
    return response.text();
  };
  const displayed = `<p>${marker}</p>`;
  const preview = `property="og:description" content="${marker}"`;
  const initialPage = await page();
  expect(initialPage.includes(displayed)).toBe(true);
  expect(initialPage.includes(preview)).toBe(true);

  const manifest = parseAudienceManifest(
    JSON.parse(JSON.stringify(await scanFieldAudience(client, target))),
  );
  const description = (scan: typeof manifest) =>
    getFieldAudience(scan, 'project.task', 'description');
  expect(description(manifest)).toMatchObject({
    status: 'potential-exposure',
    evidence: expect.arrayContaining(
      [bodyView, previewView].map((via) =>
        expect.objectContaining({ audience: 'token-link', kind: 'rendered', via }),
      ),
    ),
  });
  expect(getFieldAudience(manifest, 'project.task', 'sequence')).toEqual({
    status: 'no-known-exposure',
    coverage: manifest.models['project.task']?.coverage,
    evidence: [],
  });
  expect(isAudienceManifestStale(manifest, await scanFieldAudience(client, target))).toBe(false);

  const groupView = await inherit(
    bodyView,
    `<xpath expr="//div[@t-field='task.description']" position="attributes">
    <attribute name="groups">base.group_user</attribute>
  </xpath>`,
  );
  const grouped = await scanFieldAudience(client, target);
  expect(description(grouped).evidence).toContainEqual(
    expect.objectContaining({
      via: bodyView,
      templateGroups: true,
    }),
  );

  await client.write('ir.ui.view', [groupView], {
    arch_db: `<xpath expr="//div[@t-field='task.description']" position="replace"/>`,
  });
  const updated = await scanFieldAudience(client, target);
  expect(isAudienceManifestStale(manifest, updated)).toBe(true);
  expect(
    description(updated)
      .evidence.filter((e) => e.audience === 'token-link')
      .map((entry) => entry.via),
  ).toEqual([previewView]);
  const updatedPage = await page();
  expect(updatedPage.includes(displayed)).toBe(false);
  expect(updatedPage.includes(preview)).toBe(true);

  await inherit(
    previewView,
    `<data>
    <xpath expr="//meta[@property='og:description']" position="replace"/>
    <xpath expr="//meta[@property='twitter:description']" position="replace"/>
  </data>`,
  );
  const removed = await scanFieldAudience(client, target);
  expect(isAudienceManifestStale(updated, removed)).toBe(true);
  expect(description(removed).evidence.some((e) => e.audience === 'token-link')).toBe(false);
  expect((await page()).includes(marker)).toBe(false);
});

test('anonymous public attachment downloads expose the payload only with public enabled', async () => {
  const { client, url, database } = odoo;

  const payload = 'GodooPublicPayload18';
  const description = 'GodooAttachmentDescription18';
  const id = await client.create('ir.attachment', {
    name: 'audience.txt',
    datas: Buffer.from(payload).toString('base64'),
    description,
    public: true,
  });
  expect(await client.read('ir.attachment', id, ['description'])).toMatchObject([{ description }]);
  const download = () =>
    fetch(new URL(`/web/content/${id}`, url), { credentials: 'omit', redirect: 'manual' });
  const response = await download();
  expect(response.status).toBe(200);
  const body = await response.text();
  expect(body).toContain(payload);
  expect(body).not.toContain(description);

  const manifest = await scanFieldAudience(client, { url, database });
  expect(getFieldAudience(manifest, 'ir.attachment', 'datas').evidence).toContainEqual(
    expect.objectContaining({ audience: 'public', kind: 'download', when: { public: true } }),
  );
  expect(getFieldAudience(manifest, 'ir.attachment', 'description').status).toBe(
    'no-known-exposure',
  );

  await client.write('ir.attachment', [id], { public: false });
  const denied = await download();
  expect(denied.status).toBe(404);
  expect(await denied.text()).not.toContain(payload);
});

test('finds fields rendered in queued mail, HTML reports and tracked chatter', async () => {
  const { client, url, database } = odoo;
  const model = 'project.task';
  const marker = 'GodooRenderedMarker';
  const task = await client.create(model, { name: marker, description: '<p>GodooMailBody</p>' });
  const [definition] = await client.searchRead<{ id: number }>(
    'ir.model',
    [['model', '=', model]],
    { fields: ['id'] },
  );
  const template = await client.create('mail.template', {
    model_id: definition?.id,
    name: 'Audience',
    subject: 'Task {{ object.name }}',
    body_html: '<p t-out="object.description"></p>',
    email_to: 'client@example.invalid',
  });
  const mail = await client.call<number>('mail.template', 'send_mail', [[template], task]);
  expect(await client.read('mail.mail', mail, ['subject', 'body_html'])).toMatchObject([
    { subject: 'Task ' + marker, body_html: expect.stringContaining('GodooMailBody') },
  ]);

  const key = 'project.godoo_audience_report';
  const documentKey = 'project.godoo_audience_document';
  const view = await client.create('ir.ui.view', {
    name: documentKey,
    key: documentKey,
    type: 'qweb',
    arch_db: `<t t-name="${documentKey}"><span t-field="doc.name"/></t>`,
  });
  await client.create('ir.model.data', {
    module: 'project',
    name: 'godoo_audience_document',
    model: 'ir.ui.view',
    res_id: view,
  });
  const wrapper = await client.create('ir.ui.view', {
    name: key,
    key,
    type: 'qweb',
    arch_db: `<t t-name="${key}"><t t-foreach="docs" t-as="doc"><t t-call="${documentKey}"/></t></t>`,
  });
  await client.create('ir.model.data', {
    module: 'project',
    name: 'godoo_audience_report',
    model: 'ir.ui.view',
    res_id: wrapper,
  });
  await client.create('ir.actions.report', {
    name: 'Audience',
    report_type: 'qweb-html',
    report_name: key,
    model,
  });
  const auth = await fetch(url + '/web/session/authenticate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      method: 'call',
      params: { db: database, login: 'admin', password: 'admin' },
    }),
  });
  const cookie = auth.headers.get('set-cookie')?.split(';')[0] ?? '';
  const html = await fetch(url + '/report/html/' + key + '/' + task, { headers: { cookie } });
  expect(await html.text()).toContain(marker);

  const manifest = await scanFieldAudience(client, { url, database });
  expect(getFieldAudience(manifest, model, 'name').evidence).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ audience: 'report', via: documentKey }),
      expect.objectContaining({ audience: 'email', via: 'mail.template,' + template }),
      expect.objectContaining({ audience: 'followers', kind: 'tracked' }),
    ]),
  );
  expect(getFieldAudience(manifest, model, 'description').evidence).toContainEqual(
    expect.objectContaining({ audience: 'email', via: 'mail.template,' + template }),
  );
  expect(JSON.stringify(manifest)).not.toContain('client@example.invalid');
  await client.write(model, [task], { name: 'GodooTrackedMarker', state: '1_done' });
  const tracked = await client.searchRead(
    'mail.tracking.value',
    [
      ['new_value_char', '=', 'GodooTrackedMarker'],
      ['mail_message_id.res_id', '=', task],
      ['mail_message_id.is_internal', '=', false],
      ['mail_message_id.subtype_id.internal', '=', false],
    ],
    { fields: ['id'] },
  );
  expect(tracked).toHaveLength(1);
  await client.write('mail.template', [template], { active: false });
  await client.create('ir.ui.view', {
    name: 'Remove report field',
    type: 'qweb',
    inherit_id: view,
    arch_db: `<xpath expr="//span[@t-field='doc.name']" position="replace"/>`,
  });
  const updated = await scanFieldAudience(client, { url, database });
  expect(isAudienceManifestStale(manifest, updated)).toBe(true);
  const remaining = getFieldAudience(updated, model, 'name').evidence.map((item) => item.via);
  expect(remaining).not.toContain(documentKey);
  expect(remaining).not.toContain(`mail.template,${template}`);
});
