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
  if ((await client.getServerInfo()).major !== 18) {
    await expect(scanFieldAudience(client, target)).rejects.toThrow('requires Odoo 18');
    return;
  }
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
  expect(description(updated).evidence.map((entry) => entry.via)).toEqual([previewView]);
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
  expect(description(removed).status).toBe('no-known-exposure');
  expect((await page()).includes(marker)).toBe(false);
});
