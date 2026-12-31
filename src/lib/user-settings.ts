/**
 * User settings: the settings menu of an Appliance as `settings.<category>.<command>` (raw keys, ADR 0001),
 * with the names and options in the Appliance's display language.
 *
 * - `boolean` → switch, `selection` → dropdown, `range` → number with min/max, `status` → read-only text,
 *   `action` → button. A setting with `alterable: false` is read-only.
 * - A change with `ack: false` is sent with `set<command>` (an action with `do<command>`) and confirmed with the
 *   value the Appliance then reports (see `confirmed-write.ts`).
 * - `refresh()` reads the whole tree: settings that appear are created, settings that disappear are deleted,
 *   changed option lists are replaced.
 */
import type { AdapterPort } from "./adapter-port.ts";
import { ApplianceError, isRecord, type ApplianceClient } from "./appliance-client.ts";
import { confirm, writeConfirmed } from "./confirmed-write.ts";
import type { Translated } from "./texts.ts";

/** ID of the folder below the device. */
export const SETTINGS_FOLDER = "settings";

const SETTINGS_NAME: Translated = {
    en: "User settings",
    de: "Benutzereinstellungen",
    ru: "Пользовательские настройки",
    pt: "Definições do utilizador",
    nl: "Gebruikersinstellingen",
    fr: "Réglages utilisateur",
    it: "Impostazioni utente",
    es: "Ajustes de usuario",
    pl: "Ustawienia użytkownika",
    uk: "Налаштування користувача",
    "zh-cn": "用户设置",
};

export type SettingType = "boolean" | "selection" | "range" | "status" | "action";

const SETTING_TYPES: readonly string[] = ["boolean", "selection", "range", "status", "action"];

/** One User setting as the Appliance reports it with `getCommand`. */
export interface UserSetting {
    /** Command key, e.g. `spinningXat`. */
    command: string;
    /** How the setting is shown and changed. */
    type: SettingType;
    /** The Appliance's name, or one made from the command key. */
    name: string;
    /** Raw value as text, e.g. `"true"`, `"1600"`. */
    value: string;
    /** Whether the user may change it (`alterable`, default true). */
    alterable: boolean;
    /** Options of a `selection`, in the Appliance's display language. */
    options: string[];
    /** Minimum of a `range`. */
    min: number | undefined;
    /** Maximum of a `range`. */
    max: number | undefined;
    /** Commands to read again after this one was changed. */
    refresh: string[];
}

/** Keys of `common` that the settings tree manages (others are kept). */
const MANAGED_KEYS = ["name", "type", "role", "read", "write", "min", "max", "step", "unit", "def"] as const;

/**
 * Parses an answer of `getCommand`.
 *
 * @param raw - The answer
 * @param key - The command key it was read with
 * @returns the setting, or undefined when the answer isn't a setting this adapter knows
 */
export function parseSetting(raw: unknown, key: string): UserSetting | undefined {
    if (!isRecord(raw) || typeof raw.type !== "string" || !SETTING_TYPES.includes(raw.type)) {
        return undefined;
    }
    const description = typeof raw.description === "string" ? raw.description.trim() : "";
    const minMax = Array.isArray(raw.minMax) ? raw.minMax.map(Number) : [];
    return {
        command: typeof raw.command === "string" && raw.command ? raw.command : key,
        type: raw.type as SettingType,
        name: description || nameFromCommandKey(key),
        value: valueText(raw.value),
        alterable: raw.alterable !== false,
        options: Array.isArray(raw.options) ? raw.options.map(String) : [],
        min: Number.isFinite(minMax[0]) ? minMax[0] : undefined,
        max: Number.isFinite(minMax[1]) ? minMax[1] : undefined,
        refresh: Array.isArray(raw.refresh) ? raw.refresh.filter(r => typeof r === "string") : [],
    };
}

function valueText(value: unknown): string {
    if (typeof value === "string") {
        return value;
    }
    return typeof value === "number" || typeof value === "boolean" ? String(value) : "";
}

/**
 * A readable name for a command the Appliance doesn't describe: `ecomXstatXtotalXclear` becomes
 * `Ecom stat total clear`, `AUTO_DOOR_OPENER` becomes `Auto door opener`.
 *
 * @param key - The command key
 */
export function nameFromCommandKey(key: string): string {
    const words = key.split(/(?<=[a-z0-9])X(?=[A-Za-z0-9])|_+/).filter(w => w);
    if (words.length === 0) {
        return key;
    }
    let name = words.join(" ");
    if (name === name.toUpperCase()) {
        name = name.toLowerCase();
    }
    return name[0].toUpperCase() + name.slice(1);
}

/**
 * Drops the Appliance's icon glyphs (private use characters) and extra spaces.
 *
 * @param text - Text from the Appliance
 */
export function stripIcons(text: string): string {
    return text
        .replace(/[-]/g, "")
        .split(/\s+/)
        .filter(w => w)
        .join(" ");
}

/**
 * The state definition of a setting.
 *
 * @param setting - The setting
 */
export function settingCommon(setting: UserSetting): ioBroker.StateCommon {
    const writable = setting.alterable;
    switch (setting.type) {
        case "boolean":
            return {
                name: setting.name,
                type: "boolean",
                role: writable ? "switch" : "indicator",
                read: true,
                write: writable,
            };
        case "selection":
            return {
                name: setting.name,
                type: "string",
                role: writable ? "level.setting" : "text",
                read: true,
                write: writable,
                states: Object.fromEntries(setting.options.map(o => [o, o])),
            };
        case "range":
            return {
                name: setting.name,
                type: "number",
                role: writable ? "level" : "value",
                read: true,
                write: writable,
                ...(setting.min !== undefined ? { min: setting.min } : {}),
                ...(setting.max !== undefined ? { max: setting.max } : {}),
                step: 1,
            };
        case "status":
            return { name: setting.name, type: "string", role: "text", read: true, write: false };
        case "action":
            return { name: setting.name, type: "boolean", role: "button", read: false, write: true };
    }
}

/**
 * The state value of a setting (`undefined` for actions, which have no value).
 *
 * @param setting - The setting
 */
export function settingValue(setting: UserSetting): ioBroker.StateValue | undefined {
    switch (setting.type) {
        case "boolean":
            return setting.value.trim().toLowerCase() === "true";
        case "selection":
            return setting.value;
        case "range": {
            const n = Number.parseInt(setting.value, 10);
            return Number.isFinite(n) ? n : null;
        }
        case "status":
            return stripIcons(setting.value);
        case "action":
            return undefined;
    }
}

/**
 * Converts a value the user wrote to the text the Appliance takes with `set<command>`.
 *
 * @param setting - The setting
 * @param val - The value of the state
 * @returns the text, or undefined when the setting can't take the value
 */
export function applianceValueOf(setting: UserSetting, val: ioBroker.StateValue): string | undefined {
    switch (setting.type) {
        case "boolean":
            if (typeof val === "boolean") {
                return String(val);
            }
            if (val === "true" || val === "false") {
                return val;
            }
            if (val === 1 || val === 0) {
                return String(val === 1);
            }
            return undefined;
        case "selection": {
            const text = val === null ? "" : String(val);
            return setting.options.includes(text) ? text : undefined;
        }
        case "range": {
            const n = typeof val === "number" ? val : Number(val);
            if (val === null || val === "" || !Number.isFinite(n)) {
                return undefined;
            }
            const rounded = Math.round(n);
            if (
                (setting.min !== undefined && rounded < setting.min) ||
                (setting.max !== undefined && rounded > setting.max)
            ) {
                return undefined;
            }
            return String(rounded);
        }
        default:
            return undefined;
    }
}

/**
 * Changes the managed keys of an existing state's `common` (name, type, role, min, max, options …) to the wanted
 * ones, and keeps everything else the user configured.
 *
 * @param port - The adapter
 * @param id - State ID relative to the namespace
 * @param current - The state's `common` now
 * @param wanted - The `common` it should have
 */
export async function updateStateCommon(
    port: AdapterPort,
    id: string,
    current: Partial<ioBroker.StateCommon>,
    wanted: ioBroker.StateCommon,
): Promise<void> {
    const patch: Record<string, unknown> = {};
    for (const key of MANAGED_KEYS) {
        const want = wanted[key] ?? null;
        if (JSON.stringify(current[key] ?? null) !== JSON.stringify(want)) {
            patch[key] = want;
        }
    }
    if (Object.keys(patch).length > 0) {
        await port.extendObjectAsync(id, { common: patch });
    }
    const wantStates = wanted.states ?? null;
    if (JSON.stringify(current.states ?? null) !== JSON.stringify(wantStates)) {
        // clear first: extendObject merges, so old options would stay
        await port.extendObjectAsync(id, { common: { states: null } });
        if (wantStates !== null) {
            await port.extendObjectAsync(id, { common: { states: wantStates } });
        }
    }
}

/** A setting known in the tree, with where it lives. */
interface KnownSetting {
    category: string;
    setting: UserSetting;
}

/** Keeps the `settings.*` tree of one Appliance in sync and sends its changes. */
export class UserSettings {
    private readonly port: AdapterPort;
    private readonly client: ApplianceClient;
    private readonly deviceId: string;
    /** By state ID relative to the device, e.g. `settings.settings.spinningXat`. */
    private readonly known = new Map<string, KnownSetting>();

    /**
     * @param port - The adapter
     * @param client - The client of the Appliance
     * @param deviceId - The device ID of the Appliance
     */
    public constructor(port: AdapterPort, client: ApplianceClient, deviceId: string) {
        this.port = port;
        this.client = client;
        this.deviceId = deviceId;
    }

    /**
     * Reads all User settings and updates the tree. Throws only when the Appliance is unreachable.
     */
    public async refresh(): Promise<void> {
        let categories: string[];
        try {
            categories = await this.readList("getCategories");
        } catch (e) {
            if (isUnreachable(e)) {
                throw e;
            }
            this.port.log.debug(`Reading the User settings of ${this.deviceId} failed: ${errorText(e)}`);
            return;
        }
        if (categories.length === 0) {
            // some Appliances answer an empty list while they are busy: keep what we have
            return;
        }
        const folderId = `${this.deviceId}.${SETTINGS_FOLDER}`;
        await this.port.setObjectNotExistsAsync(folderId, {
            type: "folder",
            common: { name: SETTINGS_NAME },
            native: {},
        });

        /** IDs (relative to the device) that still exist, or that couldn't be read and are kept. */
        const keep = new Set<string>();
        /** Categories whose list of commands was read, so missing commands can be deleted. */
        const complete = new Set<string>();
        for (const category of categories) {
            const categoryId = `${SETTINGS_FOLDER}.${idPart(category)}`;
            keep.add(categoryId);
            try {
                await this.refreshCategory(category, categoryId, keep);
                complete.add(categoryId);
            } catch (e) {
                if (isUnreachable(e)) {
                    throw e;
                }
                this.port.log.debug(
                    `Reading the User settings ${category} of ${this.deviceId} failed: ${errorText(e)}`,
                );
            }
        }
        await this.deleteMissing(keep, complete);
    }

    /**
     * Handles a state change with `ack: false`.
     *
     * @param relativeId - State ID relative to the device
     * @param state - The new state
     * @returns whether the state is a User setting
     */
    public async handleCommand(relativeId: string, state: ioBroker.State): Promise<boolean> {
        const known = this.known.get(relativeId);
        if (!known) {
            return false;
        }
        const { setting } = known;
        const id = `${this.deviceId}.${relativeId}`;
        const what = `the setting "${setting.name}"`;
        const fallback = settingValue(setting) ?? null;

        if (setting.type === "action") {
            await writeConfirmed(this.port, this.client, {
                id,
                what,
                send: () => this.send(`do${setting.command}`),
                readBack: () => Promise.resolve(state.val),
                fallback: state.val,
            });
            await this.readAgain(this.commandsOf(known.category));
            return true;
        }
        if (setting.type === "status" || !setting.alterable) {
            this.port.log.warn(`The setting "${setting.name}" can't be changed`);
            await confirm(this.port, id, fallback);
            return true;
        }
        const value = applianceValueOf(setting, state.val);
        if (value === undefined) {
            this.port.log.warn(`The setting "${setting.name}" can't take the value ${JSON.stringify(state.val)}`);
            await confirm(this.port, id, fallback);
            return true;
        }
        await writeConfirmed(this.port, this.client, {
            id,
            what,
            send: () => this.send(`set${setting.command}`, value),
            readBack: async () => {
                const fresh = await this.readSetting(setting.command);
                if (!fresh) {
                    return undefined;
                }
                known.setting = fresh;
                return settingValue(fresh);
            },
            fallback,
        });
        await this.readAgain(setting.refresh);
        return true;
    }

    private async refreshCategory(category: string, categoryId: string, keep: Set<string>): Promise<void> {
        const info = await this.client.commandJson("hh", "getCategory", { value: category });
        const commands = await this.readList("getCommands", category);
        const description = isRecord(info) && typeof info.description === "string" ? info.description.trim() : "";
        const name = description || nameFromCommandKey(category);
        const channelId = `${this.deviceId}.${categoryId}`;
        await this.port.setObjectNotExistsAsync(channelId, { type: "channel", common: { name }, native: {} });
        const channel = await this.port.getObjectAsync(channelId);
        if (channel && channel.common.name !== name) {
            await this.port.extendObjectAsync(channelId, { common: { name } });
        }

        for (const command of commands) {
            const relativeId = `${categoryId}.${idPart(command)}`;
            keep.add(relativeId);
            let setting: UserSetting | undefined;
            try {
                setting = await this.readSetting(command);
            } catch (e) {
                if (isUnreachable(e)) {
                    throw e;
                }
                // some Appliances list commands they then refuse to read: keep the state, if any
                this.port.log.debug(`Reading the setting ${command} of ${this.deviceId} failed: ${errorText(e)}`);
                continue;
            }
            if (!setting) {
                keep.delete(relativeId);
                continue;
            }
            await this.writeSetting(relativeId, category, setting);
        }
    }

    private async writeSetting(relativeId: string, category: string, setting: UserSetting): Promise<void> {
        const id = `${this.deviceId}.${relativeId}`;
        const common = settingCommon(setting);
        const existing = await this.port.getObjectAsync(id);
        if (!existing) {
            await this.port.setObjectNotExistsAsync(id, { type: "state", common, native: {} });
        } else {
            await updateStateCommon(this.port, id, existing.common as Partial<ioBroker.StateCommon>, common);
        }
        this.known.set(relativeId, { category, setting });
        const val = settingValue(setting);
        if (val !== undefined) {
            await this.port.setStateChangedAsync(id, { val, ack: true });
        }
    }

    private async deleteMissing(keep: Set<string>, complete: Set<string>): Promise<void> {
        const prefix = `${this.deviceId}.${SETTINGS_FOLDER}.`;
        const objects = await this.port.getObjectsAsync(`${prefix}*`);
        const ids = Object.keys(objects)
            .map(id => (id.startsWith(`${this.port.namespace}.`) ? id.slice(this.port.namespace.length + 1) : id))
            .filter(id => id.startsWith(prefix))
            .map(id => id.slice(this.deviceId.length + 1))
            .sort();
        for (const relativeId of ids) {
            const parts = relativeId.split(".");
            const categoryId = parts.slice(0, 2).join(".");
            // a whole category that disappeared, or a setting missing from a category that was read completely
            const gone =
                parts.length === 2
                    ? !keep.has(relativeId)
                    : keep.has(categoryId) && complete.has(categoryId) && !keep.has(relativeId);
            if (gone) {
                await this.port.delObjectAsync(`${this.deviceId}.${relativeId}`, { recursive: true });
            }
        }
        for (const relativeId of [...this.known.keys()]) {
            if (!keep.has(relativeId)) {
                this.known.delete(relativeId);
            }
        }
    }

    /**
     * Reads the given settings again and updates their states (after a change or an action).
     *
     * @param commands - Command keys
     */
    private async readAgain(commands: string[]): Promise<void> {
        for (const command of commands) {
            const entry = [...this.known.entries()].find(([, k]) => k.setting.command === command);
            if (!entry || entry[1].setting.type === "action") {
                continue;
            }
            try {
                const fresh = await this.readSetting(command);
                if (fresh) {
                    await this.writeSetting(entry[0], entry[1].category, fresh);
                }
            } catch (e) {
                this.port.log.debug(`Reading the setting ${command} of ${this.deviceId} failed: ${errorText(e)}`);
            }
        }
    }

    private commandsOf(category: string): string[] {
        return [...this.known.values()].filter(k => k.category === category).map(k => k.setting.command);
    }

    private async readSetting(command: string): Promise<UserSetting | undefined> {
        return parseSetting(await this.client.commandJson("hh", "getCommand", { value: command }), command);
    }

    private async readList(command: string, value?: string): Promise<string[]> {
        const answer = await this.client.commandJson("hh", command, value === undefined ? {} : { value });
        if (answer === undefined) {
            return [];
        }
        if (!Array.isArray(answer)) {
            throw new ApplianceError("invalidAnswer", `Unexpected answer to ${command}`);
        }
        return answer.filter((v): v is string => typeof v === "string" && v !== "");
    }

    private async send(command: string, value?: string): Promise<void> {
        await this.client.commandText("hh", command, value === undefined ? {} : { value });
    }
}

/**
 * One part of an object ID made from a key of the Appliance.
 *
 * @param key - Category or command key
 */
function idPart(key: string): string {
    return key.replace(/[^A-Za-z0-9\-_]/g, "_");
}

/**
 * Whether the Appliance (or its `hh` component) doesn't answer now, so the whole poll stops and keeps all values.
 *
 * @param e - The error
 */
function isUnreachable(e: unknown): boolean {
    return e instanceof ApplianceError && (e.kind === "unreachable" || e.kind === "busy");
}

function errorText(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}
