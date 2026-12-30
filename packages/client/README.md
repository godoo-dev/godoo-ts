# @godoo-dev/client

Lightweight TypeScript client for Odoo RPC operations.

## Features

- `createClient()` one-liner: reads env vars, authenticates, ready to use
- CRUD operations: `searchRead`, `search`, `create`, `write`, `unlink`, `read`, `searchCount`
- Service accessors: `client.mail.*` (chatter), `client.modules.*` (module management)
- Safety guards for dangerous operations
- JSON-RPC transport with session management
- Comprehensive error types: `OdooAuthError`, `OdooNetworkError`, `OdooValidationError`

## Installation

```bash
pnpm add @godoo-dev/client
```

**Prerequisites**: Node.js ≥ 22.18.0, an authorized Odoo18 instance.

## Classifying RPC errors

When a loader such as `tsx` loads a second copy of the client, `instanceof` can
miss errors from that copy. Import `classifyOdooRpcError` from the package
root (`@godoo-dev/client`). The portable entry point omits this helper.

Assign `classifyOdooRpcError(error)` to `result` in your catch block. For example, check
`result?.kind === "OdooValidationError"` and
`result.exceptionName === "odoo.exceptions.UserError"` to match a specific
validation failure. Network, timeout, protocol and unrecognized errors return
`undefined`.

## Portable client

Embed the native SDK over a host-provided model RPC capability:

```ts
import { createBoundClient, type ModelRpc } from '@godoo-dev/client/portable';

export function bindSdk(rpc: ModelRpc) {
  return createBoundClient({ rpc, session: { uid: 7 } });
}
```

`rpc<T>(model, method, args, kwargs): Promise<T>` executes one model method. The
host owns target selection, authentication, authorization, cancellation and
resource limits. The bound client has no login, credentials or network settings.
Its optional `session` projects only `uid`; `serverInfo` accepts public version
facts and excludes raw transport responses. Snapshot getters return detached
copies. Without identity, attendance helpers need an explicit employee ID.

CRUD encodings and all eight services share the direct client's implementation:
property scopes and bindings, caches, synchronous accessors and CDC async iterators
retain their native behavior. `getServerInfo()` returns only the supplied snapshot
or null. It performs no discovery. The portable and Node entrypoints share SDK
error constructors and the legacy global safety context, preserving error
classification when a bound RPC wraps a direct client. Direct Node consumers can also import `createBoundClient` from the
package root.

The portable bundle includes browser logging and excludes environment loaders,
network transports and Node builtins. Helpers require standard ES2022 globals,
`structuredClone` (properties), `URLSearchParams` (URLs) and timers (module retries).
This is a library boundary; it neither creates nor secures a sandbox.

### Versioned effects and reference

`@godoo-dev/client/effects` exports contract version 1, `HELPER_EFFECTS`,
`getHelperEffects`, `composeEffects` and `resolveRpcEffects`. Effect sets use
`read`, `mutate`, `destructive`, `external`, `schema`, `disclose` and `unknown`.
An empty set means no additional intrinsic effect. `rpc: 'dynamic'` still
requires classifying each actual RPC; `rpc: 'none'` describes local computation
or state. `unknown` expands to every effect. Composition unions sets without
downgrading. Helper paths use service names such as `properties.binding.patch`; standalone aliases are also declared.
CDC feed effects apply when the iterator is consumed.

On **each host RPC**, resolve the actual model and method with host-trusted input:

```ts
import { resolveRpcEffects, type RpcEffectManifest } from '@godoo-dev/client/effects';

export function classifyRead(effective: RpcEffectManifest, addons: RpcEffectManifest[]) {
  return resolveRpcEffects('res.partner', 'read', { effective, addons });
}
```

A manifest has `schemaVersion: 1`, a nonempty provenance `source`, and
`declarations: [{ model, method, effects }]`. Names match exactly; wildcards are
invalid. `effective` is the host's attestation covering the current implementation,
including installed overrides. Addon manifests only add effects. An unreviewed
override declares `unknown`; an absent effective match, unsupported version or
malformed declaration resolves to unknown. The host must refresh attestations
when target implementations change. Never accept these attestations from guests.

Library declarations describe potential helper behavior and conservative minima
for recognized RPCs. They do not certify server overrides. Generic/custom methods
and familiar names such as `read` stay unknown without effective host coverage.
Legacy `safetyLevel`, safety callbacks and `READ_METHODS` do not grant authority
and are not forwarded as host authorization metadata. Combine helper effects and
every actual RPC's effects at the host. Internal notes may notify, portal URLs may
create/disclose tokens, and module hooks may destroy data or perform external work.

`@godoo-dev/client/reference` exports `SDK_REFERENCE` and `getSdkReference(section)` for progressive reference discovery across client
and introspection. The package README, effect declarations and each entrypoint's
TypeScript declarations travel with the package bytes. Unknown reference sections
return undefined; unknown helper paths remain conservative. The reference uses
schema 1/revision `portable-v1`; exact package hashes identify delivered bytes.

Portable introspection and pure formatters are available from
`@godoo-dev/introspection/portable` and `@godoo-dev/introspection/formatters`;
see the [introspection guide](../introspection/README.md#portable-runtime-and-formatters).
Hosts must invalidate introspection metadata after schema changes.

This SDK provides no MCP tools, policies, approvals or artifact receipts.

## Quick Start

```typescript
import { createClient } from '@godoo-dev/client';

// Reads ODOO_URL, ODOO_DB, ODOO_USER, ODOO_PASSWORD from environment
const client = await createClient();

// Search
const partners = await client.searchRead('res.partner', [['name', 'ilike', 'John']], {
  fields: ['name', 'email'],
});

// Create
const newId = await client.create('res.partner', { name: 'Acme Corp' });

// Update
await client.write('res.partner', [newId], { email: 'info@acme.com' });

// Delete (requires safety context)
await client.unlink('res.partner', [newId]);
```

**Environment variables** (required for `createClient()`):

```bash
export ODOO_URL=http://localhost:8069
export ODOO_DB=odoo_dev
export ODOO_USER=admin
export ODOO_PASSWORD=admin
```

## Documents

<!-- atlas: base/web-document-read-save -->

Use the document helpers to fetch nested fields or save a record together with
its lines. One `web_save` writes the whole document. If a line fails, Odoo
rolls back the other changes in that save. Separate calls have separate
transactions. Use `call` (raw `execute_kw`) for custom methods or options
outside these helpers.

With an authenticated client, create a partner and a tag together.

```ts
import { documentRead, documentSave, documentSchema, documentSearchRead } from '@godoo-dev/client';

const model = 'res.partner';
const specification = { name: {}, category_id: { fields: { name: {} } } };
const [partner] = await documentSave<{ id: number }>(
  client,
  model,
  {
    name: 'Example',
    category_id: { $commands: [{ op: 'create', values: { name: 'Visitor' } }] },
  },
  { specification, validate: true },
);
if (partner) {
  await documentRead(client, model, partner.id, { specification });
  await documentSave(client, model, { name: 'Example Ltd' }, { id: partner.id, specification });
}
const { records, length } = await documentSearchRead(client, model, [], {
  specification,
  limit: 10,
});
const { fields } = await documentSchema(client, model, { depth: 1, detail: 'full' });
```

Read and save return lists. Omit `id` to create. The `specification` defaults
to `{}` and selects the fields returned. Pass `context` in the options for
any helper.

For One2many and Many2many, list operations in execution order in `$commands`.
Use `create` with `values`, `update` with `id` and `values`, or `link`, `unlink`
or `delete` with `id`. `delete` removes the record itself. `unlink` removes
the relationship and can cascade. `clear` removes all links and `set` replaces
them with `ids`. Nested values accept the same syntax. The client treats
the whole save as WRITE, including deletes.

<!-- atlas: base/fields-get-omits-restricted-fields -->

Schema uses the caller’s `fields_get`. Basic detail requests type, relation,
required, readonly and selection metadata. Full adds labels and help.
Depth 0 (default) describes only the model. Depth 1 or 2 adds nested `fields`
for each relation, which can require many calls.

Malformed command envelopes always fail locally. Set `validate: true` to
check unknown and readonly fields and command targets, including nested
creates and updates. This adds metadata reads before the save. Other values,
including raw command arrays, pass through. Odoo checks defaults, related
IDs, permissions and constraints.

## Service Accessors

### Mail (Chatter)

<!-- atlas: mail/chatter-note-explicit-recipients -->

```typescript
// Internal note. On Odoo 18, external partners named in partnerIds are still
// emailed its text.
await client.mail.postInternalNote(
  'res.partner',
  partnerId,
  '<p>Customer called about invoice</p>',
);

// Public message (visible to followers including portal users)
await client.mail.postOpenMessage('res.partner', partnerId, '<p>Your order has been shipped</p>');
```

### Record URLs

`formatRecordUrl(baseUrl, model, resId)` builds a `/mail/view?model=...&res_id=...`
link offline: it is pure, makes no RPC and is exported from the package root and
`@godoo-dev/client/portable`. The base URL must be `http:` or `https:`; credentials,
query, fragment and trailing slashes are dropped and a path prefix is kept. It throws
`TypeError` for an invalid base URL or model name and `RangeError` for a `resId` that
is not a positive safe integer. Whether the link resolves depends on the deployment's
controllers, model routes and access rights.

```typescript
import { formatRecordUrl } from '@godoo-dev/client';

formatRecordUrl('https://mycompany.odoo.com/', 'crm.lead', 42);
// → 'https://mycompany.odoo.com/mail/view?model=crm.lead&res_id=42'

// Reads web.base.url from Odoo, then formats the same link
await client.urls.getRecordUrl('crm.lead', 42);
```

### Module Management

Read-only prerequisite inspection:

The APIs below are available in this source checkout. Registry publication and
consumer acceptance require separate evidence; the package version alone does
not establish their availability in an installed release.

```typescript
const server = await client.getServerInfo();
const prerequisites = await client.modules.inspectPrerequisites(['sale', 'crm'], {
  context: { lang: 'en_US' },
});
console.log(server.version, prerequisites.modules, prerequisites.diagnostics);

// The same inspector can use any OdooCrudClient, including OAuthProxyClient.
import { inspectModulePrerequisites } from '@godoo-dev/client';
const report = await inspectModulePrerequisites(client, ['sale']);
for (const addon of report.modules) {
  console.log(addon.name, addon.status, addon.state, addon.dependencies);
}
```

Inspection reads the registered addon catalog and dependency metadata. It never
refreshes that catalog or installs, upgrades, uninstalls, or executes actions.
Missing catalog entries do not prove addon source is absent from disk. Source
availability and Python/system prerequisites remain unknown through this seam.

<!-- atlas: reference/version-detection -->

`getServerInfo()` calls JSON-RPC `common.version` without logging in or changing
the session. It returns `version`, `versionInfo`, `major`, `series`,
`protocolVersion`, the raw reported facts and the observed
`capabilities.jsonRpcCommonVersion`. Missing facts are `null`; it never infers
addon support from a version number. The proxy CRUD contract has no version
endpoint; `getServerInfo()` is on `OdooClient` and `JsonRpcTransport` only.

`inspectPrerequisites(names, { context? })` uses only `fields_get` and
`search_read`. Names and dependency lists are deduplicated and sorted; cycles
terminate and appear as deterministic DFS back edges in `cycleEdges`. Returned
statuses are `installed`, `uninstalled`, `missing`, `uninstallable`, `transitional`
and `unknown` or `inaccessible`. `state` preserves Odoo's exact value.
`dependencies: null` means the full list could not be established. The inspector
continues through valid visible edges when some dependency rows are hidden.
`closureComplete` concerns visible registered dependency metadata only; it does
not establish installability, readiness or a consistent transactional snapshot.

Access failures, missing metadata models and unavailable/restricted schema have
separate diagnostics with original structured errors where observable.
Addon state is read separately from dependency relations, so a denied relation
read retains the known addon ID/state and reports incomplete dependencies. Relation
diagnostics identify the requested `field` and `relatedModel` without guessing
which model's ACL caused the denial. An empty
addon search is `missing` **from the visible catalog**; record rules can silently
hide records, and this API cannot distinguish that from an absent catalog entry.
It never refreshes the catalog to resolve the ambiguity. Authentication, network,
safety and unexpected RPC errors propagate unchanged. An `uninstallable` state
does not identify the reason or establish whether source files exist.

The original schema design used Odoo **17.0** (historical reference)
([upstream module metadata](https://github.com/odoo/odoo/blob/1959040e5cab026612c3ac627a838871cb4a9fce/odoo/addons/base/models/ir_module.py)).
Other versions/customizations are schema-probed, not certified by version number.
Offline mocks verify the call contract; no live compatibility claim is made here.
There is no filesystem or manifest/external-dependency check, auto-install or
exclusion policy, or resource/adoption plan. Use introspection or raw
`fields_get` separately for required custom models/fields; a missing schema or
access error does not establish that an addon source is missing. Odoo resolves
addon installation dependencies during a separately authorized installation.

```typescript
// Check if a module is installed
const hasCRM = await client.modules.isModuleInstalled('crm');

// List installed modules
const installed = await client.modules.listModules({ state: 'installed' });

// Get module info
const info = await client.modules.getModuleInfo('sale');
```

> ⚠️ `installModule()` and `uninstallModule()` are admin-only, irreversible operations.
> Never call them without explicit user confirmation.

### Explicit installation and upgrade (local source)

After reviewing the read-only prerequisite preview and selecting an authorized
instance, use the existing module methods explicitly:

```typescript
const revision = client.modules.catalogRevision;
try {
  const result = await client.modules.installModule('project', {
    context: { lang: 'en_US' },
    maxAttempts: 3,
    retryDelayMs: 5000,
  });
  // upgradeModule('project', options) has the same result shape.
  console.log(result.state, result.changed, result.schemaInvalidated);
  console.log(result.prerequisites); // fresh installed dependency closure
} finally {
  if (client.modules.catalogRevision !== revision) {
    introspector.clearCache();
    // Obtain fresh model/field metadata and build a new resource plan.
  }
}
```

`ModuleOperationResult` extends the existing `ModuleInfo` result with `operation`,
`changed`, `schemaInvalidated`, `attempts` and fresh `prerequisites`. Installing an
already installed module is a verified no-op (`changed: false`, zero attempts).
Every visible dependency must be installed for a success result. Missing,
ambiguous, inaccessible, uninstallable, transitional or incomplete metadata fails
closed before dispatch; unexpected/authentication/network/safety errors propagate.
After dispatch, deferred/noninstalled states, changed identities or a refused or
malformed action response fail verification. This verifies observed state, not a
whole-run transaction or filesystem readiness.

<!-- atlas: base/modules-immediate-operation-results -->

<!-- atlas: base/modules-next-action-from-todo -->

The client accepts an empty dictionary, a client `reload`, a self-redirect to
exactly `/web` or `/odoo`, or a registered configuration window with a positive
action ID, valid destination, view mode and target, and `context.disable_log: true`.
It rejects other paths, query strings, module operation models (`base.module.*`
and `ir.module.module`), explicit errors, refusals and unsupported actions.
It never executes the window. An upgrade can leave the installed version unchanged.

<!-- atlas: base/modules-install-lifecycle -->

Odoo installs dependencies and may auto-install addons. The client issues no
separate catalog refresh or individual dependency installs. Safety guards remain
active.

The client retries only the structured English cron-lock `UserError` it recognizes
from Odoo 17. `maxAttempts` ranges from 1 to 5 (default 3) and `retryDelayMs`
from 0 to 30000 (default 5000).
Translated/unrecognized errors propagate without retry. Each retry rechecks fresh
prerequisites and the original module identities; postcondition failures never
retry. Other RPC failures may follow committed work: inspect again before deciding
whether to retry manually. `catalogRevision` increments conservatively before each
install/upgrade dispatch, including a dispatch rejected by safety or one whose
outcome is unknown. It is a per-manager invalidation signal, not a server-wide catalog
version. `schemaInvalidated: true`/`changed: true` mean a lifecycle call completed
and metadata may have changed, not proof of a schema diff. Replan after successful
lifecycle work and after uncertain failures.

`uninstallModule()` has a separate contract. The install and upgrade checks
above do not apply to it.

### Properties

Parent-scoped bindings are available in this source checkout, unreleased.
Docker-free tests and declaration generation cover this API; installed-package
and live Odoo18 qualification remain separate delivery gates.

```typescript
const scope = await client.properties.scope('project.task', 'task_properties', {
  parentId: projectId,
  context: { lang: 'en_US' },
});
const tasks = scope.bind({
  priority: {
    label: 'Priority',
    type: 'selection',
    options: { high: { label: 'High' }, low: { label: 'Low' } },
  },
  estimate: { label: 'Estimated effort', type: 'float' },
} as const);
const [task] = await tasks.read([taskId]);
task.properties.priority; // 'high' | 'low' | null
console.log(scope.describe().definitions, tasks.mapping());
const receipt = await tasks.patch(taskId, { priority: 'high', estimate: 0 });
if (receipt.status !== 'acknowledged') console.log(receipt.status, receipt.error);
```

`createPropertiesScope(client, model, field, options)` is also exported and accepts
`Pick<OdooCrudClient, 'call' | 'read' | 'write'>`, including `OAuthProxyClient`.

<!-- atlas: base/properties-type-taxonomy -->

Use IDs from records you are authorized to access. Discovery calls `fields_get`
for the properties field's `type`, `definition_record` and
`definition_record_field`, then the child relation's `type` and `relation`, and
reads the parent's definitions. For custom metadata, supply
`parent: { model, field, relation }`; `relation` must still be a child many2one to
that parent model, and every child read must belong to `parentId`.

Each scope fixes its parent, client and copied context. `describe()` returns a
detached snapshot containing the parent relationship, raw metadata and definitions.
`refresh()` reads the parent definitions again and returns a fresh description.
There is no global cache. Reads use the scope's current snapshot and validate
child-embedded definitions; mutations always refresh first. A refresh changes
discovery without rebinding existing aliases.

Each declaration uses exactly one selector, `{ label: 'Exact label' }` or
`{ id: 'technical_id' }`, plus its `type`. Labels must match uniquely; errors
include matching IDs and available IDs. Property aliases resolve once to unique
IDs. Selection and tags declarations require an `options` alias map whose
selectors follow the same rule. Relation declarations may assert `comodel`;
`mapping()` records the actual comodel even when omitted. Supported kinds are
`char`, `integer`, `float`, `boolean`, `date`, `datetime`, `many2one`, `many2many`,
`selection` and `tags`; separators cannot bind.

The returned object's exact keys and option aliases follow the validated
literal declarations. Read rows expose `{ id, properties, raw }`; `raw` retains
the server's properties array. Relation display tuples become IDs or ID arrays.
Date and datetime values remain strings. Received `false`/`null` values become
`null`, except boolean `false` stays `false`. Zero, empty strings and empty arrays
are preserved when received. Odoo 19 omits the value of a property that was never
set: tags and many2many then read as `[]` and every other kind, including boolean,
as `null`. Unexpected unmapped options throw
`PropertiesBindingError` with code `unmapped-option` and
`details: { recordId, propertyId, optionId }` so callers can inspect raw IDs.

Renames, reordering, colors and unrelated additions do not change resolved IDs.
Missing IDs, incompatible types/comodels and removed mapped options throw
`PropertiesBindingError` with code `stale-binding`; the API never silently
resolves labels again. Deletion and recreation using an identical ID and
compatible definition are indistinguishable. Application code must deliberately
create a new binding when changing its contract.

<!-- atlas: base/properties-empty-char-reads-false -->

<!-- atlas: base/properties-unset-value-shapes -->

`patch(id, changes)` returns one receipt. `patchMany(ids, sameChanges)` and
`patchEach([{ id, changes }])` return receipts in request order. Omitted keys
stay untouched; explicit `undefined`, unknown aliases and invalid shapes are
rejected. `null` clears an integer or float with `null`, any other scalar with
`false`, and tags/many2many with `[]`. Tags alias arrays replace that property. Outgoing `0`, `false`, `''` and
`[]` retain their representations in the payload. Odoo18 can collapse empty
characters, empty arrays and unset scalar/date values to `false` when flushing,
while Odoo 19 returns `''` and `[]` as written; this API does not promise those
empty representations round-trip. A tags or many2many property cleared by a patch
therefore reads as `null` on Odoo 18 and `[]` on Odoo 19. Tags cleared on creation
read as `null` on both.

Odoo 19 ignores a properties write when the only difference from the stored values
is `0` against `false`. The server still returns `true`, so the receipt says
`acknowledged`. Patches avoid this when clearing a number, but setting `0` over a
stored `false` has no effect unless another property changes in the same write.
A number that was never set is stored as `false` once a patch updates another
property of the record.

The whole batch validates unique positive record IDs, declarations, record
presence, parent membership, embedded definitions and every raw value before any
write. A preflight failure rejects the operation with zero writes. Merged
payloads start with `propertiesToWriteFormat()` so supported unbound properties
and untouched unmapped options survive. Unsupported or malformed raw values
block replacement, including on the last record. Valid empty batches make zero
RPCs. A normal nonempty patch makes one parent definition read, one child
read and one write per record. Scope creation separately costs two metadata
calls and one parent read. Reads and batches are not chunked.

Writes settle independently with bounded concurrency (`options.concurrency`,
default `4`). `acknowledged` means the server returned exactly `true`.
`failed` means an explicit RPC rejection or a local safety block. `unknown`
covers network/timeout/protocol errors, unexpected results and unclassified
exceptions. Failed/unknown receipts retain the original thrown value (or
unexpected result) in `error`. Both transports expose malformed RPC envelopes
as `OdooProtocolError`, including mismatched response IDs. Odoo omits `result`
when a method returns `None`; both transports return `null` for it, which a
properties write reports as `unknown`.
The properties layer does not retry writes; an unknown receipt is not a safe
retry signal.

Read/merge/write is not atomic and can lose concurrent updates. A child may move
to another parent after validation and before writing. No client lock,
`write_date` check or readback guarantee is implied. Only server-visible values
can be preserved; hidden stored JSON is inaccessible. Definition administration,
tag add/remove operations and generated contracts are outside this API.

Create records with the same binding:

```typescript
const newTaskId = await tasks.create(
  { name: 'Review proposal' },
  { priority: 'high', estimate: 0 },
);
const [createdTask] = await tasks.read([newTaskId]);
```

<!-- atlas: base/properties-create-defaults-and-clearing -->

`create(values, properties = {})` creates one record and returns its positive
record ID. `values` contains ordinary Odoo fields; `properties` uses the same
aliases and types as patches. `null` clears tags/many2many with `[]` and every other
type with `false`, because Odoo applies the default for a `null` on creation. The scope supplies its parent
relation and context. An explicitly supplied parent must equal `parentId` as a
numeric ID; conflicting parents and the raw scoped properties field in `values`
are rejected. Omitted properties are left to Odoo's creation defaults.

Creation validates inputs, refreshes the parent definitions and checks the bound
IDs before sending one `create` RPC through the structural client's `call` method.
It performs no child read or follow-up write. Existing clients implementing only
`call`, `read` and `write` remain usable, including `OAuthProxyClient`; OdooClient
safety guards still apply. Errors propagate unchanged; an invalid returned ID
throws `OdooProtocolError`. The binding does not retry creation; the proxy
transport retains its existing single token-refresh retry on HTTP401. A
network/protocol failure may follow a committed creation, so reconcile the outcome
before retrying. Server defaults and concurrent definition changes can affect
stored values; use `read` for subsequent readback.

<!-- atlas: base/field-types-many2one-asymmetry -->

<!-- atlas: base/properties-type-taxonomy -->

The source property helpers normalize Odoo's many2one `[id, display_name]` values
to IDs and many2many display pairs to ID arrays
before writing. `getPropertyValue()` extracts the raw read value, including display
tuples; `propertiesToWriteFormat()` produces normalized dictionary-write values.
These changes are unreleased.

```typescript
// Keys and selection/tag values are Odoo technical identifiers.
await client.properties.updateSafely('project.task', taskId, 'task_properties', {
  priority_property_id: 'high_option_id',
});

const values = await client.properties.getCurrentWriteFormat(
  'project.task',
  taskId,
  'task_properties',
);
```

<!-- atlas: base/properties-full-replacement-danger -->

<!-- atlas: base/properties-safe-update-helpers -->

<!-- atlas: base/properties-empty-char-reads-false -->

<!-- atlas: base/properties-unset-value-shapes -->

These helpers read current values, merge the patch and replace the field. They
preserve other supported values returned by Odoo, including relational properties.
Odoo can hide stored values whose definitions were removed, and concurrent writers
can overwrite each other's updates. The helpers do not make the operation atomic.
The codec retains empty inputs and numeric zero; Odoo 18 may normalize empty or unset
values to `false` on readback. Odoo 19 can return a property that was never set without
a `value`: `getPropertyValue()` returns `undefined` for it, and
`propertiesToWriteFormat()` returns `[]` for tags and many2many and `false` for every
other type. Updating another property therefore stores an unset boolean as `false`.
To clear a number with `updateSafely()`, pass `null`: Odoo 19 ignores `false` over a
stored `0`.

## Advanced: Manual Client Construction

For custom configurations, use `OdooClient` directly:

```typescript
import { OdooClient } from '@godoo-dev/client';

const client = new OdooClient({
  url: 'http://localhost:8069',
  database: 'odoo_dev',
  username: 'admin',
  password: 'admin',
  context: { lang: 'en_US' },
  timeoutMs: 30000,
});
await client.authenticate();
```

If Odoo refuses the login, `authenticate()` throws `OdooAuthError`.
Connection failures and non-2xx HTTP responses throw `OdooNetworkError`.
An invalid JSON-RPC envelope, such as a mismatched response ID, throws
`OdooProtocolError`. Any other error that Odoo reports during sign-in keeps its
own class, `code` and `data`, usually as a plain `OdooRpcError`. Only
`OdooAuthError` means that Odoo refused the credentials.

All of these classes extend `OdooRpcError`, so test for the specific ones first.

A wrong database name and an unreachable PostgreSQL server can look alike. When
Odoo 18 or 19 reports either one as a JSON-RPC error, it is an `OdooRpcError`
whose `data.name` is `psycopg2.OperationalError`, and only the PostgreSQL error
text tells them apart. Ask users to check both the database name and the server.
Some database failures arrive as HTTP 500 instead, which is an `OdooNetworkError`.

## OAuth-Fronted Proxy

For deployments where Odoo sits behind an OAuth-fronted proxy (e.g. [`odoo-api-proxy`](https://github.com/marcfargas/odoo-api-proxy)), use `OAuthProxyClient` instead of `OdooClient`. Same CRUD surface, bearer-token auth instead of `common.login`:

```typescript
import { OAuthProxyClient } from '@godoo-dev/client';

const client = new OAuthProxyClient({
  proxyBaseUrl: 'https://proxy.example.com',
  getAccessToken: async () => myAuthLib.getAccessToken(),
});

const partners = await client.searchRead('res.partner', [], {
  fields: ['name', 'email'],
  limit: 10,
});
```

The `getAccessToken` callback owns caching and refresh — the client never caches and re-invokes the callback on HTTP 401 to signal a token-refresh.

Both `OdooClient` and `OAuthProxyClient` implement the shared `OdooCrudClient` interface, so application code can program against the abstraction and swap transports with only a constructor change:

```typescript
import type { OdooCrudClient } from '@godoo-dev/client';

async function syncPartners(client: OdooCrudClient) {
  return client.searchRead('res.partner', [], { fields: ['name', 'email'] });
}
```

> Service accessors (`client.mail.*`, `client.modules.*`) and the safety guard live on `OdooClient` only. `OAuthProxyClient` ships with CRUD + raw `call` in v1.

For lower-level control, `BearerJsonRpcTransport` is also exported.

## Tested Examples

Client examples and assertions live in [the package tests](tests). Odoo knowledge belongs to the separate Atlas product; this package does not bundle a knowledge skill.

## Related Packages

- [@godoo-dev/introspection](../introspection) — Schema introspection and code generation
- [@godoo-dev/testcontainers](../testcontainers) — Docker/Odoo test harness

## Bugs & Support

[GitHub Issues](https://github.com/godoo-dev/godoo-ts/issues)

## License

LGPL-3.0 — see [LICENSE](./LICENSE)
