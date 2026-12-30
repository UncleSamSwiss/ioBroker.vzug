# Fixtures from the Home Assistant V-ZUG integration

These fixtures are converted from the tests of [hass-vzug](https://github.com/siku2/hass-vzug) (MIT, see `LICENSE`) to the file naming described in `DEVELOPMENT.md`. Their serial numbers, MAC addresses and UUIDs are the fake values of hass-vzug.

Some answers are **made up** because no recording exists. They follow the structure of real answers, but were never seen on a real Appliance:

| Fixture                                                          | Recorded                                                                    | Made up                                                                                                                                                       |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `adoradish-v6000/idle`                                           | device status, device info, program IDs, program status (idle), MAC address | `hh_getProgram___id__<id>__.json`: 50 (Eco) and 52 (Alltag Kurz) are the recorded answers from hass-vzug's `docs/programs.md`, all other programs are made up |
| `adoradish-v6000/selected`, `running`, `shorter-delay`           | –                                                                           | everything (Eco selected, Eco running, Eco with a smaller start delay range)                                                                                  |
| `combairsteamer-v6000/idle`                                      | everything except the per-program answers                                   | `hh_getProgram___id__<id>__.json` (4, 5, 21), see its `README.md`                                                                                             |
| `combairsteamer-v6000/running`, `selected`, `ringing`, `standby` | –                                                                           | everything, see its `README.md`                                                                                                                               |
| `combicooler-v4000` (all scenarios)                              | –                                                                           | everything (already synthetic in hass-vzug, see `DEVELOPMENT.md`)                                                                                             |
