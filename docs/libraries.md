# TypeScript library targets

godoo-ts and godoo-py provide the same useful Odoo capabilities through idiomatic
TypeScript and Python APIs. Parity means equivalent outcomes with explicit
exceptions; it does not require matching method names or implementation designs.
These are targets, not a current release matrix. This repository owns the TS
contract; [godoo-py](https://github.com/godoo-dev/godoo-py) owns Python behavior.
See the [public family orientation](https://github.com/godoo-dev/.github/blob/main/profile/README.md)
for sibling boundaries. These targets were retained from the library target
reviewed on 27 October 2026; dated verification below remains reported evidence,
not a fresh test or registry receipt.

## Supported Odoo baseline

Odoo 18 is the default and required first test target. Odoo 17 is no longer an
active support or integration-test target. Verify later majors after the Odoo 18
suite passes, retaining version-specific results and explicit unsupported behavior.
Disposable Odoo/PostgreSQL integration tests exercise real server behavior;
they do not establish customer-instance or business acceptance.

## Client

- Read and save whole documents with ordered relation commands. Use the live
  schema for optional preflight checks. See [Documents](../packages/client/README.md#documents).
- Authenticate and execute supported Odoo RPC operations with clear transport and
  structured failure behavior.
- Offer ergonomic record operations, domains, context, pagination and relations.
- Support instance-specific typing without losing access to dynamic/custom models.
- Make permission limits and unsupported operations visible to callers.

## Chatter body formats

`postInternalNote` and `postOpenMessage` always send `body_is_html: true`.
They trim the body, reject blank input and wrap text that does not start with
`<` in a paragraph. They do not escape the input or convert Markdown.

The proposed `bodyIsHtml` option would default to `true` for compatibility.
Setting it to `false` would request literal text. The current client has no
such option.

<!-- atlas: mail/chatter-html-body -->

On Odoo 18, HTML handling depends on the caller. For an internal user, Odoo
can keep safe markup while stripping event handlers. A portal user's markup
can appear as escaped text even with the HTML flag set.

<!-- atlas: mail/chatter-mention-attributes -->

A mention link in an internal user's HTML post keeps `href`,
`class="o_mail_redirect"`, `data-oe-model`, `data-oe-id`, `target` and
`data-oe-protected`. Odoo 18 removes `contenteditable` and data attributes it
does not list.

For `body_format` on `mail_log_note` and `mail_post_message`, see
[godoo-mcp-server's chatter body formats](https://github.com/godoo-dev/godoo-mcp-server/blob/main/docs/api.md#chatter-body-format).

## Module prerequisites and lifecycle

<!-- atlas: reference/version-detection -->

Use `getServerInfo()` to read the server version before authentication.
Use `modules.inspectPrerequisites(names, { context })` or the standalone
`inspectModulePrerequisites` to inspect addon dependencies without refreshing
the catalog. If dependency access is denied, the client retains readable
module states and reports incomplete results. Inspection cannot establish
catalog freshness, addon source availability or external prerequisites.

Explicit installs and upgrades check module identities and the installed
state of the full dependency chain. Compare `catalogRevision` after each
attempt, including failures, to decide when to invalidate cached metadata.
See [Module Management](../packages/client/README.md#module-management) for
accepted responses, retry limits and the separate uninstall contract.

## Introspection

- Discover model and field metadata from the actual instance.
- Generate useful language-native types/models, including selection and relation
  information, through a practical developer workflow.
- Make cache freshness and explicit refresh behavior clear. After addon changes,
  invalidate metadata and re-introspect before validating or planning resources.
  Existing TS `clearCache`/`clearModelCache` can support that integration.

## Testcontainers

- Start disposable Odoo/Postgres environments, wait for readiness, install selected
  modules and clean up resources reliably.
- Support custom addons, configuration and reusable snapshots with explicit
  invalidation/restore semantics.
- Provide a composable test harness and a practical way to seed test data/state.

Keep ordinary data conveniences in testcontainers. For declarative state, call
[Stateman's fixture/seeding interface](https://github.com/godoo-dev/godoo-stateman/blob/develop/docs/fixtures.md) after
readiness; testcontainers does not depend on Stateman. Bounded rendered desired
state replaces an earlier live snapshot smoke path. Python callers
use the installed CLI with JSON files and checked subprocess status; no second
engine or cross-language testcontainer parity is implied. Testcontainer startup
and cleanup retain their existing owner and API.

The owning libraries document their APIs, supported Odoo versions, accepted
divergences and verified behavior. Current source, package contents and execution
results are separate evidence; this page makes no blanket parity or release claim.
