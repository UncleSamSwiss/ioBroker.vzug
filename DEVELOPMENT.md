# Development

The adapter is TypeScript that runs without a build step (see `AGENTS.md`). Node.js 22 and npm come from the Nix dev shell (`flake.nix`, loaded by direnv).

| Command                    | What it does                                                      |
| -------------------------- | ----------------------------------------------------------------- |
| `npm run check`            | Type-checks the code                                              |
| `npm run lint`             | ESLint and Prettier                                               |
| `npm run test:unit`        | Unit tests (`src/**/*.test.ts`, Mocha with ts-node)               |
| `npm test`                 | Unit tests and package tests                                      |
| `npm run test:integration` | Starts a real js-controller with the adapter and a fake Appliance |
| `npm run translate`        | Translates new English texts in `admin/i18n/en.json`              |

Relative imports name the `.ts` file (`import { x } from "./lib/x.ts"`), so they work with ts-node (unit tests), tsx (js-controller) and Node.js type stripping alike.

## Modules

| File                           | Purpose                                                                                                     |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `src/main.ts`                  | Thin adapter shell: reads the config, runs the Appliance manager, forwards state changes, stops on unload   |
| `src/lib/config.ts`            | Adapter config → manager options (intervals in ms, minimums, maximums, setTimeout() limit)                  |
| `src/lib/adapter-port.ts`      | The narrow adapter interface (`AdapterPort`) the Appliance modules use, and `createAdapterPort(adapter)`    |
| `src/lib/appliance-manager.ts` | One Appliance sync per configured Appliance, `info.connection`, routing of state changes                    |
| `src/lib/device-cleanup.ts`    | Matches existing devices to configured Appliances (`native.host`), deletes devices of removed ones          |
| `src/lib/appliance-sync.ts`    | One Appliance: polling schedule, object tree, state values, commands                                        |
| `src/lib/api-version.ts`       | `versionAtLeast()`: API version checks with an explicit policy for unknown versions                         |
| `src/lib/appliance-client.ts`  | HTTP client for one Appliance (`ai`/`hh` commands, reads retried once, typed `ApplianceError`)              |
| `src/lib/digest-auth.ts`       | HTTP digest authentication (MD5, `qop=auth`) for Appliances that require a login                            |
| `src/lib/appliance-objects.ts` | Object definitions per channel (`info`, `status`, …) and the device ID rule                                 |
| `src/lib/program-status.ts`    | Pure derivation of `idle` / `running` / `finished`                                                          |
| `src/lib/dynamic-objects.ts`   | Objects that follow what the Appliance reports: create, update ranges, delete, write and confirm            |
| `src/lib/zones.ts`             | Zones (`zones.<zone>`): one `ZoneHandler` per Zone kind, `ZoneExtension`s for appliance-wide parts          |
| `src/lib/cooling.ts`           | Fridge and freezer Zones, `functions.*` (PartyCooling, `getcmd` modes) and `doors.*`                        |
| `src/lib/hob.ts`               | Hob cooking Zones (power level, pan detection, read-only); `programControlAllowed()` (never for hobs)       |
| `src/lib/oven.ts`              | Oven/steamer Zones: cooking chamber (temperatures, probe, door, light, stop), kitchen timer, warming drawer |
| `src/lib/oven-texts.ts`        | Translated names of the oven, timer and warming drawer objects                                              |
| `src/lib/zone-texts.ts`        | Translated names of the Zone objects                                                                        |
| `src/lib/appliance-info.ts`    | Eco info (`eco.*`), last notification, cloud status, V-ZUG-Home mode and display errors (`info.*`)          |
| `src/lib/texts-info.ts`        | Translated names of the states of `appliance-info.ts`                                                       |
| `src/lib/user-settings.ts`     | User settings tree `settings.<category>.<command>`: read, create/update/delete objects, send changes        |
| `src/lib/confirmed-write.ts`   | Sends a change and acks the Appliance's real value; Standby / V-ZUG-Home mode warning on a refusal (404)    |
| `src/lib/firmware.ts`          | `firmware.*`: versions, update status, check/install commands, firmware poll interval                       |
| `src/lib/texts.ts`             | Translated names of the fixed objects                                                                       |
| `src/lib/discovery.ts`         | Network search: UDP broadcast to port 2047 in each local IPv4 network, collects the answering addresses     |
| `src/lib/appliance-search.ts`  | Message `searchAppliances` of the settings page: search, read model/serial, merge into the table            |
| `src/lib/diagnostics.ts`       | The `diagnostics` message: reads of `DIAGNOSTICS_STEPS`, anonymized answers named like fixture files        |
| `src/lib/program-control.ts`   | Program folders, Program drafts, send/reset/stop and the JSON command (types in `PROGRAM_APPLIANCE_TYPES`)  |
| `src/lib/program-drafts.ts`    | Pure: draft parameters from `getProgram {"id":N}`, valid values, `setProgram` requests by hh API version    |
| `src/lib/program-names.ts`     | Program ID → name (table, else reported name, else "Program <id>")                                          |
| `src/lib/program-table.ts`     | Generated program table of hass-vzug (MIT notice inside), names in all 11 languages                         |
| `src/lib/program-texts.ts`     | Translated names of the program objects and known draft parameters                                          |

`main.ts` answers messages in `onMessage()`/`answerMessage()`: one `case` per command, every message with a callback gets an answer (also unknown commands).

## Tests

The main tests (`src/lib/appliance-manager.test.ts`) drive the Appliance manager the way ioBroker and the Appliance do: a fake Appliance (`test/lib/fake-appliance.ts`, a real `node:http` server) answers from fixture files, and the manager writes into the mocked adapter of `@iobroker/testing`, wrapped by `test/lib/test-adapter.ts`. The wrapper adds what the mock lacks (recursive `delObjectAsync`) and uses manual timers: a test sees the scheduled poll delays (`pendingTimers()`) and runs them itself (`fireTimers()`).

`test/integration.js` starts the adapter in a real js-controller, configured to a fake Appliance on `127.0.0.1:<random port>`.

### Fixtures

```
test/fixtures/<appliance>/          one folder per Appliance, e.g. adorawash-v4000
    <scenario>/                     one folder per scenario, e.g. running, finished, idle, standby
        scenario.json               optional, see below
        <component>_<command>[_<value>_].json
```

- A fixture file holds exactly the body the Appliance sends (JSON or plain text). Its name is `<component>_<command>` plus, for requests with a value, `_<value>_` with every character except `A-Z`, `a-z`, `0-9` replaced by `_` (`fixtureFileName()` in the fake). Examples: `ai_getDeviceStatus.json`, `hh_getCommand_spinningXat_.json`, `hh_getProgram___id__3000__.json` for `getProgram` with `{"id":3000}`.
- A body `{"error":{"code":404}}` is answered with HTTP 404, `{"error":{"code":503.01}}` with HTTP 503, other `{"error":…}` bodies with HTTP 400, everything else with 200. A missing file is answered with 404 `{"error":{"code":404}}`, like an unknown command.
- `scenario.json`:
    - `"extends": "<scenario>"`: answers that the folder doesn't have come from that scenario (chains are allowed). A scenario folder therefore only holds the files that differ.
    - `"writes": "accept" | "refuse" | "ignore"`: how writes (`set*`, `do*`, `checkUpdate`) without their own file are answered: `accept` (default) with 200 and an empty body, `refuse` with 404 (Standby), `ignore` with 200 but without changing anything. A write with its own fixture file gets that file. After an accepted `set<command>` with a value, `getCommand <command>` reports that value (like a changed User setting).
    - `"flaky": true`: every read fails once with `{"error":{"code":400.03}}` before it succeeds.
    - `"unavailable": ["hh"]`: every request to these components (reads and writes) is answered with HTTP 503 `{"error":{"code":503.01,"message":"HHG temporarily unavailable."}}`, like `hh` while a firmware update is installed.
- Accepted writes change later reads until the scenario changes: `setcmd<Name>` makes `getcmd<Name>` answer the value; `setProgram` with `{"zone":…}` sets `set` (and, except for `temp`, `act`) of those keys in that Zone's `getProgram` entry.
- In a test: `new FakeAppliance(dir, "running")`, `await fake.start()`, `fake.host` (`127.0.0.1:<port>` for the config), `fake.setScenario("idle")`, `fake.failNext("ai", "getDeviceStatus")`, `fake.stop()` (unreachable), `fake.requests` / `fake.writes`, `fake.delayMs`, `fake.maxConcurrentRequests`, `fake.requireLogin(username, password)` (digest login from now on; `fake.rejectedLogins` counts the 401 answers).
- The network search is tested with `test/lib/fake-udp-responder.ts`, a UDP socket on `127.0.0.1` that answers the search request like an Appliance (`responder.answer = undefined` for silence).

The password column of the Appliance table is encrypted by admin (`encryptedAttributes` of the table, `appliances` is in `protectedNative`); `main.ts` decrypts it with `this.decrypt()` through `managerOptionsFromConfig()`. In the integration test, encrypt it with `harness.encryptValue()`.

To add an Appliance, record its answers into a new folder with the naming above: the `answers` of a diagnostics report use the same names, so each entry can be written to a file as it is (text answers like `ai_getMacAddress.json` as plain text). Diagnostics already replace serial number, MAC address and device UUID with fake values (`00000 000000`, `00:00:00:00:00:00`, `0000000`); check that before you commit, and replace them by hand in other recordings: fixtures must never contain real identifiers.

A new read command (e.g. for Zones) goes into `DIAGNOSTICS_STEPS` in `src/lib/diagnostics.ts`: fixed reads into the first step, reads that depend on earlier answers (like `getCommand` per User setting) into a step of their own. Never add a write there.

`adorawash-v4000` was recorded from a real AdoraWash V4000 (serial `12345 678901`, MAC `FC:1B:FF:00:00:01` and UUID `1000001` are fake): `running` (complete), `finished`, `idle`, `awake` (switched on, idle), `standby` (display off: writes refused) and `flaky`. `second-idle` is made up from `idle`: a second AdoraWash V4000 with the fake serial `12345 678902` (UUID `1000002`), for tests with several Appliances. These scenarios are made up from `running` and not recorded: `eco-zero` (`getEcoInfo` answers only zeros), `eco-months` (with `lastMonth`/`lastYear`, the format of the integration's CombairSteamer fixture), `display-errors` (`displayedErrors` `E12`, `E36`; codes are invented) and `no-extras` (eco, notifications, cloud, V-ZUG-Home mode and `hh getDeviceStatus` refused). Made up from the recorded answers for the User settings (not recorded): `display-only` (Standby with V-ZUG-Home mode 1), `ignores-writes` (writes accepted, values unchanged) and `settings-changed` (User settings after a firmware update: a category, a setting and options removed, a setting added). Also made up (see `note` in their `scenario.json`): `update-available` (idle, HHG update offered), `update-blocked` (running, update offered but not possible) and `updating` (HHG update downloading).

`hass-vzug/combicooler-v4000` comes from the Home Assistant integration (MIT, `test/fixtures/hass-vzug/LICENSE`) and was made up there, not recorded: `default`, `standby`, `illumination` (wine cooler light) and `nofreezer`. See its `README.md`.

`hass-vzug/adorawash-v6000` is converted from the Home Assistant integration's fixture (MIT, `test/fixtures/hass-vzug/LICENSE`): `idle` is recorded (no OptiDos), `optidos`, `optidos-hh112` and `optidos-standby` are made up for OptiDos before and from hh API 1.12. See its `README.md`.

`hass-vzug/cooktop-v4000` is a hob made up from the hob data of the Home Assistant integration's tests (no recording exists): `default` (Zone `1` on with a pan, Zone `2` off) and `off`. See its `README.md`.

`hass-vzug/adora-slq` (washer) and `hass-vzug/adora-tslq-wp` (heat-pump dryer) are converted from the Home Assistant integration's recordings (MIT, `test/fixtures/hass-vzug/LICENSE`) of Appliances with an old hh API (no `getDeviceInfo`, `getProgram`, `getZHMode`): `idle` only. They test that `readMeta()` falls back to `ai getDeviceStatus` and `ai getModelDescription`, and that a dryer gets status and User settings but no program controls (`src/lib/old-api.test.ts`). See their `README.md`.

`hass-vzug/combairsteamer-v6000` is the Home Assistant integration's recording of an idle CombairSteamer V6000 (Zones `cookingChamber1`, `countdown1`, `warmingDrawer1`), with made-up per-program answers and the made-up scenarios `running`, `selected`, `ringing` and `standby` (from the integration's oven tests) and `hh-1.4` (hh API 1.4.0: the warming drawer has no duration and no start). See its `README.md`. Ovens send their Programs to the first cooking chamber (`programZone` of `ProgramControl`); every Zone that runs programs except hob Zones gets its own `stop`.

`adoradish-v4000/idle` was recorded from a real AdoraDish V4000 (idle, hh API 1.8.0, 8 programs with their `getProgram {"id":N}` answers; serial `00000 000000`, MAC `00:00:00:00:00:00` and UUID `0000000` are anonymized). No write answers were recorded, so `setProgram` is answered by the fake's write policy. `selected` was recorded from the same Appliance with Eco (50) sent and waiting to be started (`Inactive: "false"`, program status `selected`). Seen on that Appliance but not stored as files: it answers `setProgram` with HTTP 403 `{"error":{"code":403.02}}` while its display is off (door closed) and when `optiStart` comes without a start delay, and it clears a selected program by itself after about 30 s. The answer `true` to `ai doHHGUpdate` and the scenarios `update-download` (download at 49 %), `update-install` (installation at 50 %, every `hh` request answers HTTP 503 `503.01`) and `update-done` (idle after the update, new `hh getFWVersion`, `isSynced: false`) were recorded during a real HHG update of the same Appliance; between `update-install` and `update-done` it did not answer at all for about 30 s while it restarted (`fake.stop()` in the tests, `src/lib/firmware-update.test.ts`).

`hass-vzug/` holds fixtures converted from the Home Assistant integration (MIT, `LICENSE` next to them); `hass-vzug/README.md` lists which answers are made up. `hass-vzug/adoradish-v6000`: `idle` (with a `getProgram {"id":N}` answer per program), `selected` (Eco selected), `running` (Eco running), `shorter-delay` (Eco with a smaller start delay range).

`src/lib/program-table.ts` was generated once from hass-vzug's `custom_components/vzug/programs.json` (ID → key) and `translations/{en,de,fr}.json` (`entity.select.program_select.state`); ru, pt, nl and part of it were filled with `translate-adapter translate --base <en.json>` (its online translator stops on rate limits), the rest of it, es, pl, uk and zh-cn were translated by hand, and all languages were checked for English leftovers (names that stay the same are product or dish names). To update it, repeat these steps and keep the license header.
