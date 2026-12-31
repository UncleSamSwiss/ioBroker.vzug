# CombairSteamer V6000 76C (partly made up)

Converted from the fixture `combair_steamer_v6000_76c` of the Home Assistant V-ZUG integration (siku2/hass-vzug,
MIT license, see `../LICENSE`, Copyright (c) 2023 Simon Berger). Serial number, article number, MAC address and
device UUID are the fake values of hass-vzug.

Recorded (by hass-vzug, from a real Appliance in its emulator): every file in `idle` except the
`hh_getProgram___id__<id>__.json` files. The steamer is idle with the Zones `cookingChamber1` (light, door,
preheating, food probe), `countdown1` (kitchen timer) and `warmingDrawer1`.

**Made up** (never seen on a real Appliance), from the oven tests of hass-vzug (`tests/test_oven.py`):

- `idle/hh_getProgram___id__4__.json` (hot air with temperature, duration and preheat) and
  `idle/hh_getProgram___id__21__.json` (proofing with temperature and duration). Other Programs have no answer
  (404), except `idle/hh_getProgram___id__5__.json`, which answers with all Zones like the hass-vzug emulator does.
- `running`: hot air at 180 °C (143 °C reached, food probe 42 °C of 65 °C, door locked, preheating), the kitchen
  timer with 290 s left and the warming drawer with 3000 s left.
- `selected`: hot air sent to the cooking chamber, waiting to be started at the Appliance.
- `ringing`: the kitchen timer ran out (status `idle`, 0 s left), door open.
- `standby`: like `idle`, every write refused with 404 (display off).
- `hh-1.4`: like `idle` with hh API 1.4.0 (the warming drawer has no duration and no start).
