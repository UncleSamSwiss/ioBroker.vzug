![Logo](admin/vzug.png)

# ioBroker.vzug

[![NPM version](https://img.shields.io/npm/v/iobroker.vzug.svg)](https://www.npmjs.com/package/iobroker.vzug)
[![Downloads](https://img.shields.io/npm/dm/iobroker.vzug.svg)](https://www.npmjs.com/package/iobroker.vzug)
![Number of Installations](https://iobroker.live/badges/vzug-installed.svg)
![Current version in stable repository](https://iobroker.live/badges/vzug-stable.svg)

[![NPM](https://nodei.co/npm/iobroker.vzug.png?downloads=true)](https://nodei.co/npm/iobroker.vzug/)

**Tests:** ![Test and Release](https://github.com/UncleSamSwiss/ioBroker.vzug/workflows/Test%20and%20Release/badge.svg)

## vzug adapter for ioBroker

Connects V-ZUG household appliances on your local network to ioBroker. The adapter talks directly to the appliances over their local HTTP interface; no cloud account is needed. It is modelled on the Home Assistant integration [hass-vzug](https://github.com/siku2/hass-vzug).

Tested with an AdoraWash V4000. Other V-ZUG appliances that the V-ZUG app can reach on the local network (washers, dryers, dishwashers, ovens, steamers, hobs, fridges) should work as well; please report problems in a GitHub issue.

V-ZUG is a trademark of V-ZUG AG. This adapter is not made, endorsed or supported by V-ZUG.

## Configuration

### Appliances

Add one row per appliance with its **IP address or host name**, for example `192.168.1.20`. You can add a port (`192.168.1.20:8080`) if the appliance is reached through a proxy. Give the appliance a fixed IP address in your router so that it doesn't change.

One instance handles any number of appliances; each one is polled on its own, so a slow or switched-off appliance doesn't delay the others. When you remove a row, the adapter deletes that appliance's device and all its states at the next start. The device of an appliance that is only switched off is kept, with its last values.

If the appliance requires a login, also enter its **username** and **password**; leave both empty otherwise. The adapter logs in with HTTP digest authentication, and the password is stored encrypted. If the appliance rejects the login, the adapter logs an error once ("check username and password") and shows the appliance as not reachable until the login works. Logging in has been built from the Home Assistant V-ZUG integration and not yet tested with a real appliance that requires a login: if you own one, please report whether it works in a [GitHub issue](https://github.com/UncleSamSwiss/ioBroker.vzug/issues).

### Polling intervals

| Setting         | Default    | Minimum    | Used when                                 |
| --------------- | ---------- | ---------- | ----------------------------------------- |
| Program running | 30 seconds | 10 seconds | a program is running or finished          |
| Idle            | 60 seconds | 10 seconds | no program is running                     |
| Unreachable     | 5 minutes  | 1 minute   | the appliance didn't answer the last time |
| User settings   | 60 minutes | 5 minutes  | reading the user settings (coming soon)   |
| Firmware        | 6 hours    | 1 hour     | checking the firmware and its updates     |

The next poll starts only after the current one has finished, so polls never overlap. A request that fails is retried once before the appliance counts as unreachable.

## States

Each appliance is a device named after its model (e.g. "AdoraWash V4000"). Its ID is the serial number with spaces replaced by `_`, e.g. `vzug.0.12345_678901`, so it doesn't change when you rename anything.

| State                | Type    | Description                                                         |
| -------------------- | ------- | ------------------------------------------------------------------- |
| `info.model`         | string  | Model, e.g. `AdoraWash V4000`                                       |
| `info.type`          | string  | Appliance type code, e.g. `WA` (washer), `GS` (dishwasher)          |
| `info.serial`        | string  | Serial number                                                       |
| `info.articleNumber` | string  | Article number                                                      |
| `info.reachable`     | boolean | Whether the appliance answered the last poll                        |
| `info.refresh`       | button  | Reads all values from the appliance now                             |
| `status.program`     | string  | Name of the running program, empty when idle                        |
| `status.statusText`  | string  | Status text of the appliance, e.g. "Final spin"                     |
| `status.state`       | string  | `idle`, `running` or `finished`                                     |
| `status.endTime`     | number  | End time of the running program (timestamp in ms), `null` when idle |
| `status.remaining`   | number  | Remaining time in minutes, `null` when idle                         |
| `status.addWash`     | boolean | Washers: whether laundry can still be added                         |
| `status.hygiene`     | boolean | Washers: whether the hygiene option is active                       |

`status.state` changes to `finished` when the remaining time reaches zero, even though the appliance still reports the program (for example while a washer loosens the laundry until the door is opened). Use it in scripts to get notified when a program is done.

`info.connection` of the instance is `true` only while every configured appliance is reachable. An unreachable appliance keeps its last values; the problem is logged once (not on every poll), and the reconnection is logged as info.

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

`firmware.install` does nothing while `firmware.updatePossible` is `false` (for example while a program runs) and logs a warning instead. While an update runs, its progress is read every 5 seconds, and every minute for up to 30 minutes after an update while it is still pending (the appliance restarts); then the firmware interval applies again.

## Support status

- Firmware updates (available, running, progress, install) are built from the Home Assistant integration's data only and not yet tested on a real appliance. If you install an update through the adapter, please report how it went in a GitHub issue.

## Changelog

<!--
    Placeholder for the next version (at the beginning of the line):
    ### **WORK IN PROGRESS**
-->

### **WORK IN PROGRESS**

- (UncleSamSwiss) initial release
- (UncleSamSwiss) Appliances are added by IP address and show their information and program status (idle, running, finished), polled with configurable intervals
- (UncleSamSwiss) Several appliances per instance, each polled on its own; devices of appliances removed from the settings are deleted at start
- (UncleSamSwiss) Optional username and password per Appliance for Appliances that require a login (HTTP digest authentication, password stored encrypted)
- (UncleSamSwiss) Firmware: installed versions, update availability and progress, buttons to check for and install updates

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
