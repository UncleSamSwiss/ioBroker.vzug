/**
 * Appliance info: the Eco info (`eco.*`), the last push notification, the cloud status, the V-ZUG-Home mode and
 * the errors on the display (`info.*`) of one Appliance.
 *
 * Every command is optional: an Appliance that refuses one (older API, not supported) keeps the last values, and
 * only an unreachable Appliance fails the poll.
 */
import type { AdapterPort } from "./adapter-port.ts";
import { ApplianceError, isRecord, type ApplianceClient, type ApplianceMeta } from "./appliance-client.ts";
import { INFO_TEXTS, VZUG_HOME_MODES } from "./texts-info.ts";

type StateCommon = Omit<ioBroker.StateCommon, "name"> & { name: ioBroker.StringOrTranslated };

/** Eco info categories and fields of `hh getEcoInfo` that become states, with their units. */
const ECO_CATEGORIES = { water: "l", energy: "kWh" } as const;
const ECO_FIELDS = ["total", "average", "program", "lastMonth", "lastYear"] as const;

type EcoCategory = keyof typeof ECO_CATEGORIES;
type EcoField = (typeof ECO_FIELDS)[number];

/** One Eco info value, e.g. `energyTotal` = 48.9 kWh. */
export interface EcoValue {
    /** State ID below `eco`, e.g. `energyTotal`. */
    id: string;
    category: EcoCategory;
    field: EcoField;
    value: number;
}

/**
 * Parses the answer of `hh getEcoInfo`. An answer whose water and energy totals are both 0 is empty: some
 * Appliances answer zeros now and then, and the last values stay valid.
 *
 * @param answer - The parsed answer
 */
export function parseEcoInfo(answer: unknown): EcoValue[] {
    if (!isRecord(answer)) {
        return [];
    }
    const values: EcoValue[] = [];
    let totals = 0;
    for (const category of Object.keys(ECO_CATEGORIES) as EcoCategory[]) {
        const metric = answer[category];
        if (!isRecord(metric)) {
            continue;
        }
        for (const field of ECO_FIELDS) {
            const value = metric[field];
            if (typeof value === "number" && Number.isFinite(value)) {
                values.push({ id: `${category}${field[0].toUpperCase()}${field.slice(1)}`, category, field, value });
                if (field === "total") {
                    totals += Math.abs(value);
                }
            }
        }
    }
    return totals === 0 ? [] : values;
}

/** The newest push notification. */
export interface PushNotification {
    message: string;
    /** Epoch milliseconds, `null` if the Appliance sent no valid date. */
    time: number | null;
}

/**
 * Parses the answer of `ai getLastPUSHNotifications` (newest first); `null` when there is none.
 *
 * @param answer - The parsed answer
 */
export function parseLastNotification(answer: unknown): PushNotification | null {
    if (!Array.isArray(answer)) {
        return null;
    }
    const first: unknown = answer[0];
    if (!isRecord(first)) {
        return null;
    }
    const time = typeof first.date === "string" ? Date.parse(first.date) : NaN;
    return {
        message: typeof first.message === "string" ? first.message : "",
        time: Number.isNaN(time) ? null : time,
    };
}

/**
 * Parses the answer of `ai getCloudStatus`: its `status` (e.g. `connected`), or `disabled` when the cloud is off.
 *
 * @param answer - The parsed answer
 */
export function parseCloudStatus(answer: unknown): string | null {
    if (!isRecord(answer)) {
        return null;
    }
    if (answer.enabled === false) {
        return "disabled";
    }
    return typeof answer.status === "string" ? answer.status : null;
}

/**
 * Parses the answer of `hh getZHMode`: 0 off, 1 display only, 2 operate and display; `null` for anything else.
 *
 * @param answer - The parsed answer
 */
export function parseVzugHomeMode(answer: unknown): number | null {
    const value = isRecord(answer) ? answer.value : undefined;
    return value === 0 || value === 1 || value === 2 ? value : null;
}

/**
 * Parses the errors shown on the display from `hh getDeviceStatus` (`displayedErrors`, older firmware `errors`).
 *
 * @param answer - The parsed answer
 */
export function parseDisplayedErrors(answer: unknown): string[] {
    if (!isRecord(answer)) {
        return [];
    }
    const displayed = answer.displayedErrors;
    const errors = Array.isArray(displayed) && displayed.length > 0 ? displayed : answer.errors;
    return Array.isArray(errors) ? errors.map(e => (typeof e === "string" ? e : JSON.stringify(e))) : [];
}

/**
 * Checks whether an API version like `1.7.0` is at least `minimum`. An unknown version counts as new enough, so the
 * command is tried.
 *
 * @param version - Version reported by the Appliance
 * @param minimum - Minimum version, e.g. `[1, 5]`
 */
export function versionAtLeast(version: string | undefined, minimum: number[]): boolean {
    if (!version) {
        return true;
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

const ECO_NAMES: Record<string, ioBroker.StringOrTranslated> = INFO_TEXTS;

function ecoCommon(value: EcoValue): StateCommon {
    let role = "value";
    if (value.category === "energy") {
        role = value.field === "average" ? "value.energy" : "value.energy.consumed";
    }
    return {
        name: ECO_NAMES[value.id] ?? value.id,
        type: "number",
        role,
        unit: ECO_CATEGORIES[value.category],
        min: 0,
        read: true,
        write: false,
    };
}

const readOnly = (name: ioBroker.StringOrTranslated, type: ioBroker.CommonType, role: string): StateCommon => ({
    name,
    type,
    role,
    read: true,
    write: false,
});

/** Reads and writes the Appliance info of one Appliance. */
export class ApplianceInfo {
    private readonly port: AdapterPort;
    private readonly client: ApplianceClient;
    private readonly deviceId: string;
    private readonly supports: { cloud: boolean; vzugHomeMode: boolean; errors: boolean };
    private readonly ecoStates = new Set<string>();

    public constructor(port: AdapterPort, client: ApplianceClient, deviceId: string, meta: ApplianceMeta) {
        this.port = port;
        this.client = client;
        this.deviceId = deviceId;
        this.supports = {
            cloud: versionAtLeast(meta.aiApiVersion, [1, 6]),
            vzugHomeMode: versionAtLeast(meta.hhApiVersion, [1, 2]),
            errors: versionAtLeast(meta.hhApiVersion, [1, 5]),
        };
    }

    /** Creates the `info.*` states (the `eco.*` states are created when the Appliance first reports them). */
    public async createObjects(): Promise<void> {
        const states: Record<string, StateCommon> = {
            lastNotification: readOnly(INFO_TEXTS.lastNotification, "string", "text"),
            lastNotificationTime: readOnly(INFO_TEXTS.lastNotificationTime, "number", "date"),
        };
        if (this.supports.cloud) {
            states.cloudStatus = readOnly(INFO_TEXTS.cloudStatus, "string", "text");
        }
        if (this.supports.vzugHomeMode) {
            states.vzugHomeMode = { ...readOnly(INFO_TEXTS.vzugHomeMode, "number", "value"), states: VZUG_HOME_MODES };
        }
        if (this.supports.errors) {
            states.errors = readOnly(INFO_TEXTS.errors, "string", "text");
            states.problem = readOnly(INFO_TEXTS.problem, "boolean", "indicator.error");
        }
        for (const [id, common] of Object.entries(states)) {
            await this.port.setObjectNotExistsAsync(`${this.deviceId}.info.${id}`, {
                type: "state",
                common,
                native: {},
            });
        }
    }

    /** Reads all values from the Appliance and writes those that changed. */
    public async poll(): Promise<void> {
        const notifications = await this.read("ai", "getLastPUSHNotifications");
        if (notifications !== undefined) {
            const last = parseLastNotification(notifications);
            await this.write("info.lastNotification", last?.message ?? "");
            await this.write("info.lastNotificationTime", last?.time ?? null);
        }
        if (this.supports.cloud) {
            const cloud = await this.read("ai", "getCloudStatus");
            if (cloud !== undefined) {
                await this.write("info.cloudStatus", parseCloudStatus(cloud));
            }
        }
        // Read before getEcoInfo: some Appliances (AdoraWash V6000) answer zeros to getEcoInfo without it
        if (this.supports.vzugHomeMode) {
            const mode = await this.read("hh", "getZHMode");
            if (mode !== undefined) {
                await this.write("info.vzugHomeMode", parseVzugHomeMode(mode));
            }
        }
        const eco = await this.read("hh", "getEcoInfo");
        if (eco !== undefined) {
            await this.writeEco(parseEcoInfo(eco));
        }
        if (this.supports.errors) {
            const status = await this.read("hh", "getDeviceStatus");
            if (status !== undefined) {
                const errors = parseDisplayedErrors(status);
                await this.write("info.errors", errors.join(", "));
                await this.write("info.problem", errors.length > 0);
            }
        }
    }

    private async writeEco(values: EcoValue[]): Promise<void> {
        if (values.length === 0) {
            return;
        }
        if (this.ecoStates.size === 0) {
            await this.port.setObjectNotExistsAsync(`${this.deviceId}.eco`, {
                type: "channel",
                common: { name: INFO_TEXTS.eco },
                native: {},
            });
        }
        for (const value of values) {
            if (!this.ecoStates.has(value.id)) {
                await this.port.setObjectNotExistsAsync(`${this.deviceId}.eco.${value.id}`, {
                    type: "state",
                    common: ecoCommon(value),
                    native: {},
                });
                this.ecoStates.add(value.id);
            }
            await this.write(`eco.${value.id}`, value.value);
        }
    }

    /**
     * Sends a read command; `undefined` when the Appliance refuses it or answers something unusable.
     *
     * @param component - `ai` or `hh`
     * @param command - Command name
     */
    private async read(component: "ai" | "hh", command: string): Promise<unknown> {
        try {
            return (await this.client.commandJson(component, command)) ?? null;
        } catch (e) {
            if (e instanceof ApplianceError && (e.kind === "refused" || e.kind === "invalidAnswer")) {
                this.port.log.debug(`${command} of ${this.deviceId}: ${e.message}`);
                return undefined;
            }
            throw e;
        }
    }

    private async write(id: string, val: ioBroker.StateValue): Promise<void> {
        await this.port.setStateChangedAsync(`${this.deviceId}.${id}`, { val, ack: true });
    }
}
