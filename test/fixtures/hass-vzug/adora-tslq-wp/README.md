# Adora TSLQ WP (heat-pump dryer, old hh API)

Converted from the fixture `adora_tslq_wp` of the Home Assistant V-ZUG integration (siku2/hass-vzug, MIT license,
see `../LICENSE`, Copyright (c) 2023 Simon Berger) to the file naming of `DEVELOPMENT.md`. Serial number, MAC address
and device UUID are the fake values of hass-vzug.

`idle` is recorded (by hass-vzug, from a real Appliance in its emulator, so the model description reads
`Adora TSLQ WP Emulator`): an idle dryer with an old hh API that has no `getDeviceInfo`, `getProgram`, `getZHMode` and
`getAllProgramIds` (404) and no `getAPIVersion`. Its User settings (categories `UserXsettings` and `EcoManagement`)
were stored by hass-vzug as one list and are split here into `getCategories`, `getCategory`, `getCommands` and one
`getCommand` per setting. Nothing is made up.
