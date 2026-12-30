# AdoraWash V6000 (from the Home Assistant V-ZUG integration)

Converted from the fixture `tests/fixtures/adora_wash_v6000` of [hass-vzug](https://github.com/siku2/hass-vzug) (MIT, Copyright (c) 2023 Simon Berger, see `../LICENSE`) to the file naming described in `DEVELOPMENT.md`. The serial number (`33147 536171`), MAC address and UUID are the fake values of hass-vzug.

| Scenario          | Recorded                                                                    | Made up                                                                                                                                                                              |
| ----------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `idle`            | everything (hh API 1.7.0, no OptiDos answers: the OptiDos requests get 404) | –                                                                                                                                                                                    |
| `optidos`         | –                                                                           | OptiDos before hh API 1.12: `getCommand` `detergent<A\|B>neutral` and `dosage<A\|B>`, and `getProgram` with `fillLevelA/B`; values from hass-vzug's `tests/test_appliance_extras.py` |
| `optidos-hh112`   | –                                                                           | OptiDos from hh API 1.12: `hh getAPIVersion` 1.12.0, `getUserSettings` `DETERGENT_<A\|B>` and `DOSAGE_<A\|B>`, `getProgram` with `optidosLevelA/B`                                   |
| `optidos-standby` | –                                                                           | `optidos` with writes refused (Standby)                                                                                                                                              |

The made-up answers follow the structure the integration expects, but were never seen on a real Appliance.
