/**
 * Definitions of the objects below an Appliance's device (see ADR 0001 for the ID layout).
 */
import { APPLIANCE_TYPES, PROGRAM_STATES, TEXTS } from "./texts.ts";

/** Common part of a state object, without `name`. */
export type StateDefinition = Omit<ioBroker.StateCommon, "name"> & { name: ioBroker.StringOrTranslated };

export interface ChannelDefinition {
    id: string;
    name: ioBroker.StringOrTranslated;
    states: Record<string, StateDefinition>;
}

const text = (name: ioBroker.StringOrTranslated, role = "text"): StateDefinition => ({
    name,
    type: "string",
    role,
    read: true,
    write: false,
});

const indicator = (name: ioBroker.StringOrTranslated, role = "indicator"): StateDefinition => ({
    name,
    type: "boolean",
    role,
    read: true,
    write: false,
});

const button = (name: ioBroker.StringOrTranslated): StateDefinition => ({
    name,
    type: "boolean",
    role: "button",
    read: false,
    write: true,
});

/** `info.*`: what the Appliance is and whether it is reachable. */
export const INFO_CHANNEL = {
    id: "info",
    name: TEXTS.information,
    states: {
        model: text(TEXTS.model, "info.model"),
        type: { ...text(TEXTS.applianceType), states: APPLIANCE_TYPES },
        serial: text(TEXTS.serial, "info.serial"),
        articleNumber: text(TEXTS.articleNumber),
        reachable: indicator(TEXTS.reachable, "indicator.reachable"),
        unreachable: indicator(TEXTS.unreachable, "indicator.maintenance.unreach"),
        refresh: button(TEXTS.refresh),
    },
} satisfies ChannelDefinition;

/** `status.*`: the Running program. */
export const STATUS_CHANNEL = {
    id: "status",
    name: TEXTS.status,
    states: {
        program: text(TEXTS.program),
        statusText: text(TEXTS.statusText, "info.status"),
        state: { ...text(TEXTS.programState), states: PROGRAM_STATES },
        endTime: { name: TEXTS.endTime, type: "number", role: "date.end", read: true, write: false },
        remaining: {
            name: TEXTS.remaining,
            type: "number",
            role: "value.interval",
            unit: "min",
            min: 0,
            read: true,
            write: false,
        },
        addWash: indicator(TEXTS.addWash),
        hygiene: indicator(TEXTS.hygiene),
    },
} satisfies ChannelDefinition;

/**
 * Returns the device ID of an Appliance: its serial number with spaces and other characters that are not
 * allowed in IDs replaced by `_`.
 *
 * @param serial - Serial number, e.g. `12345 678901`
 */
export function deviceIdOf(serial: string): string {
    return serial.trim().replace(/[^A-Za-z0-9\-_]/g, "_");
}
