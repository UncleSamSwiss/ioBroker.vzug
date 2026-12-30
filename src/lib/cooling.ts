/**
 * Fridges and wine coolers: the fridge and freezer Zones (temperatures, door, SuperCool, SuperFreeze) and the
 * appliance-wide functions (PartyCooling, modes read with `getcmd<name>`, door openings).
 */
import type { ApplianceClient, ProgramEntry } from "./appliance-client.ts";
import type { DynamicChannel, DynamicState } from "./dynamic-objects.ts";
import { fill, numbered, ZONE_TEMPLATES, ZONE_TEXTS } from "./zone-texts.ts";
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
    if (typeof entry.doorClosed === "boolean") {
        states.doorOpen = {
            common: { name: ZONE_TEXTS.doorOpen, type: "boolean", role: "sensor.door", read: true, write: false },
            value: !entry.doorClosed,
        };
    }
    for (const key of BOOST_KEYS) {
        Object.assign(states, timedFunction(`zones.${zone}`, key, zone, entry, context));
    }
    return { name: numbered(kindName, zone.replace(/^\D+/, "") || "1"), states };
};

/** Functions that run for a while and then switch themselves off; per Zone. */
const BOOST_KEYS = ["superCool", "superFreeze"] as const;
/** PartyCooling covers the whole Appliance: setting it on one Zone sets every Zone. */
const PARTY_KEY = "partyCooling";
/** How long a timed function runs when it is switched on, unless the user changes it (hours). */
const DEFAULT_HOURS = 12;

/**
 * The switch, duration setting and time left of a timed function (SuperCool, SuperFreeze, PartyCooling), if the
 * Zone offers it. It runs while `set` > 0; `act` is the time left in seconds. Switching it on sends the duration
 * in seconds, switching it off sends `0`.
 *
 * @param channelId - ID of the channel the states go into (relative to the device)
 * @param key - The Zone parameter, e.g. `superCool`
 * @param zone - Zone name
 * @param entry - The Zone's entry
 * @param context - Zone context
 */
function timedFunction(
    channelId: string,
    key: (typeof BOOST_KEYS)[number] | typeof PARTY_KEY,
    zone: string,
    entry: ProgramEntry,
    context: ZoneContext,
): Record<string, DynamicState> {
    const p = param(entry, key);
    if (!p) {
        return {};
    }
    const name = ZONE_TEXTS[key];
    const set = num(p.set) ?? 0;
    const running = set > 0;
    const left = running ? Math.max(0, num(p.act) ?? 0) : 0;
    const maxSeconds = num(p.max);
    const maxHours = maxSeconds !== undefined && maxSeconds >= 3600 ? Math.floor(maxSeconds / 3600) : 24;
    return {
        [key]: {
            common: { name, type: "boolean", role: key === PARTY_KEY ? "switch.mode.party" : "switch.mode.boost", read: true, write: true },
            value: running,
            write: async (val, writeContext) => {
                const hours = val ? await writeContext.setting(`${channelId}.${key}Duration`) : 0;
                await context.setZone(zone, { [key]: formatValue(Math.round(hours * 3600)) });
            },
        },
        [`${key}Duration`]: {
            common: {
                name: fill(ZONE_TEMPLATES.duration, name),
                type: "number",
                role: "level.timer",
                unit: "h",
                min: 1,
                max: maxHours,
                step: 1,
                def: Math.min(DEFAULT_HOURS, maxHours),
                read: true,
                write: true,
            },
            setting: { def: Math.min(DEFAULT_HOURS, maxHours) },
        },
        [`${key}Remaining`]: {
            common: {
                name: fill(ZONE_TEMPLATES.timeLeft, name),
                type: "number",
                role: "value.timer",
                unit: "min",
                min: 0,
                read: true,
                write: false,
            },
            value: Math.ceil(left / 60),
        },
    };
}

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
