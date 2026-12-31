/**
 * Ovens and steamers: the oven Zone (cavity and food probe temperatures, door, preheating, light), the
 * kitchen timer and the warming drawer, each a Zone of its own (`zones.cookingChamber1`, `zones.countdown1`,
 * `zones.warmingDrawer1`). Values of the oven Zone only show while a program runs.
 */
import { versionAtLeast } from "./api-version.ts";
import type { ProgramEntry } from "./appliance-client.ts";
import type { DynamicChannel, DynamicState } from "./dynamic-objects.ts";
import { OVEN_TEXTS } from "./oven-texts.ts";
import { numbered, ZONE_TEXTS } from "./zone-texts.ts";
import { formatValue, num, param, type ZoneContext, type ZoneHandler } from "./zones.ts";

/** Ovens always report temperatures in °C. */
const OVEN_UNIT = "°C";
/** The program that runs the kitchen timer of an oven. */
const TIMER_PROGRAM = 9000;
/** The program of the warming drawer. */
const WARMING_DRAWER_PROGRAM = 103;

/**
 * A field of a Zone parameter, e.g. `act` of `doorStatus`.
 *
 * @param entry - The Zone's entry
 * @param key - The parameter
 * @param field - `act`, `set`, `min`, `max` or `step`
 */
function field(entry: ProgramEntry, key: string, field: "act" | "set" | "min" | "max" | "step"): unknown {
    return param(entry, key)?.[field];
}

/**
 * Whether the Appliance lets you switch a parameter on and off (`options` lists `true` and `false`).
 *
 * @param entry - The Zone's entry
 * @param key - The parameter, e.g. `light`
 */
function canToggle(entry: ProgramEntry, key: string): boolean {
    const options = param(entry, key)?.options;
    return Array.isArray(options) && options.includes(true) && options.includes(false);
}

/**
 * The status of the Zone's program (`active`, `paused`, `timed`, `selected`, `idle`, `locked`).
 *
 * @param entry - The Zone's entry
 */
function zoneStatus(entry: ProgramEntry): string | null {
    return typeof entry.status === "string" ? entry.status : null;
}

/**
 * Minutes until the Zone's program ends: `endtime`, else the `duration` left while it runs; null while idle.
 *
 * @param entry - The Zone's entry
 */
export function remainingMinutes(entry: ProgramEntry): number | null {
    const status = zoneStatus(entry);
    if (status === null || status === "idle") {
        return null;
    }
    const positive = (v: unknown): number | undefined => {
        const n = num(v);
        return n !== undefined && n > 0 ? n : undefined;
    };
    let seconds = positive(field(entry, "endtime", "act")) ?? positive(field(entry, "endtime", "set"));
    if (seconds === undefined && status === "active") {
        seconds = positive(field(entry, "duration", "act"));
    }
    return seconds === undefined ? null : Math.ceil(seconds / 60);
}

/**
 * The states of a Zone that runs programs: its status and the time left.
 *
 * @param entry - The Zone's entry
 */
function programStates(entry: ProgramEntry): Record<string, DynamicState> {
    return {
        status: {
            common: { name: OVEN_TEXTS.status, type: "string", role: "text", read: true, write: false },
            value: zoneStatus(entry),
        },
        remaining: {
            common: {
                name: OVEN_TEXTS.remaining,
                type: "number",
                role: "value.interval",
                unit: "min",
                min: 0,
                read: true,
                write: false,
            },
            value: remainingMinutes(entry),
        },
    };
}

function temperature(name: ioBroker.Translated, value: unknown): DynamicState {
    return {
        common: { name, type: "number", role: "value.temperature", unit: OVEN_UNIT, read: true, write: false },
        value: num(value) ?? null,
    };
}

function text(name: ioBroker.Translated, value: unknown): DynamicState {
    return {
        common: { name, type: "string", role: "text", read: true, write: false },
        value: typeof value === "string" ? value : null,
    };
}

/**
 * The oven Zone `zones.<zone>` (the Appliance calls it `cookingChamber<n>`) of an oven or steamer.
 *
 * @param zone - Zone name, e.g. `cookingChamber1`
 * @param entry - The Zone's entry
 * @param context - Zone context
 */
const ovenZone: ZoneHandler = (zone: string, entry: ProgramEntry, context: ZoneContext): DynamicChannel => {
    const door = field(entry, "doorStatus", "act");
    const probe = field(entry, "probeInserted", "act") ?? field(entry, "probeInserted", "set");
    const states: Record<string, DynamicState> = {
        temperature: temperature(OVEN_TEXTS.temperature, field(entry, "temp", "act")),
        targetTemperature: temperature(OVEN_TEXTS.targetTemperature, field(entry, "temp", "set")),
        probeTemperature: temperature(OVEN_TEXTS.probeTemperature, field(entry, "probetemp", "act")),
        probeTargetTemperature: temperature(OVEN_TEXTS.probeTargetTemperature, field(entry, "probetemp", "set")),
        probeInserted: {
            common: { name: OVEN_TEXTS.probeInserted, type: "boolean", role: "indicator", read: true, write: false },
            value: typeof probe === "boolean" ? probe : null,
        },
        doorOpen: {
            common: { name: ZONE_TEXTS.doorOpen, type: "boolean", role: "sensor.door", read: true, write: false },
            value: typeof door === "string" ? door === "open" : null,
        },
        doorStatus: text(OVEN_TEXTS.doorStatus, door),
        preheatStatus: text(OVEN_TEXTS.preheatStatus, field(entry, "preheatStatus", "act")),
        ...programStates(entry),
        stop: stopButton(zone, context),
    };
    if (canToggle(entry, "light")) {
        const light = field(entry, "light", "act") ?? field(entry, "light", "set");
        states.light = {
            common: { name: OVEN_TEXTS.light, type: "boolean", role: "switch.light", read: true, write: true },
            value: typeof light === "boolean" ? light : null,
            write: val => context.setZone(zone, { light: Boolean(val) }),
        };
    }
    return { name: numbered(OVEN_TEXTS.oven, zone.replace(/^\D+/, "") || "1"), states };
};

/**
 * The stop button of a Zone: ends its program and leaves the other Zones alone (`{"zone":…,"status":"idle"}`).
 *
 * @param zone - Zone name
 * @param context - Zone context
 */
function stopButton(zone: string, context: ZoneContext): DynamicState {
    return {
        common: { name: OVEN_TEXTS.stop, type: "boolean", role: "button.stop", read: false, write: true },
        write: () => context.setZone(zone, { status: "idle" }),
    };
}

/**
 * The kitchen timer `zones.<zone>` (e.g. `countdown1`): the minutes left, writable to start it, 0 stops it, and
 * whether it rings. Ovens start it like the V-ZUG app (program 9000 with `status: active`), fridges take the
 * duration in seconds as text.
 *
 * @param zone - Zone name
 * @param entry - The Zone's entry
 * @param context - Zone context
 */
const kitchenTimer: ZoneHandler = (zone: string, entry: ProgramEntry, context: ZoneContext): DynamicChannel => {
    const set = num(field(entry, "duration", "set")) ?? 0;
    const left = num(field(entry, "duration", "act"));
    const idle = zoneStatus(entry) === "idle";
    const minutesLeft = !idle && set > 0 && left !== undefined ? Math.ceil(Math.max(0, left) / 60) : 0;
    const maxSeconds = num(field(entry, "duration", "max"));
    return {
        name: numbered(OVEN_TEXTS.timer, zone.replace(/^\D+/, "") || "1"),
        states: {
            duration: {
                common: {
                    name: OVEN_TEXTS.timerDuration,
                    type: "number",
                    role: "level.timer",
                    unit: "min",
                    min: 0,
                    max: maxSeconds !== undefined ? Math.floor(maxSeconds / 60) : 595,
                    step: 1,
                    read: true,
                    write: true,
                },
                value: minutesLeft,
                write: async val => {
                    const minutes = Math.max(0, Math.round(Number(val) || 0));
                    if (context.cooling) {
                        await context.setZone(zone, { duration: formatValue(minutes * 60) });
                    } else if (minutes === 0) {
                        await context.setZone(zone, { status: "idle" });
                    } else {
                        await context.setZone(zone, {
                            id: TIMER_PROGRAM,
                            status: "active",
                            duration: minutes * 60,
                        });
                    }
                },
            },
            ringing: {
                common: {
                    name: OVEN_TEXTS.ringing,
                    type: "boolean",
                    role: "indicator.alarm",
                    read: true,
                    write: false,
                },
                value: idle && left === 0,
            },
        },
    };
};

/**
 * The warming drawer `zones.<zone>`: the duration of the next start (kept in ioBroker, minutes), start and stop
 * buttons, its status and the time left. Start selects program 103 like the V-ZUG app.
 *
 * @param zone - Zone name, e.g. `warmingDrawer1`
 * @param entry - The Zone's entry
 * @param context - Zone context
 */
const warmingDrawer: ZoneHandler = (zone: string, entry: ProgramEntry, context: ZoneContext): DynamicChannel => {
    const duration = param(entry, "duration");
    const minutes = (v: unknown, def: number): number => {
        const n = num(v);
        return n !== undefined ? Math.round(n / 60) : def;
    };
    const min = minutes(duration?.min, 30);
    const max = Math.max(min, minutes(duration?.max, 720));
    const def = Math.min(max, Math.max(min, minutes(duration?.set, 120)));
    const settingId = `zones.${zone}.duration`;
    const name = numbered(OVEN_TEXTS.warmingDrawer, zone.replace(/^\D+/, "") || "1");
    // like the Home Assistant integration: the warming drawer can be started over the network from hh API 1.5
    // (an unknown version is tried)
    if (!versionAtLeast(context.hhApiVersion, [1, 5], "new")) {
        return { name, states: { stop: stopButton(zone, context), ...programStates(entry) } };
    }
    return {
        name,
        states: {
            duration: {
                common: {
                    name: OVEN_TEXTS.drawerDuration,
                    type: "number",
                    role: "level.timer",
                    unit: "min",
                    min,
                    max,
                    step: Math.max(1, minutes(duration?.step, 1)),
                    def,
                    read: true,
                    write: true,
                },
                setting: { def },
            },
            start: {
                common: { name: OVEN_TEXTS.start, type: "boolean", role: "button.start", read: false, write: true },
                write: async (_val, writeContext) => {
                    const chosen = await writeContext.setting(settingId);
                    await context.setZone(zone, {
                        id: WARMING_DRAWER_PROGRAM,
                        duration: Math.round(chosen * 60),
                        status: "selected",
                    });
                },
            },
            stop: stopButton(zone, context),
            ...programStates(entry),
        },
    };
};

/** Zone handlers of ovens and steamers (also the kitchen timer of fridges). */
export const OVEN_ZONES: Partial<Record<"oven" | "timer" | "warmingDrawer", ZoneHandler>> = {
    oven: ovenZone,
    timer: kitchenTimer,
    warmingDrawer,
};
