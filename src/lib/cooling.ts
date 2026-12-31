/**
 * Fridges and wine coolers: the fridge and freezer Zones (temperatures, door, SuperCool, SuperFreeze) and the
 * appliance-wide functions (PartyCooling, modes read with `getcmd<name>`, door openings).
 */
import { ApplianceError, isRecord, type ApplianceClient, type ProgramEntry } from "./appliance-client.ts";
import type { DynamicChannel, DynamicState } from "./dynamic-objects.ts";
import { fill, numbered, ZONE_TEMPLATES, ZONE_TEXTS } from "./zone-texts.ts";
import { formatValue, num, param, type ZoneContext, type ZoneExtension, type ZoneHandler } from "./zones.ts";

/** Functions that run for a while and then switch themselves off; per Zone. */
const BOOST_KEYS = ["superCool", "superFreeze"] as const;
/** PartyCooling covers the whole Appliance: setting it on one Zone sets every Zone. */
const PARTY_KEY = "partyCooling";
/** How long a timed function runs when it is switched on, unless the user changes it (hours). */
const DEFAULT_HOURS = 12;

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
            common: {
                name,
                type: "boolean",
                role: key === PARTY_KEY ? "switch.mode.party" : "switch.mode.boost",
                read: true,
                write: true,
            },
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
                role: "value.interval",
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

/** Modes outside the category tree, read with `getcmd<name>` and written with `setcmd<name>`. */
type Mode = "HolidayMode" | "SilentPlusMode" | "MonoFridgeMode" | "SabbatMode" | "TemperatureUnit" | "Illumination";

const SWITCH_MODES: Partial<Record<Mode, { id: string; name: ioBroker.Translated; role: string }>> = {
    HolidayMode: { id: "holidayMode", name: ZONE_TEXTS.holidayMode, role: "switch.mode.holiday" },
    SilentPlusMode: { id: "silentPlus", name: ZONE_TEXTS.silentPlus, role: "switch.mode.silent" },
    MonoFridgeMode: { id: "monoFridge", name: ZONE_TEXTS.monoFridge, role: "switch.setting" },
};
/** All modes, in the order they are read. */
export const ALL_MODES: Mode[] = [
    "HolidayMode",
    "SilentPlusMode",
    "MonoFridgeMode",
    "SabbatMode",
    "TemperatureUnit",
    "Illumination",
];

/**
 * Whether a mode is on: `true`/`false` for the switches, a number of hours (`0` = off) for Sabbath mode.
 *
 * @param raw - Answer of `getcmd<name>`
 */
export function modeIsOn(raw: string | undefined): boolean | null {
    if (raw === undefined) {
        return null;
    }
    const lowered = raw.trim().toLowerCase();
    if (lowered === "true" || lowered === "false") {
        return lowered === "true";
    }
    const n = Number(lowered);
    return lowered !== "" && Number.isFinite(n) ? n > 0 : null;
}

/** One door's statistics as the Appliance reports them. */
interface DoorStats {
    today?: { amount?: unknown; duration?: unknown };
    sevenDayAverage?: { amount?: unknown; duration?: unknown };
    thirtyDayAverage?: { amount?: unknown; duration?: unknown };
}

/**
 * The door openings of each door from `getEcoInfo`, by door ID. Appliances send them as a list
 * `[{today, sevenDayAverage, thirtyDayAverage}]` or as `{"door0": {today, 7DayAvg, 30DayAvg}, …}`.
 *
 * @param ecoInfo - Answer of `hh getEcoInfo`
 */
export function doorOpenings(ecoInfo: unknown): Map<string, DoorStats> {
    const doors = new Map<string, DoorStats>();
    const raw = isRecord(ecoInfo) ? ecoInfo.doorOpenings : undefined;
    if (Array.isArray(raw)) {
        raw.forEach((door, i) => isRecord(door) && doors.set(`door${i}`, door));
    } else if (isRecord(raw)) {
        for (const key of Object.keys(raw).sort()) {
            const door = raw[key];
            if (isRecord(door)) {
                doors.set(key.replace(/[^A-Za-z0-9\-_]/g, "_"), {
                    today: door.today as DoorStats["today"],
                    sevenDayAverage: (door["7DayAvg"] ?? door.sevenDayAverage) as DoorStats["sevenDayAverage"],
                    thirtyDayAverage: (door["30DayAvg"] ?? door.thirtyDayAverage) as DoorStats["thirtyDayAverage"],
                });
            }
        }
    }
    return doors;
}

/**
 * The appliance-wide functions of fridges and wine coolers: `functions.*` (PartyCooling and the modes) and
 * `doors.<door>.*` (door openings).
 */
export class CoolingExtension implements ZoneExtension {
    public readonly folders = { doors: ZONE_TEXTS.doors };
    private readonly client: ApplianceClient;
    private modes: Mode[] = [];
    private readonly modeValues = new Map<Mode, string>();
    private hasDoors = false;
    private doors = new Map<string, DoorStats>();
    private readonly ecoInfo: () => unknown;

    /**
     * @param client - Client of the Appliance
     * @param ecoInfo - The answer of `hh getEcoInfo` of the current poll (read once per poll for the Eco info and
     *   the door openings), `undefined` if the Appliance didn't answer it
     */
    public constructor(client: ApplianceClient, ecoInfo: () => unknown) {
        this.client = client;
        this.ecoInfo = ecoInfo;
    }

    /** Finds the modes the Appliance answers and whether it reports door openings. */
    public async setup(): Promise<void> {
        for (const mode of ALL_MODES) {
            const raw = await this.optional(this.client.commandText("hh", `getcmd${mode}`, { attempts: 1 }));
            if (raw !== undefined) {
                this.modes.push(mode);
                this.modeValues.set(mode, raw.trim());
            }
        }
        this.doors = doorOpenings(this.ecoInfo());
        this.hasDoors = this.doors.size > 0;
    }

    /** Reads the modes and takes the door openings from the Eco info of this poll. */
    public async read(): Promise<void> {
        for (const mode of this.modes) {
            const raw = await this.optional(this.client.commandText("hh", `getcmd${mode}`));
            if (raw !== undefined) {
                this.modeValues.set(mode, raw.trim());
            }
        }
        if (this.hasDoors) {
            const ecoInfo = this.ecoInfo();
            if (ecoInfo !== undefined) {
                this.doors = doorOpenings(ecoInfo);
            }
        }
    }

    /** The temperature unit (`°C` or `°F`) from the mode TemperatureUnit, if the Appliance has it. */
    public temperatureUnit(): string | undefined {
        const unit = this.modeValues.get("TemperatureUnit");
        return unit === undefined ? undefined : unit.includes("F") ? "°F" : "°C";
    }

    /**
     * The channels of the functions (PartyCooling, modes) and the door openings.
     *
     * @param zones - The Zones
     * @param context - Zone context
     */
    public channels(zones: Map<string, ProgramEntry>, context: ZoneContext): Map<string, DynamicChannel> {
        const channels = new Map<string, DynamicChannel>();
        const states: Record<string, DynamicState> = {};
        const party = [...zones].find(([, entry]) => param(entry, PARTY_KEY));
        if (party) {
            Object.assign(states, timedFunction("functions", PARTY_KEY, party[0], party[1], context));
        }
        for (const mode of this.modes) {
            Object.assign(states, this.modeState(mode));
        }
        if (Object.keys(states).length > 0) {
            channels.set("functions", { name: ZONE_TEXTS.functions, states });
        }
        let index = 0;
        for (const [id, door] of this.doors) {
            index++;
            channels.set(`doors.${id}`, { name: numbered(ZONE_TEXTS.door, index), states: doorStates(door) });
        }
        return channels;
    }

    private modeState(mode: Mode): Record<string, DynamicState> {
        const raw = this.modeValues.get(mode);
        const write = (text: string) => async (): Promise<void> => {
            await this.client.commandText("hh", `setcmd${mode}`, { value: text });
        };
        const switchMode = SWITCH_MODES[mode];
        if (switchMode) {
            return {
                [switchMode.id]: {
                    common: { name: switchMode.name, type: "boolean", role: switchMode.role, read: true, write: true },
                    value: modeIsOn(raw),
                    write: val => write(val ? "true" : "false")(),
                },
            };
        }
        if (mode === "SabbatMode") {
            return {
                sabbath: {
                    common: { name: ZONE_TEXTS.sabbath, type: "boolean", role: "indicator", read: true, write: false },
                    value: modeIsOn(raw),
                },
            };
        }
        if (mode === "TemperatureUnit") {
            return {
                temperatureUnit: {
                    common: {
                        name: ZONE_TEXTS.temperatureUnit,
                        type: "string",
                        role: "level.mode.temperatureunit",
                        states: { "°C": "°C", "°F": "°F" },
                        read: true,
                        write: true,
                    },
                    value: this.temperatureUnit() ?? null,
                    write: val => write(String(val).includes("F") ? "°F" : "°C")(),
                },
            };
        }
        const level = Number(raw);
        return {
            illumination: {
                common: {
                    name: ZONE_TEXTS.illumination,
                    type: "number",
                    role: "level",
                    min: 0,
                    max: 5,
                    step: 1,
                    read: true,
                    write: true,
                },
                value: raw !== undefined && raw !== "" && Number.isFinite(level) ? level : null,
                write: val => write(String(Math.min(5, Math.max(0, Math.round(Number(val) || 0)))))(),
            },
        };
    }

    /**
     * Returns undefined when the Appliance refuses or doesn't know the command.
     *
     * @param request - The running request
     */
    private async optional<T>(request: Promise<T>): Promise<T | undefined> {
        try {
            return await request;
        } catch (e) {
            if (e instanceof ApplianceError && (e.kind === "refused" || e.kind === "invalidAnswer")) {
                return undefined;
            }
            throw e;
        }
    }
}

/**
 * The states of one door: openings and open duration (seconds) today and on average over 7 and 30 days.
 *
 * @param door - The door's statistics
 */
function doorStates(door: DoorStats): Record<string, DynamicState> {
    const states: Record<string, DynamicState> = {};
    const periods = [
        ["Today", door.today, ZONE_TEMPLATES.openingsToday, ZONE_TEMPLATES.openToday],
        ["SevenDays", door.sevenDayAverage, ZONE_TEMPLATES.openingsSevenDays, ZONE_TEMPLATES.openSevenDays],
        ["ThirtyDays", door.thirtyDayAverage, ZONE_TEMPLATES.openingsThirtyDays, ZONE_TEMPLATES.openThirtyDays],
    ] as const;
    for (const [suffix, stats, openingsName, openName] of periods) {
        states[`openings${suffix}`] = {
            common: {
                name: fill(openingsName, ZONE_TEXTS.door),
                type: "number",
                role: "value",
                min: 0,
                read: true,
                write: false,
            },
            value: num(stats?.amount) ?? null,
        };
        states[`open${suffix}`] = {
            common: {
                name: fill(openName, ZONE_TEXTS.door),
                type: "number",
                role: "value.interval",
                unit: "s",
                min: 0,
                read: true,
                write: false,
            },
            value: num(stats?.duration) ?? null,
        };
    }
    return states;
}
