# CombiCooler V4000 (made up)

Converted from the fixture `tests/fixtures/combi_cooler_v4000` of the Home Assistant V-ZUG integration
(siku2/hass-vzug, MIT license, see `../LICENSE`, Copyright (c) 2023 Simon Berger).

These answers were **not recorded from a real Appliance**: the integration built them from the fridge answers
quoted in its code and tests. Serial number, MAC address and device UUID are fake.

Scenarios:

- `default`: fridge Zone `fridge1`, freezer Zone `freezer1` (SuperFreeze running), kitchen timer `countdown1`,
  modes `HolidayMode`, `SilentPlusMode`, `SabbatMode`, `TemperatureUnit`, door openings of two doors.
- `standby`: like `default`, but every write is refused with 404.
- `illumination`: like `default`, plus the wine cooler interior light `Illumination` (`3`), made up from the
  integration's test `test_wine_cabinet_light_and_unit`.
