# @godoo-dev/client

## 0.13.3

### Patch Changes

- [`6b35623`](https://github.com/godoo-dev/godoo-ts/commit/6b356235b29577d48bfc41e0b778933205db8c79) Thanks [@marcfargas](https://github.com/marcfargas)! - `authenticate()` now throws `OdooAuthError` only when Odoo refuses the login. Other errors that Odoo reports during sign-in, such as a database outage or a wrong database name, keep their own `OdooRpcError` class, `code` and `data`.

## 0.13.2

### Patch Changes

- [`9b77248`](https://github.com/godoo-dev/godoo-ts/commit/9b77248996d236551679bb41da2c06fbaeb4b3d3) Thanks [@marcfargas](https://github.com/marcfargas)! - Preserve `OdooNetworkError` and `OdooProtocolError` during sign-in so callers can distinguish connection and protocol failures from a rejected login.

## 0.13.1

### Patch Changes

- [`4e24a38`](https://github.com/godoo-dev/godoo-ts/commit/4e24a3886966ae37164e98a305f255643fd4cfb2) Thanks [@marcfargas](https://github.com/marcfargas)! - Restore browser and Worker bundling for imports from `@godoo-dev/client` by removing the RPC error classifier's dependency on `node:util`.

## 0.13.0

### Minor Changes

- [`ee73a8f`](https://github.com/godoo-dev/godoo-ts/commit/ee73a8fd0ba5d1f859f0bd6b3c861fbe781cfa6e) Thanks [@marcfargas](https://github.com/marcfargas)! - Use `classifyOdooRpcError` from the Node entry point to recognize RPC errors across isolated module loaders and duplicate client copies.

## 0.12.0

### Minor Changes

- [`6180d77`](https://github.com/godoo-dev/godoo-ts/commit/6180d77286e5d34ea945d1907625403c1d29732a) Thanks [@marcfargas](https://github.com/marcfargas)! - Fix the payment date in `accounting.calculateDaysToPay()`. It took the latest date in the invoice's full reconciliation, which could belong to another invoice settled by the same payment or to the exchange-difference entry booked with it. It now uses the entries matched with the invoice itself. An invoice that is settled without a `full_reconcile_id` now gets a result instead of `null`, so `reconcileId` is typed `number | null`. An invoice with an open instalment now returns `null`. Vendor bills are counted from their invoice date instead of their accounting date.

- [`6180d77`](https://github.com/godoo-dev/godoo-ts/commit/6180d77286e5d34ea945d1907625403c1d29732a) Thanks [@marcfargas](https://github.com/marcfargas)! - Support Odoo 19 properties that were never set. Odoo 19 returns them without a `value`, which made `propertiesToWriteFormat()`, `client.properties.updateSafely()`, `updateSafelyBatch()`, `getCurrentWriteFormat()` and property bindings throw. The write format now uses `[]` for tags and many2many and `false` for every other type. Bindings read them as `[]` for tags and many2many and `null` for every other type, including boolean. `value` is now optional in the property read types.

  Property bindings now clear integer and float properties with `null` instead of `false` when patching. Odoo 19 ignored the `false` when the stored value was `0`, although the write was acknowledged.

### Patch Changes

- [`6180d77`](https://github.com/godoo-dev/godoo-ts/commit/6180d77286e5d34ea945d1907625403c1d29732a) Thanks [@marcfargas](https://github.com/marcfargas)! - Fix two CDC results on Odoo 18. Changes to `many2many` fields now carry the display names Odoo stores; they used to resolve to `null`. `cdc.check()` reads `is_mail_thread` from `ir.model`, so `isMailThread` is no longer `true` for models that only have a `message_ids` field, such as `res.users` and `fetchmail.server`.

## 0.11.2

### Patch Changes

- [`a3a5db1`](https://github.com/godoo-dev/godoo-ts/commit/a3a5db17324475e27f926425ff5e3cdf945336f2) Thanks [@marcfargas](https://github.com/marcfargas)! - Return `null` when Odoo omits the JSON-RPC `result` because the called method returned `None`. The client used to throw `OdooProtocolError` although the call had succeeded. Error responses and malformed envelopes still throw.

## 0.11.1

### Patch Changes

- Clarify chatter formatting, module operations and Odoo behavior in the README and doc comments. No behavior changes.

## 0.11.0

### Minor Changes

- [#54](https://github.com/godoo-dev/godoo-ts/pull/54) [`e03b034`](https://github.com/godoo-dev/godoo-ts/commit/e03b034a3a1e198b88bc5abee49603bf987c8f89) Thanks [@godoo-hq-export](https://github.com/apps/godoo-hq-export)! - Read, search and save Odoo documents with nested relations. Inspect the live schema and optionally validate field names and relation commands before saving.

## 0.10.0

### Minor Changes

- [#52](https://github.com/godoo-dev/godoo-ts/pull/52) [`989a6b5`](https://github.com/godoo-dev/godoo-ts/commit/989a6b593b1210297f73269ae431993d50be42b3) Thanks [@godoo-hq-export](https://github.com/apps/godoo-hq-export)! - Add pure offline `formatRecordUrl(baseUrl, model, resId)` helper exported from root and `@godoo-dev/client/portable`, registered in `HELPER_EFFECTS` (`effects: [], rpc: 'none'`), and delegate `getRecordUrl` to it.

## 0.9.0

### Minor Changes

- Allow direct Odoo clients to use a custom fetch implementation for JSON-RPC requests.

- Add a credential-free native bound client, portable introspection and formatter entrypoints, and versioned host-consumable effect declarations and progressive SDK reference exports.

## 0.8.0

### Minor Changes

- [#22](https://github.com/godoo-dev/godoo-ts/pull/22) [`9bdb8c4`](https://github.com/godoo-dev/godoo-ts/commit/9bdb8c4c2f6a3728f1a2b96123e045787ce09e32) Thanks [@marcfargas](https://github.com/marcfargas)! - Add creation to parent-scoped property bindings. Create records with typed property
  and option aliases, scoped parent/context, and fresh definition validation in one
  create RPC without adding retries.

- [#17](https://github.com/godoo-dev/godoo-ts/pull/17) [`ac50f9b`](https://github.com/godoo-dev/godoo-ts/commit/ac50f9b8076d8f5cfd02b021645b9e8dbd72a031) Thanks [@marcfargas](https://github.com/marcfargas)! - Add parent-scoped property discovery, typed alias bindings, normalized reads and
  validated merge patches with bounded batch concurrency and per-record write
  receipts. Distinguish malformed RPC responses from explicit server rejections.

### Patch Changes

- [#16](https://github.com/godoo-dev/godoo-ts/pull/16) [`e7156c2`](https://github.com/godoo-dev/godoo-ts/commit/e7156c273e000f5d32ddaf9f786f222d2c512c30) Thanks [@marcfargas](https://github.com/marcfargas)! - Normalize properties relation display tuples to IDs before dictionary writes, preserving supported server-returned values during single and batch updates. Correct raw read and unset value types, omit separators, and reject malformed reads before launching batch writes. Read/merge/write remains non-atomic and cannot preserve hidden stored keys.

## 0.7.0

### Minor Changes

- [#4](https://github.com/godoo-dev/godoo-ts/pull/4) [`eb727b4`](https://github.com/godoo-dev/godoo-ts/commit/eb727b4804e9b3c563a7ff232b494222fdca3aa4) Thanks [@marcfargas](https://github.com/marcfargas)! - Add read-only registered addon prerequisite inspection through the shared CRUD
  contract, including OAuthProxyClient, and server-reported version facts on
  OdooClient and JsonRpcTransport. Preserve readable addon state when dependency
  metadata access is denied, with explicit incomplete-closure diagnostics.

### Patch Changes

- [#4](https://github.com/godoo-dev/godoo-ts/pull/4) [`3f6875b`](https://github.com/godoo-dev/godoo-ts/commit/3f6875b36bd8237251644669fa7dbe54934d9804) Thanks [@marcfargas](https://github.com/marcfargas)! - Recognize Odoo 18's exact `/odoo` self-redirect as module lifecycle completion,
  alongside Odoo 17's `/web`. Keep refusal validation, installed dependency closure
  and module identity checks unchanged; reject other URL paths and targets.

- [#4](https://github.com/godoo-dev/godoo-ts/pull/4) [`c970aff`](https://github.com/godoo-dev/godoo-ts/commit/c970aff0cb6de7e778ef644f319c78055800ecb6) Thanks [@marcfargas](https://github.com/marcfargas)! - Repair strict record/error handling and generated TypeScript, default disposable
  provisioning to Odoo18, and bind owned test services to loopback with checked cleanup.

- [#4](https://github.com/godoo-dev/godoo-ts/pull/4) [`ed49f65`](https://github.com/godoo-dev/godoo-ts/commit/ed49f65b750efe1014870f4b0ff932853e52ad3d) Thanks [@marcfargas](https://github.com/marcfargas)! - Verify explicit module installation/upgrade prerequisite closure and installed
  postconditions. Preserve compatible ModuleInfo results while exposing lifecycle
  results and conservative schema invalidation; retry only bounded, classified Odoo
  17 cron-lock contention. Keep dependency inspection read-only and dependency
  installation with Odoo.

## 0.6.1

### Patch Changes

- [#1](https://github.com/godoo-dev/godoo-ts/pull/1) [`78af887`](https://github.com/godoo-dev/godoo-ts/commit/78af887ff78bfbebfd2d019199619795640ae40d) Thanks [@marcfargas](https://github.com/marcfargas)! - Renamed from `@marcfargas/odoo-client`. Migrate by replacing `@marcfargas/odoo-client` with `@godoo-dev/client` in your `package.json`.
