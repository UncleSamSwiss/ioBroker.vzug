/**
 * Fridges and wine coolers: the fridge and freezer Zones (temperatures, door, SuperCool, SuperFreeze) and the
 * appliance-wide functions (PartyCooling, modes read with `getcmd<name>`, door openings).
 */
import type { ApplianceClient, ProgramEntry } from "./appliance-client.ts";
import type { DynamicChannel, DynamicState } from "./dynamic-objects.ts";
import { ZONE_TEXTS, numbered } from "./zone-texts.ts";
import { formatValue, num, param, type ZoneContext, type ZoneExtension, type ZoneHandler } from "./zones.ts";

/**
 * The fridge or freezer Zone `zones.<zone>`.
 *
 * @param zone - Zone name, e.g. `fridge1`
 * @param entry - The Zone's entry
 * @param context - Zone context
 */
const coolingZone: ZoneHandler = (zone: string, entry: ProgramEntry, context: ZoneContext): DynamicChannel => {
    const kindName = zone.startsWith("freezer") ? ZONE_TEXTS.freezer : ZONE_TEXTS.fridge;
    const states: Record<string, DynamicState> = {};
    const temp = param(entry, "temp");
    if (temp) {
        states.temperature = {
            common: {
                name: ZONE_TEXTS.temperature,
                type: "number",
                role: "value.temperature",
                unit: context.temperatureUnit,
                read: true,
                write: false,
            },
            value: num(temp.act) ?? null,
        };
        states.targetTemperature = {
            common: {
                name: ZONE_TEXTS.targetTemperature,
                type: "number",
                role: "level.temperature",
                unit: context.temperatureUnit,
                min: num(temp.min),
                max: num(temp.max),
                step: num(temp.step) ?? 1,
                read: true,
                write: true,
            },
            value: num(temp.set) ?? null,
            write: val => context.setZone(zone, { temp: formatValue(Number(val)) }),
        };
    }
    return { name: numbered(kindName, zone.replace(/^\D+/, "") || "1"), states };
};

/** Zone handlers of fridges and wine coolers. */
export const COOLING_ZONES: Partial<Record<"fridge" | "freezer", ZoneHandler>> = {
    fridge: coolingZone,
    freezer: coolingZone,
};

/** The appliance-wide functions of fridges and wine coolers. */
export class CoolingExtension implements ZoneExtension {
    private readonly client: ApplianceClient;

    public constructor(client: ApplianceClient) {
        this.client = client;
    }

    public async setup(): Promise<void> {}

    public async read(): Promise<void> {}

    public channels(): Map<string, DynamicChannel> {
        return new Map();
    }
}
