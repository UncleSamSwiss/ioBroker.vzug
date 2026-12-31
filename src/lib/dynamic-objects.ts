/**
 * Objects whose existence, ranges and units depend on what the Appliance reports (Zones, modes, doors): creates
 * them, keeps their values and ranges up to date, deletes the ones that disappear, and turns user changes into
 * commands that are confirmed with the value the Appliance really has.
 */
import type { AdapterPort } from "./adapter-port.ts";
import { ApplianceError } from "./appliance-client.ts";
import type { StateDefinition } from "./appliance-objects.ts";

/** Reads other states of the same Appliance while a write is prepared. */
export interface WriteContext {
    /**
     * Returns the number of a setting kept in ioBroker (or its default).
     *
     * @param id - ID relative to the device, e.g. `zones.fridge1.superCoolDuration`
     */
    setting(id: string): Promise<number>;
}

/** One state of a dynamic channel. */
export interface DynamicState {
    common: StateDefinition;
    /** The value the Appliance reports (not used for settings). */
    value?: ioBroker.StateValue;
    /** A number kept only in ioBroker (e.g. how long SuperCool runs), clamped to `common.min`/`common.max`. */
    setting?: { def: number };
    /** Sends a user change to the Appliance. */
    write?: (val: ioBroker.StateValue, context: WriteContext) => Promise<void>;
}

/** One channel (or folder, if it has no states) of dynamic objects. */
export interface DynamicChannel {
    name: ioBroker.StringOrTranslated;
    states: Record<string, DynamicState>;
}

/** The parts of `common` that follow the Appliance, and the role, so a corrected role reaches existing objects. */
const DYNAMIC_KEYS = ["unit", "min", "max", "step", "role"] as const;

/** Keeps one group of dynamic channels of a device in sync. */
export class DynamicObjects {
    private readonly port: AdapterPort;
    private readonly deviceId: string;
    private readonly folders: Record<string, ioBroker.StringOrTranslated>;
    private channels = new Map<string, DynamicChannel>();
    /** The dynamic part of `common` of each object that exists, by ID relative to the device. */
    private readonly known = new Map<string, string>();

    /**
     * @param port - The adapter
     * @param deviceId - The Appliance's device ID
     * @param folders - Folders the channels live in, by ID relative to the device (e.g. `zones`)
     */
    public constructor(port: AdapterPort, deviceId: string, folders: Record<string, ioBroker.StringOrTranslated>) {
        this.port = port;
        this.deviceId = deviceId;
        this.folders = folders;
    }

    /**
     * Creates, updates and deletes the channels and writes the values from the Appliance.
     *
     * @param channels - All channels of this group, by ID relative to the device (e.g. `zones.fridge1`)
     */
    public async sync(channels: Map<string, DynamicChannel>): Promise<void> {
        for (const [folderId, name] of Object.entries(this.folders)) {
            if (!this.known.has(folderId) && [...channels.keys()].some(id => id.startsWith(`${folderId}.`))) {
                await this.port.setObjectNotExistsAsync(this.full(folderId), {
                    type: "folder",
                    common: { name },
                    native: {},
                });
                this.known.set(folderId, "");
            }
        }
        for (const [channelId, channel] of channels) {
            if (!this.known.has(channelId)) {
                await this.port.setObjectNotExistsAsync(this.full(channelId), {
                    type: "channel",
                    common: { name: channel.name },
                    native: {},
                });
                this.known.set(channelId, "");
            }
            for (const [stateId, state] of Object.entries(channel.states)) {
                await this.ensureState(`${channelId}.${stateId}`, state);
            }
        }
        for (const [channelId, channel] of this.channels) {
            const next = channels.get(channelId);
            if (!next) {
                await this.delete(channelId);
                continue;
            }
            for (const stateId of Object.keys(channel.states)) {
                if (!(stateId in next.states)) {
                    await this.delete(`${channelId}.${stateId}`);
                }
            }
        }
        this.channels = channels;
    }

    /**
     * Handles a user change of one of these states.
     *
     * @param id - ID relative to the device
     * @param val - The new value
     * @param refresh - Reads the Appliance again and calls `sync()`
     * @returns whether the state belongs to this group
     */
    public async handleWrite(id: string, val: ioBroker.StateValue, refresh: () => Promise<void>): Promise<boolean> {
        const state = this.find(id);
        if (!state) {
            return false;
        }
        if (state.setting) {
            await this.port.setStateAsync(this.full(id), { val: clamp(Number(val), state.common), ack: true });
            return true;
        }
        if (!state.write) {
            await this.confirm(id);
            return true;
        }
        try {
            await state.write(val, { setting: settingId => this.readSetting(settingId) });
        } catch (e) {
            if (!(e instanceof ApplianceError)) {
                throw e;
            }
            if (e.kind === "refused") {
                this.port.log.warn(
                    `The Appliance refused to change ${id}: if it is in Standby (display off), switch the Appliance on and try again; also check that its V-ZUG-Home mode allows operation`,
                );
            } else {
                this.port.log.warn(`Changing ${id} failed: ${e.message}`);
            }
        }
        try {
            await refresh();
        } catch (e) {
            this.port.log.debug(`Reading the Appliance after changing ${id} failed: ${String(e)}`);
        }
        if (state.common.role.startsWith("button")) {
            // a button has no value on the Appliance: confirm that the press was handled
            await this.port.setStateAsync(this.full(id), { val, ack: true });
            return true;
        }
        await this.confirm(id);
        return true;
    }

    private async confirm(id: string): Promise<void> {
        const state = this.find(id);
        const current = state?.setting ? undefined : state?.value;
        if (current !== undefined) {
            await this.port.setStateAsync(this.full(id), { val: current, ack: true });
        } else {
            const old = await this.port.getStateAsync(this.full(id));
            await this.port.setStateAsync(this.full(id), { val: old?.ack ? old.val : null, ack: true });
        }
    }

    private find(id: string): DynamicState | undefined {
        const dot = id.lastIndexOf(".");
        return this.channels.get(id.slice(0, dot))?.states[id.slice(dot + 1)];
    }

    private async readSetting(id: string): Promise<number> {
        const state = this.find(id);
        const current = await this.port.getStateAsync(this.full(id));
        const n = Number(current?.val);
        if (current && current.val !== null && Number.isFinite(n)) {
            return n;
        }
        return state?.setting?.def ?? 0;
    }

    private async ensureState(id: string, state: DynamicState): Promise<void> {
        const dynamic = JSON.stringify(DYNAMIC_KEYS.map(key => state.common[key]));
        const known = this.known.get(id);
        if (known === undefined) {
            const existing = await this.port.getObjectAsync(this.full(id));
            if (!existing) {
                const common = Object.fromEntries(
                    Object.entries(state.common).filter(([, v]) => v !== undefined),
                ) as ioBroker.StateCommon;
                await this.port.setObjectNotExistsAsync(this.full(id), { type: "state", common, native: {} });
            } else {
                await this.extendIfChanged(id, existing.common as Partial<ioBroker.StateCommon>, state);
            }
            if (state.setting && !(await this.port.getStateAsync(this.full(id)))) {
                await this.port.setStateAsync(this.full(id), {
                    val: clamp(state.setting.def, state.common),
                    ack: true,
                });
            }
        } else if (known !== dynamic) {
            await this.extendIfChanged(id, {}, state);
        }
        this.known.set(id, dynamic);
        if (state.setting) {
            const current = await this.port.getStateAsync(this.full(id));
            const n = Number(current?.val);
            if (current && Number.isFinite(n) && clamp(n, state.common) !== n) {
                await this.port.setStateAsync(this.full(id), { val: clamp(n, state.common), ack: true });
            }
        } else if (state.value !== undefined) {
            await this.port.setStateChangedAsync(this.full(id), { val: state.value, ack: true });
        }
    }

    private async extendIfChanged(id: string, old: Partial<ioBroker.StateCommon>, state: DynamicState): Promise<void> {
        const changes: Record<string, unknown> = {};
        for (const key of DYNAMIC_KEYS) {
            if (old[key] !== state.common[key]) {
                changes[key] = state.common[key] ?? null;
            }
        }
        if (Object.keys(changes).length > 0) {
            await this.port.extendObjectAsync(this.full(id), { common: changes });
        }
    }

    private async delete(id: string): Promise<void> {
        await this.port.delObjectAsync(this.full(id), { recursive: true });
        for (const key of [...this.known.keys()]) {
            if (key === id || key.startsWith(`${id}.`)) {
                this.known.delete(key);
            }
        }
    }

    private full(id: string): string {
        return `${this.deviceId}.${id}`;
    }
}

function clamp(n: number, common: StateDefinition): number {
    let v = Number.isFinite(n) ? n : 0;
    if (typeof common.min === "number") {
        v = Math.max(common.min, v);
    }
    if (typeof common.max === "number") {
        v = Math.min(common.max, v);
    }
    return v;
}
