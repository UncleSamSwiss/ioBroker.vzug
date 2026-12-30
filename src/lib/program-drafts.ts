/**
 * Program drafts: which parameters a Program accepts (from the Appliance's `getProgram {"id":N}` answer), how
 * draft values are kept valid, and what `setProgram` gets sent. Pure functions, used for every Appliance type
 * that accepts programs.
 */
import { isRecord, type ProgramEntry } from "./appliance-client.ts";
import { PARAMETER_TEXTS } from "./program-texts.ts";

export type DraftValue = number | boolean | string;

/** One parameter of a Program draft, e.g. `{"set":false,"options":[true,false]}` → a switch. */
export interface DraftParameter {
    /** The Appliance's key, e.g. `rinsePlus`; also the state ID. */
    key: string;
    common: Omit<ioBroker.StateCommon, "name"> & { name: ioBroker.StringOrTranslated };
    /** The Appliance's default value. */
    defaultValue: DraftValue;
}

/** The start delay of a dishwasher (seconds); sent only when it is not 0. */
const START_DELAY_KEY = "starttime";

/** Keys appliances before hh API 1.5 accept in `setProgram`, one per request, in this order (like the V-ZUG app). */
const LEGACY_PROGRAM_KEYS = ["id", "duration", "temp", "templevel", "probetemp", "mw", "mwlevel"];

/**
 * Returns the parameters a Program accepts: values with on/off or other `options`, and numbers with a `min`
 * and `max`. Values the Appliance doesn't let you change (only `set` or `act`) are not part of the draft.
 *
 * @param details - The Appliance's answer for the Program
 */
export function draftParameters(details: ProgramEntry): DraftParameter[] {
    const parameters: DraftParameter[] = [];
    for (const [key, value] of Object.entries(details)) {
        if (!isRecord(value) || !/^[A-Za-z0-9_-]+$/.test(key)) {
            continue;
        }
        const parameter = toParameter(key, value);
        if (parameter) {
            parameters.push(parameter);
        }
    }
    return parameters;
}

function toParameter(key: string, value: Record<string, unknown>): DraftParameter | undefined {
    const name = PARAMETER_TEXTS[key] ? { ...PARAMETER_TEXTS[key] } : key;
    const options = Array.isArray(value.options) ? value.options : undefined;
    if (options?.includes(true) && options.includes(false)) {
        return {
            key,
            common: { name, type: "boolean", role: "switch", read: true, write: true },
            defaultValue: value.set === true,
        };
    }
    if (options && options.length > 1) {
        const values = options.filter((o): o is string | number => typeof o === "string" || typeof o === "number");
        if (values.length !== options.length) {
            return undefined;
        }
        const type = typeof values[0] === "number" ? "number" : "string";
        const states = Object.fromEntries(values.map(v => [String(v), String(v)]));
        const set = values.find(v => v === value.set);
        return {
            key,
            common: { name, type, role: "level.mode", read: true, write: true, states },
            defaultValue: set ?? values[0],
        };
    }
    const min = asNumber(value.min);
    const max = asNumber(value.max);
    if (min === undefined || max === undefined || max <= min) {
        return undefined;
    }
    const step = asNumber(value.step);
    const common: DraftParameter["common"] = { name, type: "number", role: "level", read: true, write: true, min, max };
    if (step !== undefined && step > 0) {
        common.step = step;
    }
    if (key === "temp" || key === "probetemp") {
        common.role = "level.temperature";
        common.unit = "°C";
    } else if (key === "duration" || key === START_DELAY_KEY) {
        common.role = "level.timer";
        common.unit = "s";
    }
    const parameter: DraftParameter = { key, common, defaultValue: min };
    parameter.defaultValue = validDraftValue(parameter, asNumber(value.set) ?? min);
    return parameter;
}

/**
 * Returns a valid value for a parameter: a number within min and max (rounded to the step), a boolean, or one
 * of the options. Values that can't be made valid become the default.
 *
 * @param parameter - The parameter
 * @param value - The value to check, e.g. a user's draft value
 */
export function validDraftValue(parameter: DraftParameter, value: unknown): DraftValue {
    const { common } = parameter;
    if (common.type === "boolean") {
        return typeof value === "boolean" ? value : parameter.defaultValue;
    }
    if (common.states && typeof common.states === "object" && !Array.isArray(common.states)) {
        const options = Object.keys(common.states);
        const text = typeof value === "number" || typeof value === "string" ? String(value) : undefined;
        if (text === undefined || !options.includes(text)) {
            return parameter.defaultValue;
        }
        return common.type === "number" ? Number(text) : text;
    }
    const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
    if (typeof number !== "number" || !Number.isFinite(number)) {
        return parameter.defaultValue;
    }
    const min = common.min ?? -Infinity;
    const max = common.max ?? Infinity;
    let result = Math.min(max, Math.max(min, number));
    if (common.step && Number.isFinite(min)) {
        result = min + Math.round((result - min) / common.step) * common.step;
        if (result > max) {
            result -= common.step;
        }
    }
    return result;
}

/**
 * Returns the `setProgram` object for a Program with its draft values: `{"id":50,"rinsePlus":true,…}`.
 * The start delay is only sent when it is not 0.
 *
 * @param programId - Program ID
 * @param values - Parameter key → draft value
 */
export function programCommand(programId: number, values: Record<string, DraftValue>): Record<string, unknown> {
    const command: Record<string, unknown> = { id: programId };
    for (const [key, value] of Object.entries(values)) {
        if (key === START_DELAY_KEY && !value) {
            continue;
        }
        command[key] = value;
    }
    return command;
}

/**
 * Returns the `setProgram` requests for a command: the whole object from hh API 1.5 on; before that one value
 * per request, only the keys these Appliances accept, in the V-ZUG app's order, and only values that are set.
 *
 * @param command - The `setProgram` object
 * @param hhApiVersion - Version of the Appliance's `hh` API, e.g. `1.8.0`
 */
export function setProgramRequests(
    command: Record<string, unknown>,
    hhApiVersion: string | undefined,
): Record<string, unknown>[] {
    if (versionAtLeast(hhApiVersion, [1, 5, 0])) {
        return [command];
    }
    return LEGACY_PROGRAM_KEYS.filter(key => Boolean(command[key])).map(key => ({ [key]: command[key] }));
}

/**
 * Whether a version like `1.8.0` is at least the given one; an unknown version counts as old.
 *
 * @param version - Version text
 * @param minimum - Minimum version as numbers
 */
export function versionAtLeast(version: string | undefined, minimum: number[]): boolean {
    if (!version) {
        return false;
    }
    const parts = version.split(".").map(p => parseInt(p, 10) || 0);
    for (let i = 0; i < minimum.length; i++) {
        const part = parts[i] ?? 0;
        if (part !== minimum[i]) {
            return part > minimum[i];
        }
    }
    return true;
}

function asNumber(value: unknown): number | undefined {
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
