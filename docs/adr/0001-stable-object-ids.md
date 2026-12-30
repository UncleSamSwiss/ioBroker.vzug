# Object IDs use the appliance's own stable keys

Users' scripts, VIS views and history settings point at object IDs, so the IDs must not change when names, languages or firmware texts change. Each appliance is a device named by its serial number (spaces replaced by `_`). On appliance types that accept programs over the network, every program gets its own folder named by its numeric program ID, holding that program's draft parameters and its `send` button. User settings live at `settings.<category>.<command>` with the appliance's raw command key (e.g. `spinningXat`). Display texts go only into `common.name` and `common.states`.

## Considered Options

- **A single program dropdown whose parameter states follow the chosen program**: fewer objects, but the parameter states would be created and deleted on every change of program, and scripts could not rely on them. Rejected.
- **Decoding setting keys to camelCase (`spinningXat` → `spinningAt`)**: nicer to read, but guesses at what `X` means and could break on keys with a real capital X. Rejected.

## Consequences

Appliances with many programs (ovens, steamers) get hundreds of states. Appliances don't reliably report program names by ID (an AdoraWash V4000 returns none, idle or running), so folder names come from a bundled program ID → name table in all languages, not from the appliance. Washers and dryers refuse remote program selection, so they get no program folders.
