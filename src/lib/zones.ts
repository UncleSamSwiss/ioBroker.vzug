/**
 * Zones: parts of an Appliance with their own program and state (fridge compartment, oven cavity, cooking zone of
 * a hob, kitchen timer). Appliances with Zones answer `hh getProgram` with one entry per Zone, each with a
 * `"zone"` name. Each Zone becomes the channel `zones.<zone name>`; what it holds depends on its kind and is
 * defined by a `ZoneHandler` per kind (see `cooling.ts`). Appliance-wide parts that only Appliances with Zones
 * have (fridge modes, door openings) come from `ZoneExtension`s.
 */
import type { AdapterPort } from "./adapter-port.ts";
import { isRecord, type ApplianceClient, type ProgramEntry, type ProgramValue } from "./appliance-client.ts";
import { DynamicObjects, type DynamicChannel } from "./dynamic-objects.ts";
import { ZONE_TEXTS } from "./zone-texts.ts";

export type ZoneKind = "fridge" | "freezer" | "oven" | "warmingDrawer" | "hob" | "timer" | "other";

const KINDS_BY_NAME: Record<string, ZoneKind> = {
    fridge: "fridge",
    freezer: "freezer",
    cookingChamber: "oven",
    warmingDrawer: "warmingDrawer",
    countdown: "timer",
};
const OVEN_KEYS = ["doorStatus", "preheatStatus", "probeInserted"];

/**
 * The kind of a Zone: `fridge1` → `fridge`, hob Zones are numbered `1`, `2`, …
 *
 * @param name - The Zone name the Appliance reports
 * @param entry - The Zone's `getProgram` entry
 */
export function zoneKind(name: string, entry: ProgramEntry): ZoneKind {
    if (/^\d+$/.test(name)) {
        return "hob";
    }
    const kind = KINDS_BY_NAME[name.replace(/\d+$/, "")];
    if (kind) {
        return kind;
    }
    return OVEN_KEYS.some(key => key in entry) ? "oven" : "other";
}

/**
 * The `getProgram` entries that have a Zone name, by Zone name, in the order the Appliance lists them.
 *
 * @param entries - Answer of `hh getProgram`
 */
export function indexZones(entries: ProgramEntry[]): Map<string, ProgramEntry> {
    const zones = new Map<string, ProgramEntry>();
    for (const entry of entries) {
        if (typeof entry.zone === "string" && entry.zone !== "") {
            zones.set(entry.zone, entry);
        }
    }
    return zones;
}

/**
 * Returns a parameter of a Zone like `{"set":6,"act":6,"min":3,"max":8}`, if the Zone has it.
 *
 * @param entry - The Zone's entry
 * @param key - The parameter, e.g. `temp`
 */
export function param(entry: ProgramEntry | undefined, key: string): ProgramValue | undefined {
    const value = entry?.[key];
    return isRecord(value) ? value : undefined;
}

/**
 * The value as a number, or undefined.
 *
 * @param value - Any value
 */
export function num(value: unknown): number | undefined {
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * Formats a number the way Zone writes want it: as a string, integral values without `.0`.
 *
 * @param value - The number
 */
export function formatValue(value: number): string {
    return String(Number.isInteger(value) ? value : Number(value.toFixed(3)));
}

/** What a `ZoneHandler` needs besides the Zone's entry. */
export interface ZoneContext {
    /** `°C` or `°F`, the unit the Appliance shows temperatures in. */
    temperatureUnit: string;
    /** Whether the Appliance has fridge or freezer Zones (its kitchen timer is set differently). */
    cooling: boolean;
    /** Version of the Appliance's `hh` API, if it reports one. */
    hhApiVersion: string | undefined;
    /**
     * Changes values of a Zone: `setProgram {"zone":<zone>, …values}`.
     *
     * @param zone - Zone name
     * @param values - Values to set
     */
    setZone(zone: string, values: Record<string, unknown>): Promise<void>;
}

/** Builds the channel `zones.<zone>` of one Zone (undefined: the Zone gets no channel). */
export type ZoneHandler = (zone: string, entry: ProgramEntry, context: ZoneContext) => DynamicChannel | undefined;

/** Appliance-wide objects of Appliances with Zones, e.g. the modes of a fridge. */
export interface ZoneExtension {
    /** Folders the extension's channels live in, by ID relative to the device. */
    readonly folders?: Record<string, ioBroker.StringOrTranslated>;
    /**
     * Finds out once what the Appliance offers.
     *
     * @param zones - The Zones
     */
    setup(zones: Map<string, ProgramEntry>): Promise<void>;
    /** Reads the extension's values; called on every poll and after every write. */
    read(): Promise<void>;
    /** The temperature unit, if the extension knows it. */
    temperatureUnit?(): string | undefined;
    /**
     * The extension's channels, by ID relative to the device.
     *
     * @param zones - The Zones
     * @param context - Zone context
     */
    channels(zones: Map<string, ProgramEntry>, context: ZoneContext): Map<string, DynamicChannel>;
}

/** What the Zones of an Appliance consist of. */
export interface ZoneFeatureOptions {
    /** One handler per Zone kind; Zones of other kinds get no channel. */
    handlers: Partial<Record<ZoneKind, ZoneHandler>>;
    /** Appliance-wide parts. */
    extensions?: ZoneExtension[];
    /** Version of the Appliance's `hh` API, if it reports one. */
    hhApiVersion?: string;
}

/** Keeps the Zones (and the extensions) of one Appliance in sync. */
export class ZoneFeature {
    private readonly client: ApplianceClient;
    private readonly options: ZoneFeatureOptions;
    private readonly objects: DynamicObjects;
    private readonly extensions: ZoneExtension[];
    private setUp = false;

    /**
     * @param port - The adapter
     * @param client - Client of the Appliance
     * @param deviceId - The Appliance's device ID
     * @param options - Handlers and extensions
     */
    public constructor(port: AdapterPort, client: ApplianceClient, deviceId: string, options: ZoneFeatureOptions) {
        this.client = client;
        this.options = options;
        this.extensions = options.extensions ?? [];
        const folders: Record<string, ioBroker.StringOrTranslated> = { zones: ZONE_TEXTS.zones };
        for (const extension of this.extensions) {
            Object.assign(folders, extension.folders);
        }
        this.objects = new DynamicObjects(port, deviceId, folders);
    }

    /**
     * Updates the objects from a `getProgram` answer.
     *
     * @param entries - Answer of `hh getProgram`
     */
    public async update(entries: ProgramEntry[]): Promise<void> {
        const zones = indexZones(entries);
        if (!this.setUp) {
            for (const extension of this.extensions) {
                await extension.setup(zones);
            }
            this.setUp = true;
        }
        for (const extension of this.extensions) {
            await extension.read();
        }
        const context: ZoneContext = {
            temperatureUnit: this.extensions.map(e => e.temperatureUnit?.()).find(u => u !== undefined) ?? "°C",
            cooling: [...zones].some(([zone, entry]) => ["fridge", "freezer"].includes(zoneKind(zone, entry))),
            hhApiVersion: this.options.hhApiVersion,
            setZone: async (zone, values) => {
                await this.client.commandText("hh", "setProgram", { value: { zone, ...values } });
            },
        };
        const channels = new Map<string, DynamicChannel>();
        for (const [zone, entry] of zones) {
            const channel = this.options.handlers[zoneKind(zone, entry)]?.(zone, entry, context);
            if (channel) {
                channels.set(`zones.${zone.replace(/[^A-Za-z0-9\-_]/g, "_")}`, channel);
            }
        }
        for (const extension of this.extensions) {
            for (const [id, channel] of extension.channels(zones, context)) {
                channels.set(id, channel);
            }
        }
        await this.objects.sync(channels);
    }

    /**
     * Handles a user change (`ack: false`) of one of the Zone objects.
     *
     * @param id - ID relative to the device, e.g. `zones.fridge1.targetTemperature`
     * @param state - The new state
     * @returns whether the state belongs to the Zones
     */
    public async handleStateChange(id: string, state: ioBroker.State): Promise<boolean> {
        return this.objects.handleWrite(id, state.val, async () => this.update(await this.client.getProgram()));
    }
}
