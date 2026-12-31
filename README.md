![Logo](admin/vzug.png)

# ioBroker.vzug

[![NPM version](https://img.shields.io/npm/v/iobroker.vzug.svg)](https://www.npmjs.com/package/iobroker.vzug)
[![Downloads](https://img.shields.io/npm/dm/iobroker.vzug.svg)](https://www.npmjs.com/package/iobroker.vzug)
![Number of Installations](https://iobroker.live/badges/vzug-installed.svg)
![Current version in stable repository](https://iobroker.live/badges/vzug-stable.svg)

[![NPM](https://nodei.co/npm/iobroker.vzug.png?downloads=true)](https://nodei.co/npm/iobroker.vzug/)

**Tests:** ![Test and Release](https://github.com/UncleSamSwiss/ioBroker.vzug/workflows/Test%20and%20Release/badge.svg)

## vzug adapter for ioBroker

Connects [V-ZUG](https://www.vzug.com) household appliances on your local network to ioBroker. The adapter talks directly to the appliances over their local HTTP interface; no cloud account is needed. It is modelled on the Home Assistant integration [hass-vzug](https://github.com/siku2/hass-vzug).

Tested with an AdoraWash V4000 and an AdoraDish V4000. Other V-ZUG appliances that the V-ZUG app can reach on the local network (washers, dryers, dishwashers, ovens, steamers, hobs, fridges) should work as well; please report problems in a GitHub issue.

The adapter needs js-controller 8.0.2 or newer.

V-ZUG is a trademark of V-ZUG AG. This adapter is not made, endorsed or supported by V-ZUG.

## Configuration

### Appliances

Add one row per appliance with its **IP address or host name**, for example `192.168.1.20`. You can add a port (`192.168.1.20:8080`) if the appliance is reached through a proxy. Give the appliance a fixed IP address in your router so that it doesn't change.

One instance handles any number of appliances; each one is polled on its own, so a slow or switched-off appliance doesn't delay the others. When you remove a row, the adapter deletes that appliance's device and all its states at the next start. The device of an appliance that is only switched off is kept, with its last values.

If the appliance requires a login, also enter its **username** and **password**; leave both empty otherwise. The adapter logs in with HTTP digest authentication, and the password is stored encrypted. If the appliance rejects the login, the adapter logs an error once ("check username and password") and shows the appliance as not reachable until the login works. Logging in has been built from the Home Assistant V-ZUG integration and not yet tested with a real appliance that requires a login: if you own one, please report whether it works in a [GitHub issue](https://github.com/UncleSamSwiss/ioBroker.vzug/issues).

**Remote start allowed** (off by default) lets ioBroker start programs on this appliance without anyone at it; read [Remote start](#remote-start) and its safety note before you check it.

#### Network search

Instead of typing the addresses, click **Search the network**. The adapter sends the V-ZUG search request (a UDP broadcast to port 2047) into every local IPv4 network of the ioBroker host and collects the answers for 3 seconds. Every appliance that answers is added to the table with its IP address; the column **Found appliance** shows its model and serial number (empty if the appliance requires a login). Appliances that are already in the table are not added twice, they only get the column filled in. A message tells you how many appliances were found, how many of them are new and which ones were already in the table. Save the settings to keep the new rows, and enter the login where an appliance needs one.

The search only finds appliances in the same network as the ioBroker host (broadcasts don't pass routers, and in Docker only with host networking). If nothing is found, add the appliances by IP address. The search request is taken from the Home Assistant V-ZUG integration; if it doesn't find your appliance, please report it in a [GitHub issue](https://github.com/UncleSamSwiss/ioBroker.vzug/issues).

### Diagnostics

If your appliance isn't supported yet or the adapter shows wrong values, press **Diagnostics** in its row of the appliance table (save the settings first, so the adapter knows the login). The adapter asks the appliance for everything it can read (device, firmware, updates, cloud, notifications, user settings, programs, V-ZUG-Home mode, eco info) and shows the raw answers in a dialog with a copy button. Paste them into a [GitHub issue](https://github.com/UncleSamSwiss/ioBroker.vzug/issues) together with a description of the problem.

The diagnostics only read from the appliance; they never change anything. Serial number, MAC address and device UUID are replaced with fake values (also inside texts), the appliance's own name, its IP address and your username and password with `**REDACTED**`. Still have a look before you post them.

### Polling intervals

| Setting         | Default    | Minimum    | Maximum               | Used when                                 |
| --------------- | ---------- | ---------- | --------------------- | ----------------------------------------- |
| Program running | 30 seconds | 10 seconds | 3600 seconds (1 hour) | a program is running or finished          |
| Idle            | 60 seconds | 10 seconds | 3600 seconds (1 hour) | no program is running                     |
| Unreachable     | 5 minutes  | 1 minute   | 1440 minutes (1 day)  | the appliance didn't answer the last time |
| User settings   | 60 minutes | 5 minutes  | 1440 minutes (1 day)  | reading the user settings                 |
| Firmware        | 6 hours    | 1 hour     | 168 hours (1 week)    | checking the firmware and its updates     |

A value outside these limits is raised to the minimum or reduced to the maximum.

The next poll starts only after the current one has finished, so polls never overlap. A request that fails is retried once before the appliance counts as unreachable.

## States

Each appliance is a device named after its model (e.g. "AdoraWash V4000"). Its ID is the serial number with spaces replaced by `_`, e.g. `vzug.0.12345_678901`, so it doesn't change when you rename anything. Admin shows the device as connected or not from its `info.reachable` state.

| State                       | Type    | Description                                                                                   |
| --------------------------- | ------- | --------------------------------------------------------------------------------------------- |
| `info.model`                | string  | Model, e.g. `AdoraWash V4000`                                                                 |
| `info.type`                 | string  | Appliance type code, e.g. `WA` (washer), `GS` (dishwasher)                                    |
| `info.serial`               | string  | Serial number                                                                                 |
| `info.articleNumber`        | string  | Article number                                                                                |
| `info.reachable`            | boolean | Whether the appliance answered the last poll                                                  |
| `info.unreachable`          | boolean | The inverse of `info.reachable`: `true` when the appliance didn't answer the last poll        |
| `info.refresh`              | button  | Reads all values from the appliance now                                                       |
| `info.lastNotification`     | string  | Text of the last push notification, e.g. "Program 40°C finished – energy 0.9 kWh, water 70 ℓ" |
| `info.lastNotificationTime` | number  | Time of the last push notification (timestamp in ms)                                          |
| `info.cloudStatus`          | string  | Connection to the V-ZUG cloud, e.g. `connected`, or `disabled`                                |
| `info.vzugHomeMode`         | number  | V-ZUG-Home mode: `0` off, `1` display only, `2` operate and display                           |
| `info.errors`               | string  | Errors shown on the appliance's display, separated by commas; empty without errors            |
| `info.problem`              | boolean | `true` while the display shows an error                                                       |
| `status.program`            | string  | Name of the running program, empty when idle                                                  |
| `status.statusText`         | string  | Status text of the appliance, e.g. "Final spin"                                               |
| `status.state`              | string  | `idle`, `running` or `finished`                                                               |
| `status.endTime`            | number  | End time of the running program (timestamp in ms), `null` when idle                           |
| `status.remaining`          | number  | Remaining time in minutes, `null` when idle                                                   |
| `status.addWash`            | boolean | Washers: whether laundry can still be added                                                   |
| `status.hygiene`            | boolean | Washers: whether the hygiene option is active                                                 |
| `eco.waterTotal`            | number  | Water used in total (l)                                                                       |
| `eco.waterAverage`          | number  | Average water per program (l)                                                                 |
| `eco.waterProgram`          | number  | Water of the last program (l)                                                                 |
| `eco.energyTotal`           | number  | Energy used in total (kWh)                                                                    |
| `eco.energyAverage`         | number  | Average energy per program (kWh)                                                              |
| `eco.energyProgram`         | number  | Energy of the last program (kWh)                                                              |
| `eco.energyLastMonth`       | number  | Energy of the last month (kWh), only where the appliance reports it                           |
| `eco.energyLastYear`        | number  | Energy of the last year (kWh), only where the appliance reports it                            |

`status.state` changes to `finished` when the remaining time reaches zero, even though the appliance still reports the program (for example while a washer loosens the laundry until the door is opened). Use it in scripts to get notified when a program is done. A program that was only sent to the appliance and waits to be started is not running: `status.state` stays `idle`, and `status.selectedProgram` shows it.

`info.connection` of the instance is `true` only while every configured appliance is reachable. An unreachable appliance keeps its last values; the problem is logged once (not on every poll), and the reconnection is logged as info.

The `eco.*` states are created for the values the appliance reports (a dishwasher or oven may report only energy). The appliance updates its totals when a program ends; the adapter writes them whenever they change, so you can chart them with a history adapter. An answer with only zeros, which some appliances send now and then, is ignored.

### User settings

Every setting of the appliance's own settings menu is a state below `settings.<category>.<command>`, for example `settings.settings.spinningXat`. The IDs are the appliance's raw keys, so they never change; the names and options are in the appliance's display language.

| Setting type on the appliance | State                                          |
| ----------------------------- | ---------------------------------------------- |
| On/off                        | `boolean` switch                               |
| Choice                        | `string` dropdown with the appliance's options |
| Range                         | `number` with the appliance's min and max      |
| Status text                   | read-only `string`                             |
| Action (e.g. "clear")         | button that sends the action to the appliance  |

A change you make is sent to the appliance and then confirmed with the value the appliance really has. If the appliance refuses the change, because it is in standby (display off) or its V-ZUG-Home mode doesn't allow control, the adapter logs a warning ("switch the appliance on and try again") and sets the state back to the appliance's value. The change is not queued: make it again once the appliance is on.

The settings are read on the "User settings" interval, when a program starts or ends, and when you press `info.refresh`. Settings that appear (e.g. after a firmware update) are added, settings that disappear are deleted.

### OptiDos

Washers with OptiDos (automatic detergent dosing) get an `optidos` channel with the two trays A and B. Washers without OptiDos get no `optidos` states.

| State                    | Type   | Description                                                        |
| ------------------------ | ------ | ------------------------------------------------------------------ |
| `optidos.detergentA`/`B` | string | Detergent in the tray (dropdown, e.g. `Colour detergent`)          |
| `optidos.dosageA`/`B`    | number | Dosage of the tray, with the appliance's min and max               |
| `optidos.levelA`/`B`     | string | Fill level of the tray as the appliance reports it, e.g. `reserve` |

Detergent and dosage are read and changed like the User settings (same interval, same confirmation, same warning in standby). The fill levels are read with the program status on every poll.

### Firmware

| State                           | Type    | Description                                                                |
| ------------------------------- | ------- | -------------------------------------------------------------------------- |
| `firmware.aiVersion`            | string  | Installed firmware of the network module (AI)                              |
| `firmware.hhgVersion`           | string  | Installed firmware of the appliance itself (HHG)                           |
| `firmware.updateAvailable`      | boolean | Whether a firmware update is available for any component                   |
| `firmware.aiUpdateAvailable`    | boolean | Whether an update of the network module is available                       |
| `firmware.hhgUpdateAvailable`   | boolean | Whether an update of the appliance is available                            |
| `firmware.updatePossible`       | boolean | Whether the update can be installed now (only while the appliance is idle) |
| `firmware.updateRunning`        | boolean | Whether an update is being downloaded or installed                         |
| `firmware.updateStatus`         | string  | Update status as the appliance reports it, e.g. `idle`                     |
| `firmware.downloadProgress`     | number  | Download progress of the update in %                                       |
| `firmware.installationProgress` | number  | Installation progress of the update in %                                   |
| `firmware.check`                | button  | Asks the appliance to check for updates now                                |
| `firmware.install`              | button  | Installs the available updates                                             |

`firmware.install` does nothing while `firmware.updatePossible` is `false` (for example while a program runs) and logs a warning instead. While an update runs, its progress is read every 5 seconds, and every minute for up to 30 minutes after an update while it is still pending (the appliance restarts); then the firmware interval applies again. During the installation the appliance answers only part of the requests and then restarts: the adapter keeps the last values, the appliance stays reachable and nothing is logged as an error. When the update has finished, the adapter logs it and reads the status, the user settings and the programs again.

### Fridges and wine coolers

Each zone of a fridge (e.g. `fridge1`, `freezer1`) is a channel `zones.<zone>` with the zone's name as the appliance reports it:

| State                                    | Type    | Description                                                                     |
| ---------------------------------------- | ------- | ------------------------------------------------------------------------------- |
| `zones.<zone>.temperature`               | number  | Actual temperature (°C or °F, as shown on the appliance)                        |
| `zones.<zone>.targetTemperature`         | number  | Target temperature, writable within the range the appliance allows              |
| `zones.<zone>.doorOpen`                  | boolean | Whether the zone's door is open                                                 |
| `zones.<zone>.superCool` / `superFreeze` | boolean | Switches SuperCool (fridge) or SuperFreeze (freezer) on or off                  |
| `zones.<zone>.superCoolDuration` / …     | number  | How long SuperCool/SuperFreeze runs when you switch it on (hours, default 12 h) |
| `zones.<zone>.superCoolRemaining` / …    | number  | Minutes left while it runs, otherwise 0                                         |

The functions of the whole appliance are in `functions.*` (only those the appliance has):

| State                                                                     | Type    | Description                                |
| ------------------------------------------------------------------------- | ------- | ------------------------------------------ |
| `functions.partyCooling`, `partyCoolingDuration`, `partyCoolingRemaining` | mixed   | PartyCooling, like SuperCool               |
| `functions.holidayMode`                                                   | boolean | Holiday mode                               |
| `functions.silentPlus`                                                    | boolean | Silent+                                    |
| `functions.monoFridge`                                                    | boolean | Mono fridge mode                           |
| `functions.temperatureUnit`                                               | string  | `°C` or `°F` on the appliance's display    |
| `functions.illumination`                                                  | number  | Wine coolers: interior light, 0 (off) to 5 |
| `functions.sabbath`                                                       | boolean | Sabbath mode (read-only)                   |

`doors.<door>.*` show for each door how often it was opened (`openingsToday`, `openingsSevenDays`, `openingsThirtyDays`, the last two as daily averages) and how long it was open in seconds (`openToday`, `openSevenDays`, `openThirtyDays`).

A change is sent to the appliance, then the state is confirmed with the value the appliance reports afterwards. If the appliance refuses the change (for example in standby), the adapter logs a warning and the state goes back to the real value.

### Hobs

Each cooking zone of a hob is a channel `zones.<zone>`; the appliance numbers them `1`, `2`, …, and their names use the letters of the hob (cooking zone A, B, …). Both states are read-only: like in the V-ZUG app, a hob can only be operated at the hob, so it has no program controls, no remote start and no stop.

| State                      | Type    | Description                              |
| -------------------------- | ------- | ---------------------------------------- |
| `zones.<zone>.level`       | number  | Power level (steps of 0.5, 0 = off)      |
| `zones.<zone>.panDetected` | boolean | Whether a pan stands on the cooking zone |

### Ovens and steamers

The cooking chamber (e.g. `zones.cookingChamber1`), the kitchen timer (e.g. `zones.countdown1`) and the warming drawer (e.g. `zones.warmingDrawer1`) are zones of their own. The temperatures only have values while a program runs.

| State                                                         | Type    | Description                                                                                             |
| ------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------- |
| `zones.<chamber>.temperature` / `targetTemperature`           | number  | Cavity temperature and the program's target temperature (°C)                                            |
| `zones.<chamber>.probeTemperature` / `probeTargetTemperature` | number  | Food probe temperature and its target (°C)                                                              |
| `zones.<chamber>.probeInserted`                               | boolean | Whether the food probe is inserted                                                                      |
| `zones.<chamber>.preheatStatus`                               | string  | Preheating as the appliance reports it (e.g. `inactive`)                                                |
| `zones.<chamber>.doorOpen` / `doorStatus`                     | various | Whether the door is open, and the door status (`open`, `closed`, `locked`)                              |
| `zones.<chamber>.light`                                       | boolean | Oven light, switchable                                                                                  |
| `zones.<zone>.status` / `remaining`                           | various | Status of the zone's program (`idle`, `selected`, `active`, …) and the minutes left                     |
| `zones.<zone>.stop`                                           | button  | Stops the program of this zone only (cooking chamber, warming drawer); the other zones keep running     |
| `zones.<timer>.duration`                                      | number  | Minutes left on the kitchen timer; write a number of minutes to start it, 0 to stop it                  |
| `zones.<timer>.ringing`                                       | boolean | The kitchen timer ran out and rings                                                                     |
| `zones.<drawer>.duration`                                     | number  | How long the warming drawer runs on the next start (minutes, in the appliance's range; from hh API 1.5) |
| `zones.<drawer>.start`                                        | button  | Starts the warming drawer with that duration (hh API 1.5 and later)                                     |

Fridges with a kitchen timer get the same `duration` and `ringing` states. Ovens and steamers also get the program folders (see below): **send** (and **start**, if Remote start is allowed) selects the program in the cooking chamber with its draft temperature and duration (in seconds) and is refused while the cooking chamber runs a program.

### Programs

Dishwashers, ovens, steamers and other appliances that accept programs over the network get a `program` channel. Washers, dryers and hobs don't: they refuse program selection over the network.

| State                      | Type    | Description                                                                                                         |
| -------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------- |
| `program.<id>`             | folder  | One folder per program, named by the program ID (e.g. `program.50` "Eco") and named in your ioBroker language       |
| `program.<id>.<parameter>` | various | The program draft: the parameters the appliance reports for this program (start delay, options like `rinsePlus`, …) |
| `program.<id>.send`        | button  | Sends the program with its draft parameters to the appliance (refused while a program is running)                   |
| `program.<id>.start`       | button  | Only with **Remote start allowed**: sends the program with its draft parameters and starts it (see below)           |
| `program.<id>.reset`       | button  | Sets the draft parameters back to the appliance's defaults                                                          |
| `program.stop`             | button  | Ends the running program or clears the selected program                                                             |
| `program.command`          | string  | JSON sent to `setProgram` as it is, e.g. `{"id":50,"dryPlus":true}`; confirmed with the appliance's answer          |
| `status.selectedProgram`   | number  | ID of the program the appliance has received and waits to start (`null` when none)                                  |

The draft parameters are prefilled with the appliance's defaults and have the appliance's min, max and options. Your changes are kept across refreshes and restarts; when the appliance reports a new range, values outside it are clamped. The start delay is in seconds and is only sent when it is not 0; OptiStart is only sent together with a start delay, because the appliance refuses it otherwise. After **send**, the appliance waits for you to start the program at the appliance.

A dishwasher only takes a program while it is awake (display on, e.g. with the door open); in standby it refuses it, and the adapter logs a warning. An AdoraDish V4000 also forgets a sent program after about 30 seconds if nobody starts it; `status.selectedProgram` then goes back to empty at the next poll.

#### Remote start

Like the V-ZUG app, the adapter normally only sends a program; someone starts it at the appliance. If you check **Remote start allowed** in the appliance's row of the settings (off by default), every program folder of that appliance also gets a `start` button. It sends the program with its draft parameters and then asks the appliance to start it (`setProgram {"status":"active"}`), like the experimental start of the Home Assistant integration. It is refused while a program is running. The appliance may refuse to start (for example when its door is open or V-ZUG-Home mode doesn't allow control): the adapter logs a warning and confirms the button anyway. When you uncheck the option, the start buttons are deleted at the next start of the adapter. Hobs never get start buttons.

> **Safety note:** with Remote start allowed, ioBroker, every script and everyone with access to ioBroker can start the appliance while nobody is there. Only allow it if the appliance is always safe to start unattended (dishes loaded, nothing left in or on the oven), and protect the `start` states in your visualizations and scripts.

Program names come from the program table of the Home Assistant integration [hass-vzug](https://github.com/siku2/hass-vzug) (MIT License, Copyright (c) 2023 Simon Berger), translated into all ioBroker languages. Programs the table doesn't know are named by the appliance or "Program `<id>`".

## System health

The adapter tells admin's page "System health" what needs you. Each finding names the appliance (model and IP address) and what to do; it disappears as soon as the cause is gone. You can switch off each kind on the page "System health" ("What Mio checks").

| Kind (`check`)   | Severity | Meaning and what to do                                                                                                                                                      |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loginRejected`  | error    | The appliance rejects the login or requires one. Enter the username and password that are set on the appliance in its row of the adapter settings.                          |
| `vzugHomeMode`   | warning  | The V-ZUG-Home mode is not "Operate and display", so the appliance refuses commands and changed settings. Set it to "Operate and display" in the settings on the appliance. |
| `displayErrors`  | warning  | The appliance shows errors on its display (`info.errors`). Look them up in the operating instructions or contact the V-ZUG service.                                         |
| `firmwareUpdate` | info     | A firmware update is available. Install it with the button `firmware.install` or on the appliance.                                                                          |

An appliance that can't be reached is not reported by the adapter: admin reports it itself from `info.reachable` (the same condition is in `info.unreachable`).

## Messages for scripts and AI agents

The adapter answers these messages (`sendTo("vzug.0", "<message>", {...}, answer => ...)`); none of them changes anything:

- `help`: a description of the adapter, its messages and its main states for AI agents; the answer lists all commands with `write`.
- `getHealth`: the findings of the system health (see above), e.g. `sendTo("vzug.0", "getHealth", { lang: "en" }, a => log(JSON.stringify(a)))`.
- `diagnostics` (`{ host }`) and `searchAppliances`: used by the buttons of the settings page.

## Support status

- The display errors (`info.errors`, `info.problem`) and the last month / last year values (`eco.energyLastMonth`, `eco.energyLastYear`) are built from the data of the Home Assistant integration only and have not been tested on a real appliance yet. If your appliance shows them, or shows them wrongly, please report it in a GitHub issue.
- Firmware updates were tested with a real HHG update of an AdoraDish V4000 (check, install, progress, the restart and the new version). Updates of the network module (AI) and of other appliances have not been tested yet; if you install one through the adapter, please report how it went in a GitHub issue.
- Fridges and wine coolers (zones, SuperCool, SuperFreeze, PartyCooling, modes, door openings) are built only from the data of the Home Assistant integration and have not been tested with a real appliance yet. If you own one, please check whether it works and report problems in a GitHub issue.
- OptiDos (`optidos.*`) is built from the Home Assistant integration's code and made-up data only and not yet tested on a real washer with OptiDos. If your washer has OptiDos, please report whether its states are right in a GitHub issue, with the output of the diagnostics button.
- Hobs (power level and pan detection per cooking zone) are built only from the data of the Home Assistant integration and have not been tested with a real appliance yet. If you own a V-ZUG hob that the V-ZUG app reaches on the network, please check whether it works and report it in a GitHub issue, with the output of the diagnostics button.
- Ovens and steamers (cooking chamber values, light, kitchen timer, warming drawer, stop per zone, programs with temperature and duration) are built from an idle recording of a CombairSteamer V6000 in the Home Assistant integration; running programs, the timer, the warming drawer and all program details are made up from the integration's tests (see `test/fixtures/hass-vzug/combairsteamer-v6000/README.md`) and have not been tested with a real appliance yet. If you own a V-ZUG oven or steamer, please check whether it works and report it in a GitHub issue, with the output of the diagnostics button.
- Program control (dishwashers) was tested with a real AdoraDish V4000: the program folders and their draft parameters, **send** (also of a second program while one is selected), `status.selectedProgram`, **stop** and the JSON command `program.command`, as well as changing a User setting and reading Eco info, firmware, diagnostics and system health. Other dishwashers are built from the data of the Home Assistant integration (partly made up, see `test/fixtures/hass-vzug/README.md`); if you own one, please report what works and what does not in a GitHub issue.
- Remote start (`program.<id>.start`) is built only from the Home Assistant integration, whose start is experimental, and has not been tested on a real appliance yet. If you allow it, please report in a GitHub issue whether your appliance starts or refuses, with the output of the diagnostics button.

## Special thanks

Special thanks to [Simon Berger (@siku2)](https://github.com/siku2), the author of the Home Assistant integration [hass-vzug](https://github.com/siku2/hass-vzug). This adapter is modelled on it: its documentation of the local V-ZUG API, its program table and its test recordings made this adapter possible.

## Changelog

<!--
    Placeholder for the next version (at the beginning of the line):
    ### **WORK IN PROGRESS**
-->

### **WORK IN PROGRESS**

- (UncleSamSwiss) A scheduled poll that fails (e.g. when a state can't be written) no longer crashes the adapter; the error is logged once and polling continues
- (UncleSamSwiss) New state `info.unreachable` (role `indicator.maintenance.unreach`), the inverse of `info.reachable`, so the type detector recognizes the devices
- (UncleSamSwiss) The polling intervals have a maximum (see the table under "Polling intervals"); a larger value no longer makes the adapter poll the appliance every millisecond
- (UncleSamSwiss) The README links to the manufacturer V-ZUG

### 0.1.4 (2026-12-31)

- (UncleSamSwiss) Settings and program options with a list of text values use the role `text`, and numeric program options the role `level`, as the ioBroker object structure check requires

### 0.1.3 (2026-12-31)

- (UncleSamSwiss) Releases are published to npm with Node.js 24, as the ioBroker repository checker requires

### 0.1.2 (2026-12-31)

- (UncleSamSwiss) Requires js-controller 8.0.2 or newer: older js-controllers can't load the adapter and stopped it with "Expected "}" but found ..."
- (UncleSamSwiss) Each device shows in admin whether its appliance is connected (`info.reachable`)
- (UncleSamSwiss) Remaining times (`status.remaining`, `zones.*.remaining`, SuperCool/SuperFreeze/PartyCooling time left) are shown in admin as minutes instead of a date

### 0.1.1 (2026-12-31)

- (UncleSamSwiss) Dishwashers: sending a program no longer fails with error 403.02, because OptiStart is only sent together with a start delay
- (UncleSamSwiss) A program that was sent and waits to be started is shown as `idle` (not `running`) and no longer blocks sending another program
- (UncleSamSwiss) An appliance that refuses a command with HTTP 403 (e.g. a dishwasher in standby) gets the same warning with a hint as a refusal in standby

### 0.1.0 (2026-12-31)

- (UncleSamSwiss) initial release
- (UncleSamSwiss) Appliances are added by IP address and show their information and program status (idle, running, finished), polled with configurable intervals
- (UncleSamSwiss) Several appliances per instance, each polled on its own; devices of appliances removed from the settings are deleted at start
- (UncleSamSwiss) Appliances show their Eco info (water and energy), the last push notification, the cloud status, the V-ZUG-Home mode and the errors on the display
- (UncleSamSwiss) Optional username and password per Appliance for Appliances that require a login (HTTP digest authentication, password stored encrypted)
- (UncleSamSwiss) Search button in the settings that finds appliances on the local network and adds them to the table with model and serial number; appliances that are already configured are named in the result
- (UncleSamSwiss) Diagnostics button per Appliance in the settings: shows the anonymized raw answers of the Appliance to paste into a GitHub issue
- (UncleSamSwiss) User settings of the appliance can be seen and changed, grouped like in the appliance's menu
- (UncleSamSwiss) Firmware: installed versions, update availability and progress, buttons to check for and install updates; the appliance stays reachable while it installs an update and restarts
- (UncleSamSwiss) Fridges and wine coolers: zone temperatures, SuperCool, SuperFreeze, PartyCooling, holiday mode, Silent+, mono fridge mode, temperature unit, interior light, Sabbath mode and door openings
- (UncleSamSwiss) OptiDos of washers: detergent and dosage of trays A and B can be seen and changed, and their fill levels are shown
- (UncleSamSwiss) Hobs: power level and pan detection of each cooking zone (read-only, no program controls)
- (UncleSamSwiss) Diagnostics also contain the modes of fridges and wine coolers
- (UncleSamSwiss) Dishwashers (and other appliances that accept programs) get one folder per program with its draft parameters, send and reset buttons, a stop button, a JSON program command and the selected program
- (UncleSamSwiss) Ovens and steamers: cavity and food probe temperatures, probe, preheating and door per cooking zone, oven light, kitchen timer, warming drawer, stop per zone, and programs sent to the cooking chamber with temperature and duration
- (UncleSamSwiss) Added the message "getHealth": the system health of admin shows rejected logins, a V-ZUG-Home mode that refuses commands, errors on the display and available firmware updates (common.supportedMessages.health)
- (UncleSamSwiss) Added the message "help": a description of all messages and the main states for AI agents (e.g. pi-agent), and common.supportedMessages.help
- (UncleSamSwiss) Remote start: an option per appliance (off by default) adds a start button to each program that sends and starts it; never for hobs

## License

MIT License

Copyright (c) 2026 UncleSamSwiss <samuel.weibel@gmail.com>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
