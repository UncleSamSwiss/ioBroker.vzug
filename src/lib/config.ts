/**
 * Turns the adapter config (`native` of the instance) into the options of the Appliance modules.
 */
import type { ManagerOptions } from "./appliance-manager.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** Default, minimum (in the unit of the setting) and unit of each polling interval. */
const INTERVALS = {
    intervalRunning: { default: 30, min: 10, unitMs: SECOND },
    intervalIdle: { default: 60, min: 10, unitMs: SECOND },
    intervalUnreachable: { default: 5, min: 1, unitMs: MINUTE },
    intervalSettings: { default: 60, min: 5, unitMs: MINUTE },
    intervalFirmware: { default: 6, min: 1, unitMs: HOUR },
};

function intervalMs(config: ioBroker.AdapterConfig, key: keyof typeof INTERVALS): number {
    const { default: def, min, unitMs } = INTERVALS[key];
    const raw = Number(config[key]);
    const value = Number.isFinite(raw) ? raw : def;
    return Math.max(value, min) * unitMs;
}

/**
 * Options of the Appliance manager.
 *
 * @param config - The adapter config
 */
export function managerOptionsFromConfig(config: ioBroker.AdapterConfig): ManagerOptions {
    const rows = Array.isArray(config.appliances) ? config.appliances : [];
    return {
        appliances: rows
            .map(row => ({ host: typeof row?.host === "string" ? row.host.trim() : "" }))
            .filter(row => row.host !== ""),
        intervals: {
            runningMs: intervalMs(config, "intervalRunning"),
            idleMs: intervalMs(config, "intervalIdle"),
            unreachableMs: intervalMs(config, "intervalUnreachable"),
            firmwareMs: intervalMs(config, "intervalFirmware"),
        },
    };
}

/**
 * Polling intervals of the User settings and the firmware (used by later features).
 *
 * @param config - The adapter config
 */
export function settingsIntervalsFromConfig(config: ioBroker.AdapterConfig): {
    settingsMs: number;
    firmwareMs: number;
} {
    return {
        settingsMs: intervalMs(config, "intervalSettings"),
        firmwareMs: intervalMs(config, "intervalFirmware"),
    };
}
