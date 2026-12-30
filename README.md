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

### Polling intervals

| Setting         | Default    | Minimum    | Used when                                 |
| --------------- | ---------- | ---------- | ----------------------------------------- |
| Program running | 30 seconds | 10 seconds | a program is running or finished          |
| Idle            | 60 seconds | 10 seconds | no program is running                     |
| Unreachable     | 5 minutes  | 1 minute   | the appliance didn't answer the last time |
| User settings   | 60 minutes | 5 minutes  | reading the user settings (coming soon)   |
| Firmware        | 6 hours    | 1 hour     | checking the firmware (coming soon)       |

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

`info.connection` of the instance is `true` only while every configured appliance is reachable.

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

## Support status

- Fridges and wine coolers (zones, SuperCool, SuperFreeze, PartyCooling, modes, door openings) are built only from the data of the Home Assistant integration and have not been tested with a real appliance yet. If you own one, please check whether it works and report problems in a GitHub issue.

## Changelog

<!--
    Placeholder for the next version (at the beginning of the line):
    ### **WORK IN PROGRESS**
-->

### **WORK IN PROGRESS**

- (UncleSamSwiss) initial release
- (UncleSamSwiss) Appliances are added by IP address and show their information and program status (idle, running, finished), polled with configurable intervals
- (UncleSamSwiss) Fridges and wine coolers: zone temperatures, SuperCool, SuperFreeze, PartyCooling, holiday mode, Silent+, mono fridge mode, temperature unit, interior light, Sabbath mode and door openings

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
