# @godoo-dev/testcontainers

## 1.1.8

### Patch Changes

- Updated dependencies [[`6b35623`](https://github.com/godoo-dev/godoo-ts/commit/6b356235b29577d48bfc41e0b778933205db8c79)]:
  - @godoo-dev/client@0.13.3

## 1.1.7

### Patch Changes

- Updated dependencies [[`9b77248`](https://github.com/godoo-dev/godoo-ts/commit/9b77248996d236551679bb41da2c06fbaeb4b3d3)]:
  - @godoo-dev/client@0.13.2

## 1.1.6

### Patch Changes

- Updated dependencies [[`4e24a38`](https://github.com/godoo-dev/godoo-ts/commit/4e24a3886966ae37164e98a305f255643fd4cfb2)]:
  - @godoo-dev/client@0.13.1

## 1.1.5

### Patch Changes

- Updated dependencies [[`ee73a8f`](https://github.com/godoo-dev/godoo-ts/commit/ee73a8fd0ba5d1f859f0bd6b3c861fbe781cfa6e)]:
  - @godoo-dev/client@0.13.0

## 1.1.4

### Patch Changes

- [`ca4ec57`](https://github.com/godoo-dev/godoo-ts/commit/ca4ec57ebea42c2c90e131943b3b4a4b36164262) Thanks [@marcfargas](https://github.com/marcfargas)! - `startOdoo()` installs all requested modules in one Odoo operation instead of one per module, so Odoo rebuilds its registry once. If that operation fails, it installs the modules one at a time as before.

- [`d68ece4`](https://github.com/godoo-dev/godoo-ts/commit/d68ece475f39f1d3da3b4bb908f639b0e5e7161b) Thanks [@marcfargas](https://github.com/marcfargas)! - Detect `res.users` group membership field (`group_ids` on Odoo 19+, `groups_id` on Odoo 17–18) via `fields_get` in `provisionUsers()` instead of hardcoding `groups_id`.
- Updated dependencies [[`6180d77`](https://github.com/godoo-dev/godoo-ts/commit/6180d77286e5d34ea945d1907625403c1d29732a), [`6180d77`](https://github.com/godoo-dev/godoo-ts/commit/6180d77286e5d34ea945d1907625403c1d29732a), [`6180d77`](https://github.com/godoo-dev/godoo-ts/commit/6180d77286e5d34ea945d1907625403c1d29732a)]:
  - @godoo-dev/client@0.12.0

## 1.1.3

### Patch Changes

- Updated dependencies [[`a3a5db1`](https://github.com/godoo-dev/godoo-ts/commit/a3a5db17324475e27f926425ff5e3cdf945336f2)]:
  - @godoo-dev/client@0.11.2

## 1.1.2

### Patch Changes

- [`dea1009`](https://github.com/godoo-dev/godoo-ts/commit/dea10098b52db69ee9dd0b5a7eb8d5cf5d6aff96) Thanks [@marcfargas](https://github.com/marcfargas)! - Start the disposable Postgres with `fsync`, `synchronous_commit` and `full_page_writes` off, so cold starts survive slow disks. Report it ready only once it accepts TCP connections, not while the image is still initialising it.
- Updated dependencies []:
  - @godoo-dev/client@0.11.1

## 1.1.1

### Patch Changes

- Updated dependencies [[`e03b034`](https://github.com/godoo-dev/godoo-ts/commit/e03b034a3a1e198b88bc5abee49603bf987c8f89)]:
  - @godoo-dev/client@0.11.0

## 1.1.0

### Minor Changes

- [#51](https://github.com/godoo-dev/godoo-ts/pull/51) [`cd87e90`](https://github.com/godoo-dev/godoo-ts/commit/cd87e903901deac12a7dd96088c153b7f59b694a) Thanks [@godoo-hq-export](https://github.com/apps/godoo-hq-export)! - Add verified database and filestore checkpoints: `captureCheckpoint`, `restoreCheckpoint` and `startOdoo({ fromCheckpoint })`.

### Patch Changes

- Updated dependencies [[`989a6b5`](https://github.com/godoo-dev/godoo-ts/commit/989a6b593b1210297f73269ae431993d50be42b3)]:
  - @godoo-dev/client@0.10.0

## 1.0.1

### Patch Changes

- Read the default Postgres image from the shipped `postgres.Dockerfile` where Dockerfile-aware update tools can find it. The image is unchanged (`postgres:15-alpine`).
- Updated dependencies:
  - @godoo-dev/client@0.9.0

## 1.0.0

### Major Changes

- Update the published client dependency and peer dependency to `@godoo-dev/client@0.8.0`. Changesets assigns this major version for the client minor peer update; this release introduces no separate testcontainers runtime API change.

### Patch Changes

- Updated dependencies [[`9bdb8c4`](https://github.com/godoo-dev/godoo-ts/commit/9bdb8c4c2f6a3728f1a2b96123e045787ce09e32), [`ac50f9b`](https://github.com/godoo-dev/godoo-ts/commit/ac50f9b8076d8f5cfd02b021645b9e8dbd72a031), [`e7156c2`](https://github.com/godoo-dev/godoo-ts/commit/e7156c273e000f5d32ddaf9f786f222d2c512c30)]:
  - @godoo-dev/client@0.8.0

## 0.2.0

### Patch Changes

- [#4](https://github.com/godoo-dev/godoo-ts/pull/4) [`c970aff`](https://github.com/godoo-dev/godoo-ts/commit/c970aff0cb6de7e778ef644f319c78055800ecb6) Thanks [@marcfargas](https://github.com/marcfargas)! - Repair strict record/error handling and generated TypeScript, default disposable
  provisioning to Odoo18, and bind owned test services to loopback with checked cleanup.
- Updated dependencies [[`3f6875b`](https://github.com/godoo-dev/godoo-ts/commit/3f6875b36bd8237251644669fa7dbe54934d9804), [`eb727b4`](https://github.com/godoo-dev/godoo-ts/commit/eb727b4804e9b3c563a7ff232b494222fdca3aa4), [`c970aff`](https://github.com/godoo-dev/godoo-ts/commit/c970aff0cb6de7e778ef644f319c78055800ecb6), [`ed49f65`](https://github.com/godoo-dev/godoo-ts/commit/ed49f65b750efe1014870f4b0ff932853e52ad3d)]:
  - @godoo-dev/client@0.7.0

## 0.1.6

### Patch Changes

- [#1](https://github.com/godoo-dev/godoo-ts/pull/1) [`78af887`](https://github.com/godoo-dev/godoo-ts/commit/78af887ff78bfbebfd2d019199619795640ae40d) Thanks [@marcfargas](https://github.com/marcfargas)! - Renamed from `@marcfargas/odoo-testcontainers`. Migrate by replacing `@marcfargas/odoo-testcontainers` with `@godoo-dev/testcontainers` in your `package.json`.

- Updated dependencies [[`78af887`](https://github.com/godoo-dev/godoo-ts/commit/78af887ff78bfbebfd2d019199619795640ae40d)]:
  - @godoo-dev/client@0.6.1
