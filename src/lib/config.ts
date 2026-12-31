/**
 * Turns the adapter config (`native` of the instance) into the options of the Appliance modules.
 */
import type { ApplianceConnection } from "./appliance-client.ts";
import type { ManagerOptions } from "./appliance-manager.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** Largest delay that `setTimeout()` accepts; Node.js replaces a longer one with 1 ms. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/** Default, minimum and maximum (in the unit of the setting) and unit of each polling interval. */
const INTERVALS = {
    intervalRunning: { default: 30, min: 10, max: 3600, unitMs: SECOND },
    intervalIdle: { default: 60, min: 10, max: 3600, unitMs: SECOND },
    intervalUnreachable: { default: 5, min: 1, max: 1440, unitMs: MINUTE },
    intervalSettings: { default: 60, min: 5, max: 1440, unitMs: MINUTE },
    intervalFirmware: { default: 6, min: 1, max: 168, unitMs: HOUR },
};

function intervalMs(config: ioBroker.AdapterConfig, key: keyof typeof INTERVALS): number {
    const { default: def, min, max, unitMs } = INTERVALS[key];
    const raw = Number(config[key]);
    const value = Number.isFinite(raw) ? raw : def;
    return Math.min(Math.min(Math.max(value, min), max) * unitMs, MAX_TIMEOUT_MS);
}

/**
 * Options of the Appliance manager.
 *
 * @param config - The adapter config
 * @param decrypt - Decrypts the password column of the Appliance table (admin encrypts it, `adapter.decrypt()`)
 */
export function managerOptionsFromConfig(
    config: ioBroker.AdapterConfig,
    decrypt: (value: string) => string = value => value,
): ManagerOptions {
    const rows = Array.isArray(config.appliances) ? config.appliances : [];
    return {
        appliances: rows
            .map(row => connectionOf(row, decrypt))
            .filter((row): row is ApplianceConnection => row !== undefined),
        intervals: {
            runningMs: intervalMs(config, "intervalRunning"),
            idleMs: intervalMs(config, "intervalIdle"),
            unreachableMs: intervalMs(config, "intervalUnreachable"),
            firmwareMs: intervalMs(config, "intervalFirmware"),
        },
        settingsMs: intervalMs(config, "intervalSettings"),
    };
}

function connectionOf(
    row: Partial<ioBroker.ApplianceConfig> | undefined,
    decrypt: (value: string) => string,
): ApplianceConnection | undefined {
    const host = typeof row?.host === "string" ? row.host.trim() : "";
    if (host === "") {
        return undefined;
    }
    const remoteStart = row?.remoteStart === true ? { remoteStart: true } : {};
    const username = typeof row?.username === "string" ? row.username.trim() : "";
    if (username === "") {
        return { host, ...remoteStart };
    }
    const password = typeof row?.password === "string" && row.password !== "" ? decrypt(row.password) : "";
    return { host, username, password, ...remoteStart };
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
