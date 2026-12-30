# CookTop V4000 (made up)

Made up from the hob data `HOB` in `tests/test_appliance_extras.py` of the Home Assistant V-ZUG integration
(siku2/hass-vzug, MIT license, see `../LICENSE`, Copyright (c) 2023 Simon Berger). The other answers follow the
format of `../combicooler-v4000`.

These answers were **not recorded from a real Appliance**: the integration has no hob recording either. Model,
serial number, article number, MAC address and device UUID are fake.

Scenarios:

- `default`: hob (type `GK`) with cooking Zone `1` (power level 7.5, a pan at `xc` 30, `yc` 40, radius 9) and
  Zone `2` (off, no pan). No User settings, no modes, no Eco info.
- `off`: like `default`, but the hob is switched off (`Inactive`) and both Zones are off without a pan.
