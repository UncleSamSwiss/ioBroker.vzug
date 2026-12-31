/**
 * Turns the Appliance's status answers into the program state shown in ioBroker.
 */
import { isRecord, type AiDeviceStatus, type ProgramEntry, type ProgramValue } from "./appliance-client.ts";

/** `idle`: no program; `running`: Running program; `finished`: Finished program (still kept by the Appliance). */
export type ProgramState = "idle" | "running" | "finished";

export interface ProgramStatus {
    state: ProgramState;
    /** Name of the Running program, empty when idle. */
    program: string;
    /** Status text of the Appliance, e.g. "Final spin", empty when idle. */
    statusText: string;
    /** Remaining time in minutes; null when the Appliance reports none. */
    remainingMinutes: number | null;
    /** AddWash flag of the Running program; null when the Appliance doesn't report it. */
    addWash: boolean | null;
    /** Hygiene flag; null when the Appliance doesn't report it. */
    hygiene: boolean | null;
}

/**
 * Parses an end time like `0h18` or `2h05` into minutes. Returns null for an empty or unknown text.
 *
 * @param end - `ProgramEnd.End` of `ai getDeviceStatus`
 */
export function parseRemainingMinutes(end: string): number | null {
    const match = /^\s*(\d+)h(\d+)/i.exec(end);
    if (!match) {
        return null;
    }
    return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Derives the program status. The Appliance reports `Inactive: "false"` and program status `active` both
 * while a program runs and while it keeps a Finished program; the remaining time 0 (end `0h00`) tells them apart.
 * A Program that was only sent and waits to be started (program status `selected`) also has `Inactive: "false"`:
 * it counts as idle.
 *
 * @param device - Answer of `ai getDeviceStatus`
 * @param programs - Answer of `hh getProgram`
 */
export function deriveProgramStatus(device: AiDeviceStatus, programs: ProgramEntry[]): ProgramStatus {
    const program = programs.find(p => p.zone === undefined) ?? programs[0];
    const addWash = flag(program?.addWash);
    const hygiene = flag(program?.hygiene);
    if (device.Inactive === "true" || program?.status === "selected") {
        return { state: "idle", program: "", statusText: "", remainingMinutes: null, addWash, hygiene };
    }
    let remainingMinutes = parseRemainingMinutes(device.ProgramEnd.End);
    if (remainingMinutes === null) {
        const duration = program?.duration;
        if (isProgramValue(duration) && typeof duration.act === "number") {
            remainingMinutes = Math.ceil(duration.act / 60);
        }
    }
    return {
        state: remainingMinutes === 0 ? "finished" : "running",
        program: device.Program,
        statusText: device.Status,
        remainingMinutes,
        addWash,
        hygiene,
    };
}

function isProgramValue(value: unknown): value is ProgramValue {
    return isRecord(value);
}

/**
 * `act`, else `set`, if it is a boolean.
 *
 * @param value - A program value like `{"act":true}`
 */
function flag(value: unknown): boolean | null {
    if (!isProgramValue(value)) {
        return null;
    }
    const v = value.act ?? value.set;
    return typeof v === "boolean" ? v : null;
}
