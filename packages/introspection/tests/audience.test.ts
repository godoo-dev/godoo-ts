import { expect, test } from 'vitest';
import { getFieldAudience, parseAudienceManifest } from '../src/audience/manifest.js';

import { templateNodes } from '../src/audience/qweb.js';

test('accepts omitted end tags in mail HTML while keeping combined XML strict', () => {
  const body = '<div><p><br><span t-out="object.name"></span></div></li><p>';
  expect(
    [...templateNodes(body, undefined, true)].map((node) => node.attributes['t-out']),
  ).toContain('object.name');
  expect(() => [...templateNodes(body)]).toThrow('Unbalanced');
});

function snapshot(schemaVersion: number, coverage: unknown, evidence: unknown[]) {
  return {
    schemaVersion,
    target: { url: 'https://example.org', database: 'db', uuid: 'fixture', version: '18.0' },
    generatedAt: new Date().toISOString(),
    fingerprint: 'a'.repeat(64),
    models: { 'project.task': { coverage, fields: { name: evidence } } },
  };
}

test('reads legacy task evidence and rejects mixed or malformed versions', () => {
  const coverage = { surface: 'task-token-page', views: ['project.portal_my_task'] };
  const token = {
    audience: 'token-link',
    kind: 'rendered',
    via: coverage.views[0],
    templateGroups: false,
    fieldGroups: false,
  };
  const legacy = parseAudienceManifest(snapshot(1, coverage, [token]));
  expect(getFieldAudience(legacy, 'project.task', 'name').evidence).toEqual([token]);
  for (const invalid of [
    snapshot(2, coverage, [token]),
    snapshot(1, [coverage], [token]),
    snapshot(2, [coverage], []),
    snapshot(2, [coverage], [{ ...token, when: { public: true } }]),
    snapshot(2, [{ surface: 'unknown', views: [] }], [token]),
    snapshot(2, [coverage], [{ ...token, audience: 'followers' }]),
    snapshot(2, [coverage], [{ ...token, audience: 'public', kind: 'download' }]),
  ])
    expect(() => parseAudienceManifest(invalid)).toThrow(TypeError);
});
