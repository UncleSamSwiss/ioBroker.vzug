# ioBroker.vzug

Connects V-ZUG household appliances on the local network to ioBroker, offering the same features as the Home Assistant V-ZUG integration.

## Language

**Appliance**:
One V-ZUG household device on the local network (washer, dryer, dishwasher, oven, steamer, hob, fridge, wine cooler), identified by its serial number.
_Avoid_: Device (except for the ioBroker object type), machine

**Appliance type**:
The kind of appliance as the appliance reports it (e.g. washer, dishwasher), which decides which appliance-specific features exist.
_Avoid_: Model (the model is a specific product, e.g. AdoraWash V4000)

**User setting**:
A setting from the appliance's own settings menu, grouped in categories, with the name and options in the appliance's display language.
_Avoid_: Config, option, parameter

**Program**:
A cycle the appliance runs, such as "40°C Buntwäsche", with its own parameters like temperature and duration.
_Avoid_: Mode, cycle

**Program draft**:
The parameters prepared in ioBroker for one program, not yet sent to the appliance; every program has its own draft. Only appliance types that accept programs over the network have drafts.
_Avoid_: Program selection, pending program

**Selected program**:
A program the appliance has received and that waits for someone to start it at the appliance (or for a remote start).

**Running program**:
The program the appliance is carrying out right now.
_Avoid_: Active program, current program

**Finished program**:
A program that has ended while the appliance still keeps it, e.g. a washer loosening the laundry until someone opens the door.
_Avoid_: Completed program, ended program

**Standby**:
The appliance is reachable but its display is off; it reports its state but refuses changes.
_Avoid_: Inactive, off, sleep

**Zone**:
A part of an appliance with its own program and state, such as a fridge compartment, an oven cavity, a cooking zone of a hob or the kitchen timer.
_Avoid_: Compartment, chamber

**OptiDos**:
The automatic detergent dosing of a washer, with two trays (A and B), each with a detergent type, a dosage and a fill level.

**AddWash**:
Whether laundry can still be added to the running washer program.

**Eco info**:
The water and energy an appliance has used: in total, on average per program and in the last program.

**V-ZUG-Home mode**:
How far the appliance allows control over the network, set on the appliance itself.
_Avoid_: ZH mode

**Remote start**:
Starting the selected program over the network without anyone at the appliance; the V-ZUG app never does this.
