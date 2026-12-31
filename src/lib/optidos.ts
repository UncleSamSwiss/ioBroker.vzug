/**
 * OptiDos: the automatic detergent trays A and B of a washer, as `optidos.detergentA/B` (dropdown),
 * `optidos.dosageA/B` (number with min/max) and `optidos.levelA/B` (fill level, read-only).
 *
 * - Before hh API 1.12 the trays are read with `getCommand` (`detergent<A|B>neutral`, `dosage<A|B>`), from hh 1.12
 *   with `getUserSettings` (`DETERGENT_<A|B>`, `DOSAGE_<A|B>`). Both are written with `set<command>` like the other
 *   User settings and confirmed with the value the Appliance then reports (see `confirmed-write.ts`).
 * - The fill levels come from `getProgram` (`fillLevel<A|B>`, or `optidosLevel<A|B>`).
 * - A washer without OptiDos refuses the requests (`400.03` / `404`) and gets no `optidos` channel.
 */
import type { AdapterPort } from "./adapter-port.ts";
import { ApplianceError, isRecord, type ApplianceClient, type ProgramEntry } from "./appliance-client.ts";
import { confirm, writeConfirmed } from "./confirmed-write.ts";
import type { Translated } from "./texts.ts";
import { updateStateCommon } from "./user-settings.ts";

/** ID of the channel below the device. */
export const OPTIDOS_CHANNEL = "optidos";

/** `getUserSettings` detergent IDs (hh 1.12) and the text that `setdetergent<A|B>neutral` takes. */
export const OPTIDOS_DETERGENTS: Readonly<Record<string, string>> = {
    BABY: "Baby detergent",
    UNIVERSAL: "Universal detergent",
    MILD: "Delicates detergent",
    SOFTENER: "Fabric conditioner",
    COLOR: "Colour detergent",
    WOOL: "Woollens detergent",
    BLACK: "Detergent for blacks",
    WHITE: "Detergent for whites",
    OUTDOOR: "Outdoor garm. deterg",
    NO_DETERGENT: "No detergent",
};

export type Tray = "A" | "B";

const TRAYS: readonly Tray[] = ["A", "B"];

/** What the Appliance reports about one tray; a missing part is `undefined`. */
export interface TraySettings {
    /** Detergent as the text `setdetergent<A|B>neutral` takes, e.g. `Colour detergent`. */
    detergent: string | undefined;
    /** The detergents to choose from. */
    detergentOptions: string[];
    /** Dosage. */
    dosage: number | undefined;
    /** Minimum dosage. */
    min: number | undefined;
    /** Maximum dosage. */
    max: number | undefined;
}

/**
 * Parses the `getCommand` answers of one tray (before hh API 1.12): `{"value":"Colour detergent"}` and
 * `{"value":"70","minMax":["100","40"]}` (the range may come reversed).
 *
 * @param detergent - Answer of `getCommand detergent<A|B>neutral`
 * @param dosage - Answer of `getCommand dosage<A|B>`
 */
export function parseTrayFromCommands(detergent: unknown, dosage: unknown): TraySettings {
    const detergentText = isRecord(detergent) && typeof detergent.value === "string" ? detergent.value : undefined;
    const options =
        isRecord(detergent) && Array.isArray(detergent.options) && detergent.options.length > 0
            ? detergent.options.map(String)
            : undefined;
    const value = isRecord(dosage) ? toNumber(dosage.value) : undefined;
    const range = isRecord(dosage) && Array.isArray(dosage.minMax) ? dosage.minMax.map(toNumber) : [];
    const [min, max] = range.filter((n): n is number => n !== undefined).sort((a, b) => a - b);
    return withOptions({ detergent: detergentText, dosage: value, ...rangeOf(min, max) }, options);
}

/**
 * Parses the `getUserSettings` answers of one tray (from hh API 1.12): `{"value":{"set":"WOOL"}}` and
 * `{"value":{"set":60,"min":20,"max":120}}`.
 *
 * @param detergent - Answer of `getUserSettings {"id":"DETERGENT_<A|B>"}`
 * @param dosage - Answer of `getUserSettings {"id":"DOSAGE_<A|B>"}`
 */
export function parseTrayFromUserSettings(detergent: unknown, dosage: unknown): TraySettings {
    const det = isRecord(detergent) && isRecord(detergent.value) ? detergent.value : {};
    const dos = isRecord(dosage) && isRecord(dosage.value) ? dosage.value : {};
    const id = typeof det.set === "string" ? det.set : undefined;
    return withOptions(
        {
            detergent: id === undefined ? undefined : (OPTIDOS_DETERGENTS[id] ?? id),
            dosage: toNumber(dos.set),
            ...rangeOf(toNumber(dos.min), toNumber(dos.max)),
        },
        undefined,
    );
}

/**
 * The fill level of a tray in the answer of `getProgram`, e.g. `reserve`.
 *
 * @param programs - Answer of `getProgram`
 * @param tray - The tray
 */
export function fillLevelOf(programs: ProgramEntry[], tray: Tray): string | undefined {
    for (const entry of programs) {
        if (entry.zone !== undefined) {
            continue;
        }
        for (const key of [`fillLevel${tray}`, `optidosLevel${tray}`]) {
            const param = entry[key];
            const value = isRecord(param) ? (param.act ?? param.set) : param;
            if (typeof value === "string" || typeof value === "number") {
                return String(value);
            }
        }
    }
    return undefined;
}

function withOptions(tray: Omit<TraySettings, "detergentOptions">, options: string[] | undefined): TraySettings {
    const detergentOptions = [...(options ?? Object.values(OPTIDOS_DETERGENTS))];
    if (tray.detergent !== undefined && !detergentOptions.includes(tray.detergent)) {
        detergentOptions.push(tray.detergent);
    }
    return { ...tray, detergentOptions };
}

function rangeOf(min: number | undefined, max: number | undefined): Pick<TraySettings, "min" | "max"> {
    // a missing range is reported as 0/0 by some Appliances
    if (min === undefined || max === undefined || max <= min) {
        return { min: undefined, max: undefined };
    }
    return { min, max };
}

function toNumber(value: unknown): number | undefined {
    if (typeof value === "number") {
        return Number.isFinite(value) ? value : undefined;
    }
    if (typeof value === "string" && value.trim() !== "") {
        const n = Number(value);
        return Number.isFinite(n) ? n : undefined;
    }
    return undefined;
}

const NAMES: Record<"channel" | "detergent" | "dosage" | "level", (tray: Tray) => ioBroker.StringOrTranslated> = {
    channel: () => "OptiDos",
    detergent: tray =>
        translated(
            {
                en: "Detergent {tray}",
                de: "Waschmittel {tray}",
                ru: "Моющее средство {tray}",
                pt: "Detergente {tray}",
                nl: "Wasmiddel {tray}",
                fr: "Lessive {tray}",
                it: "Detersivo {tray}",
                es: "Detergente {tray}",
                pl: "Środek piorący {tray}",
                uk: "Мийний засіб {tray}",
                "zh-cn": "洗涤剂 {tray}",
            },
            tray,
        ),
    dosage: tray =>
        translated(
            {
                en: "Dosage {tray}",
                de: "Dosierung {tray}",
                ru: "Дозировка {tray}",
                pt: "Dosagem {tray}",
                nl: "Dosering {tray}",
                fr: "Dosage {tray}",
                it: "Dosaggio {tray}",
                es: "Dosificación {tray}",
                pl: "Dozowanie {tray}",
                uk: "Дозування {tray}",
                "zh-cn": "剂量 {tray}",
            },
            tray,
        ),
    level: tray =>
        translated(
            {
                en: "Fill level {tray}",
                de: "Füllstand {tray}",
                ru: "Уровень заполнения {tray}",
                pt: "Nível de enchimento {tray}",
                nl: "Vulniveau {tray}",
                fr: "Niveau de remplissage {tray}",
                it: "Livello di riempimento {tray}",
                es: "Nivel de llenado {tray}",
                pl: "Poziom napełnienia {tray}",
                uk: "Рівень заповнення {tray}",
                "zh-cn": "填充量 {tray}",
            },
            tray,
        ),
};

function translated(texts: Translated, tray: Tray): Translated {
    return Object.fromEntries(
        Object.entries(texts).map(([lang, text]) => [lang, text.replace("{tray}", tray)]),
    ) as Translated;
}

function detergentCommon(tray: Tray, settings: TraySettings): ioBroker.StateCommon {
    return {
        name: NAMES.detergent(tray),
        type: "string",
        role: "level.setting",
        read: true,
        write: true,
        states: Object.fromEntries(settings.detergentOptions.map(o => [o, o])),
    };
}

function dosageCommon(tray: Tray, settings: TraySettings): ioBroker.StateCommon {
    return {
        name: NAMES.dosage(tray),
        type: "number",
        role: "level",
        read: true,
        write: true,
        ...(settings.min !== undefined ? { min: settings.min } : {}),
        ...(settings.max !== undefined ? { max: settings.max } : {}),
        step: 1,
    };
}

function levelCommon(tray: Tray): ioBroker.StateCommon {
    return { name: NAMES.level(tray), type: "string", role: "text", read: true, write: false };
}

/** Keeps the `optidos.*` channel of one washer in sync and sends its changes. */
export class OptiDos {
    private readonly port: AdapterPort;
    private readonly client: ApplianceClient;
    private readonly deviceId: string;
    private readonly fromUserSettings: boolean;
    /** The trays the Appliance reported, by tray. */
    private readonly trays = new Map<Tray, TraySettings>();
    /** The last fill levels the Appliance reported, by tray. */
    private readonly levels = new Map<Tray, string>();

    /**
     * @param port - The adapter
     * @param client - The client of the Appliance
     * @param deviceId - The device ID of the Appliance
     * @param fromUserSettings - Whether the Appliance has hh API 1.12 or later (`getUserSettings`)
     */
    public constructor(port: AdapterPort, client: ApplianceClient, deviceId: string, fromUserSettings: boolean) {
        this.port = port;
        this.client = client;
        this.deviceId = deviceId;
        this.fromUserSettings = fromUserSettings;
    }

    /** Reads both trays and creates or updates their states. Throws only when the Appliance is unreachable. */
    public async refresh(): Promise<void> {
        for (const tray of TRAYS) {
            const settings = await this.readTray(tray);
            if (settings.detergent === undefined && settings.dosage === undefined) {
                // no OptiDos, or the Appliance didn't answer this time: keep what we have
                continue;
            }
            await this.writeTray(tray, settings);
        }
    }

    /**
     * Writes the fill levels from an answer of `getProgram`.
     *
     * @param programs - Answer of `getProgram`
     */
    public async updateLevels(programs: ProgramEntry[]): Promise<void> {
        for (const tray of this.trays.keys()) {
            const level = fillLevelOf(programs, tray);
            if (level !== undefined) {
                this.levels.set(tray, level);
                await this.port.setStateChangedAsync(this.stateId("level", tray), { val: level, ack: true });
            }
        }
    }

    /**
     * Handles a state change with `ack: false`.
     *
     * @param relativeId - State ID relative to the device
     * @param state - The new state
     * @returns whether the state belongs to OptiDos
     */
    public async handleCommand(relativeId: string, state: ioBroker.State): Promise<boolean> {
        const match = /^optidos\.(detergent|dosage|level)([AB])$/.exec(relativeId);
        const tray = match?.[2] as Tray | undefined;
        const settings = tray && this.trays.get(tray);
        if (!match || !tray || !settings) {
            return false;
        }
        const part = match[1] as "detergent" | "dosage" | "level";
        const id = this.stateId(part, tray);
        if (part === "level") {
            this.port.log.warn(`The fill level of OptiDos tray ${tray} can't be changed`);
            await confirm(this.port, id, this.levels.get(tray) ?? null);
            return true;
        }
        const fallback = (part === "detergent" ? settings.detergent : settings.dosage) ?? null;
        const value = part === "detergent" ? detergentValueOf(settings, state.val) : dosageValueOf(settings, state.val);
        const what =
            part === "detergent" ? `the detergent of OptiDos tray ${tray}` : `the dosage of OptiDos tray ${tray}`;
        if (value === undefined) {
            this.port.log.warn(`OptiDos tray ${tray} can't take the ${part} ${JSON.stringify(state.val)}`);
            await confirm(this.port, id, fallback);
            return true;
        }
        const command = part === "detergent" ? `setdetergent${tray}neutral` : `setdosage${tray}`;
        await writeConfirmed(this.port, this.client, {
            id,
            what,
            send: async () => {
                await this.client.commandText("hh", command, { value });
            },
            readBack: async () => {
                const fresh = await this.readTray(tray);
                const val = part === "detergent" ? fresh.detergent : fresh.dosage;
                if (val !== undefined) {
                    this.trays.set(tray, { ...settings, ...definedParts(fresh) });
                }
                return val;
            },
            fallback,
        });
        return true;
    }

    private async readTray(tray: Tray): Promise<TraySettings> {
        if (this.fromUserSettings) {
            const detergent = await this.readOptional("getUserSettings", { id: `DETERGENT_${tray}` });
            const dosage = await this.readOptional("getUserSettings", { id: `DOSAGE_${tray}` });
            return parseTrayFromUserSettings(detergent, dosage);
        }
        const detergent = await this.readOptional("getCommand", `detergent${tray}neutral`);
        const dosage = await this.readOptional("getCommand", `dosage${tray}`);
        return parseTrayFromCommands(detergent, dosage);
    }

    /**
     * Reads a command that only Appliances with OptiDos know; a refusal or an error answer is `undefined`.
     *
     * @param command - `getCommand` or `getUserSettings`
     * @param value - Its value
     */
    private async readOptional(command: string, value: string | Record<string, unknown>): Promise<unknown> {
        try {
            // one attempt: washers without OptiDos refuse these every time, and a part that couldn't be read keeps
            // its last value until the next refresh
            return await this.client.commandJson("hh", command, { value, attempts: 1 });
        } catch (e) {
            if (e instanceof ApplianceError && (e.kind === "refused" || e.kind === "invalidAnswer")) {
                this.port.log.debug(`Reading OptiDos (${command}) of ${this.deviceId} failed: ${e.message}`);
                return undefined;
            }
            throw e;
        }
    }

    private async writeTray(tray: Tray, settings: TraySettings): Promise<void> {
        const channelId = `${this.deviceId}.${OPTIDOS_CHANNEL}`;
        await this.port.setObjectNotExistsAsync(channelId, {
            type: "channel",
            common: { name: NAMES.channel(tray) },
            native: {},
        });
        const known = this.trays.get(tray);
        const merged: TraySettings = known ? { ...known, ...definedParts(settings) } : settings;
        this.trays.set(tray, merged);
        if (settings.detergent !== undefined) {
            await this.writeState("detergent", tray, detergentCommon(tray, merged), settings.detergent);
        }
        if (settings.dosage !== undefined) {
            await this.writeState("dosage", tray, dosageCommon(tray, merged), settings.dosage);
        }
        await this.writeState("level", tray, levelCommon(tray), undefined);
    }

    private async writeState(
        part: "detergent" | "dosage" | "level",
        tray: Tray,
        common: ioBroker.StateCommon,
        val: ioBroker.StateValue | undefined,
    ): Promise<void> {
        const id = this.stateId(part, tray);
        const existing = await this.port.getObjectAsync(id);
        if (!existing) {
            await this.port.setObjectNotExistsAsync(id, { type: "state", common, native: {} });
        } else {
            await updateStateCommon(this.port, id, existing.common as Partial<ioBroker.StateCommon>, common);
        }
        if (val !== undefined) {
            await this.port.setStateChangedAsync(id, { val, ack: true });
        }
    }

    private stateId(part: "detergent" | "dosage" | "level", tray: Tray): string {
        return `${this.deviceId}.${OPTIDOS_CHANNEL}.${part}${tray}`;
    }
}

/**
 * The parts of a tray that the Appliance reported, so a part that couldn't be read keeps its last value.
 *
 * @param settings - What was read
 */
function definedParts(settings: TraySettings): Partial<TraySettings> {
    return Object.fromEntries(Object.entries(settings).filter(([, v]) => v !== undefined));
}

/**
 * The detergent text the Appliance takes, or `undefined` when it isn't one of the options.
 *
 * @param settings - The tray
 * @param val - The value the user wrote
 */
export function detergentValueOf(settings: TraySettings, val: ioBroker.StateValue): string | undefined {
    const text = val === null ? "" : String(val);
    return settings.detergentOptions.includes(text) ? text : undefined;
}

/**
 * The dosage as the whole number the Appliance takes, or `undefined` when it is out of range.
 *
 * @param settings - The tray
 * @param val - The value the user wrote
 */
export function dosageValueOf(settings: TraySettings, val: ioBroker.StateValue): string | undefined {
    const n = typeof val === "number" ? val : Number(val);
    if (val === null || val === "" || typeof val === "boolean" || !Number.isFinite(n)) {
        return undefined;
    }
    const rounded = Math.round(n);
    if (
        (settings.min !== undefined && rounded < settings.min) ||
        (settings.max !== undefined && rounded > settings.max)
    ) {
        return undefined;
    }
    return String(rounded);
}
