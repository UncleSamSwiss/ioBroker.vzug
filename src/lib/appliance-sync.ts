/**
 * Appliance sync: keeps one Appliance's ioBroker device up to date. It owns the polling schedule, turns the
 * Appliance's answers into objects and state values, and handles commands (`ack: false`) for its states.
 */
import type { AdapterPort, Timer } from "./adapter-port.ts";
import {
    ApplianceClient,
    ApplianceError,
    type ApplianceConnection,
    type ApplianceMeta,
    type ProgramEntry,
} from "./appliance-client.ts";
import { versionAtLeast } from "./api-version.ts";
import { ApplianceInfo } from "./appliance-info.ts";
import { deviceIdOf, INFO_CHANNEL, STATUS_CHANNEL, type ChannelDefinition } from "./appliance-objects.ts";
import { COOLING_ZONES, CoolingExtension } from "./cooling.ts";
import { FIRMWARE_CHANNEL, FirmwareSync } from "./firmware.ts";
import { OptiDos } from "./optidos.ts";
import { HOB_ZONES } from "./hob.ts";
import { OVEN_ZONES } from "./oven.ts";
import { ProgramControl } from "./program-control.ts";
import { deriveProgramStatus, type ProgramStatus } from "./program-status.ts";
import { UserSettings } from "./user-settings.ts";
import { indexZones, zoneKind, ZoneFeature } from "./zones.ts";

/** Time between two polls, in milliseconds, depending on what the Appliance does. */
export interface PollIntervals {
    /** A program is running or finished. */
    runningMs: number;
    /** No program. */
    idleMs: number;
    /** The Appliance didn't answer. */
    unreachableMs: number;
    /** Firmware (default 6 h); faster while an update runs. */
    firmwareMs?: number;
}

/** What a poll reads. */
interface PollParts {
    status: boolean;
    firmware: boolean;
}

const ALL_PARTS: PollParts = { status: true, firmware: true };
const FIRMWARE_ONLY: PollParts = { status: false, firmware: true };
/** Status and firmware polls due within this time of each other run together. */
const JOIN_MS = 5_000;

/** Options of one Appliance sync: its connection (row of the Appliance table) and the polling. */
export interface ApplianceSyncOptions {
    /** The row of the Appliance table. */
    connection: ApplianceConnection;
    /** Poll intervals. */
    intervals: PollIntervals;
    /** Wait before the retry of a failed read (default 1 s). */
    retryDelayMs?: number;
    /** Timeout of one request (default 10 s). */
    timeoutMs?: number;
    /** Time between two reads of the User settings (default 1 h); they are also read when a program starts or ends. */
    settingsMs?: number;
    /**
     * Device ID of an existing device that belongs to this host, from an earlier run. Until the Appliance
     * answers, its `info.reachable` and refresh button are handled through this device.
     */
    knownDeviceId?: string;
    /** Called whenever the reachability changes (also on the first poll). */
    onReachableChange?: (reachable: boolean) => void;
}

/** An end time that moves by less than this is kept, so it doesn't jitter from poll to poll. */
const END_TIME_JITTER_MS = 2 * 60_000;

/** States of `status.*` that only washers have. */
const WASHER_ONLY = ["addWash", "hygiene"];

/** Keeps one Appliance in sync. */
export class ApplianceSync {
    private readonly port: AdapterPort;
    private readonly options: ApplianceSyncOptions;
    private readonly client: ApplianceClient;
    private meta: ApplianceMeta | undefined;
    private info: ApplianceInfo | undefined;
    private reachableValue: boolean | undefined;
    private loginRejectedValue = false;
    private lastStatus: ProgramStatus | undefined;
    private endTime: number | null = null;
    private lastError = "";
    private settings: UserSettings | undefined;
    /** Only for washers. */
    private optidos: OptiDos | undefined;
    private settingsReadAt: number | undefined;
    private settingsRequested = false;
    private timer: Timer | undefined;
    private polling: Promise<void> | undefined;
    private pollAgain = false;
    private pendingParts: PollParts = { status: false, firmware: false };
    private statusPolled = false;
    private firmwarePolled = false;
    private statusDueAt = 0;
    private firmwareDueAt = 0;
    private readonly firmware: FirmwareSync;
    private stopped = false;
    private zones: ZoneFeature | undefined;
    private programControl: ProgramControl | undefined;
    /** The Programs are read again on the next poll (at start and after the refresh button). */
    private programsOutdated = true;
    /** The Zone that runs the Programs (the first oven Zone, e.g. `cookingChamber1`), and whether it runs one now. */
    private programZone: { name: string; running: boolean } | undefined;

    /**
     * @param port - The adapter port
     * @param options - Connection and polling
     */
    public constructor(port: AdapterPort, options: ApplianceSyncOptions) {
        this.port = port;
        this.options = options;
        const { host, username, password } = options.connection;
        this.client = new ApplianceClient({
            host,
            username,
            password,
            retryDelayMs: options.retryDelayMs,
            timeoutMs: options.timeoutMs,
            setTimer: port.setTimer,
        });
        this.firmware = new FirmwareSync(port, this.client, options.intervals.firmwareMs ?? 6 * 3600_000);
    }

    /** Whether the Appliance rejected the login (or requires one) at the last poll. */
    public get loginRejected(): boolean {
        return this.loginRejectedValue;
    }

    /** The host this sync talks to. */
    public get host(): string {
        return this.options.connection.host;
    }

    /** Device ID (serial number), known after the Appliance was reached once. */
    public get deviceId(): string | undefined {
        return this.meta ? deviceIdOf(this.meta.serial) : undefined;
    }

    /** Device ID of the Appliance, or of the device known from an earlier run until the Appliance answers. */
    public get currentDeviceId(): string | undefined {
        return this.deviceId ?? this.options.knownDeviceId;
    }

    /** Whether the last poll reached the Appliance. */
    public get reachable(): boolean {
        return this.reachableValue === true;
    }

    /** Starts polling; resolves when the first poll is done. */
    public start(): Promise<void> {
        return this.trigger();
    }

    /** Polls now (or right after the poll that is running); resolves when that poll is done. */
    public refresh(): Promise<void> {
        return this.trigger();
    }

    /** Stops all timers and running requests. */
    public stop(): void {
        this.stopped = true;
        this.timer?.cancel();
        this.timer = undefined;
        this.client.close();
    }

    /**
     * Handles a state change of the adapter.
     *
     * @param id - Full state ID
     * @param state - The new state
     * @returns whether the state belongs to this Appliance
     */
    public async handleStateChange(id: string, state: ioBroker.State | null | undefined): Promise<boolean> {
        const deviceId = this.currentDeviceId;
        if (!deviceId || !id.startsWith(`${this.port.namespace}.${deviceId}.`)) {
            return false;
        }
        if (!state || state.ack) {
            return true;
        }
        const relative = id.slice(this.port.namespace.length + 1);
        if (this.zones && (await this.zones.handleStateChange(relative.slice(deviceId.length + 1), state))) {
            return true;
        }
        if (relative === `${deviceId}.info.refresh`) {
            await this.port.setStateAsync(relative, { val: state.val, ack: true });
            this.settingsRequested = true;
            this.programsOutdated = true;
            await this.refresh();
            return true;
        }
        if (this.programControl && (await this.programControl.handleStateChange(relative, state))) {
            return true;
        }
        if (relative === `${deviceId}.firmware.check`) {
            await this.port.setStateAsync(relative, { val: state.val, ack: true });
            await this.firmware.check(deviceId);
            await this.trigger(FIRMWARE_ONLY);
            return true;
        }
        if (relative === `${deviceId}.firmware.install`) {
            await this.port.setStateAsync(relative, { val: state.val, ack: true });
            await this.trigger(FIRMWARE_ONLY);
            if (await this.firmware.install(deviceId)) {
                await this.trigger(FIRMWARE_ONLY);
            }
            return true;
        }
        const relativeToDevice = relative.slice(deviceId.length + 1);
        if (!(await this.optidos?.handleCommand(relativeToDevice, state))) {
            await this.settings?.handleCommand(relativeToDevice, state);
        }
        return true;
    }

    private trigger(parts: PollParts = ALL_PARTS): Promise<void> {
        if (this.stopped) {
            return Promise.resolve();
        }
        this.timer?.cancel();
        this.timer = undefined;
        this.pendingParts = {
            status: this.pendingParts.status || parts.status,
            firmware: this.pendingParts.firmware || parts.firmware,
        };
        if (this.polling) {
            this.pollAgain = true;
            return this.polling;
        }
        this.polling = this.runPolls();
        return this.polling;
    }

    private async runPolls(): Promise<void> {
        this.statusPolled = false;
        this.firmwarePolled = false;
        try {
            do {
                this.pollAgain = false;
                const parts = this.pendingParts;
                this.pendingParts = { status: false, firmware: false };
                await this.pollOnce(parts);
            } while (this.pollAgain && !this.stopped);
        } finally {
            this.polling = undefined;
            this.scheduleNext();
        }
    }

    /**
     * Schedules one timer for what is due first: the status (by program state and reachability) or the
     * firmware (by its own interval, faster while an update runs).
     */
    private scheduleNext(): void {
        if (this.stopped) {
            return;
        }
        const now = Date.now();
        let statusMs: number;
        if (this.statusPolled || !this.reachable) {
            const { intervals } = this.options;
            statusMs = intervals.runningMs;
            if (!this.reachable) {
                statusMs = intervals.unreachableMs;
            } else if (this.lastStatus?.state === "idle") {
                statusMs = intervals.idleMs;
            }
            this.statusDueAt = now + statusMs;
        } else {
            statusMs = Math.max(0, this.statusDueAt - now);
        }
        let ms = statusMs;
        let parts: PollParts = { status: true, firmware: false };
        if (this.reachable && this.meta) {
            let firmwareMs: number;
            if (this.firmwarePolled) {
                firmwareMs = this.firmware.nextDelayMs();
                this.firmwareDueAt = now + firmwareMs;
            } else {
                firmwareMs = Math.max(0, this.firmwareDueAt - now);
            }
            if (firmwareMs + JOIN_MS < statusMs) {
                ms = firmwareMs;
                parts = FIRMWARE_ONLY;
            } else {
                // a firmware poll due shortly after the status poll runs with it, not as a poll of its own
                ms = Math.min(statusMs, firmwareMs);
                parts = { status: true, firmware: firmwareMs <= statusMs + JOIN_MS };
            }
        }
        this.timer = this.port.setTimer(() => {
            this.timer = undefined;
            // nothing awaits a scheduled poll: catch what pollOnce() lets through (e.g. a state write that
            // fails); runPolls() has already scheduled the next poll
            this.trigger(parts).catch((e: unknown) => {
                if (!this.stopped) {
                    this.logOnce(
                        "error",
                        `Polling the Appliance at ${this.host} failed: ${String(e)}. The adapter keeps polling; ` +
                            "if this error stays, check the ioBroker log for problems with the states database " +
                            "and restart the adapter instance",
                    );
                }
            });
        }, ms);
    }

    private async pollOnce(parts: PollParts): Promise<void> {
        if (!parts.status && this.meta && this.reachable && this.deviceId) {
            await this.pollFirmware(this.deviceId);
            return;
        }
        try {
            if (!this.meta) {
                const meta = await this.client.readMeta();
                await this.createObjects(meta);
                this.meta = meta;
                this.settings = new UserSettings(this.port, this.client, deviceIdOf(meta.serial));
                if (meta.type === "WA") {
                    // an Appliance that doesn't report its hh API version is treated as older than 1.12
                    const fromUserSettings = versionAtLeast(meta.hhApiVersion, [1, 12], "old");
                    this.optidos = new OptiDos(this.port, this.client, deviceIdOf(meta.serial), fromUserSettings);
                }
                if (ProgramControl.accepts(meta.type)) {
                    this.programControl = new ProgramControl(this.port, this.client, {
                        deviceId: deviceIdOf(meta.serial),
                        hhApiVersion: meta.hhApiVersion,
                        isRunning: () => this.lastStatus?.state === "running" || this.programZone?.running === true,
                        remoteStart: this.options.connection.remoteStart === true,
                        refresh: () => this.refresh(),
                        programZone: () => this.programZone?.name,
                    });
                }
            }
            const device = await this.client.getAiDeviceStatus();
            const programs = await this.client.getProgram().catch((e: unknown) => {
                if (e instanceof ApplianceError && e.kind === "refused") {
                    return [];
                }
                throw e;
            });
            const fetchedAt = Date.now();
            const status = deriveProgramStatus(device, programs);
            await this.writeStatus(status, fetchedAt);
            await this.refreshSettingsIfDue(status, fetchedAt);
            await this.optidos?.updateLevels(programs);
            this.lastStatus = status;
            this.statusPolled = true;
            // the Eco info before the Zones: the door openings of fridges come from the same getEcoInfo answer
            await this.info?.poll();
            await this.updateZones(programs);
            if (this.programControl) {
                if (this.programsOutdated) {
                    await this.programControl.sync();
                    this.programsOutdated = false;
                }
                await this.programControl.writeStatus(programs);
            }
            this.loginRejectedValue = false;
            if (parts.firmware && this.deviceId) {
                await this.pollFirmware(this.deviceId);
            }
            await this.setReachable(true);
        } catch (e) {
            if (this.stopped) {
                return;
            }
            if (await this.busyUpdating(e)) {
                return;
            }
            this.loginRejectedValue = e instanceof ApplianceError && e.kind === "authFailed";
            if (this.loginRejectedValue) {
                const what = this.options.connection.username ? "rejected the login" : "requires a login";
                await this.setReachable(
                    false,
                    `The Appliance at ${this.host} ${what}: check username and password in the adapter settings`,
                    "error",
                );
            } else if (e instanceof ApplianceError) {
                await this.setReachable(false, e.message);
            } else {
                this.logOnce("error", `Updating the Appliance at ${this.host} failed: ${String(e)}`);
            }
        }
    }

    /**
     * Handles a failed status poll of an Appliance that is busy with a firmware update: `hh` answers HTTP 503
     * while the update is installed, and nothing answers while the Appliance restarts. The last values stay, the
     * Appliance stays reachable, and the firmware is polled (every 5 s while the update runs).
     *
     * @param e - Why the poll failed
     * @returns whether the failure was handled
     */
    private async busyUpdating(e: unknown): Promise<boolean> {
        const deviceId = this.deviceId;
        if (!(e instanceof ApplianceError) || !deviceId) {
            return false;
        }
        const busy = e.kind === "busy";
        if (!busy && !(e.kind === "unreachable" && this.firmware.updating)) {
            return false;
        }
        this.port.log.debug(`${deviceId} is busy (firmware update), keeping the last values: ${e.message}`);
        this.statusPolled = true;
        if (busy) {
            // also an update started elsewhere (e.g. in the V-ZUG app): the firmware poll finds it
            await this.pollFirmware(deviceId);
            await this.setReachable(true);
        }
        return true;
    }

    private async pollFirmware(deviceId: string): Promise<void> {
        if (await this.firmware.poll(deviceId)) {
            // the update may change User settings and Programs: read everything again
            this.settingsRequested = true;
            this.programsOutdated = true;
            this.pendingParts = { ...this.pendingParts, status: true };
            this.pollAgain = true;
        }
        this.firmwarePolled = true;
    }

    /**
     * Reads the User settings on their interval, when a program starts or ends, and after the refresh button.
     *
     * @param status - The program status of this poll
     * @param now - Time of this poll
     */
    private async refreshSettingsIfDue(status: ProgramStatus, now: number): Promise<void> {
        const intervalMs = this.options.settingsMs ?? 3_600_000;
        const due =
            this.settingsRequested ||
            this.settingsReadAt === undefined ||
            now - this.settingsReadAt >= intervalMs ||
            (this.lastStatus !== undefined && this.lastStatus.state !== status.state);
        if (!due || !this.settings) {
            return;
        }
        this.settingsRequested = false;
        await this.settings.refresh();
        await this.optidos?.refresh();
        this.settingsReadAt = now;
    }

    /**
     * Creates the Zone objects when the Appliance first reports Zones, and updates them.
     *
     * @param programs - Answer of `hh getProgram`
     */
    private async updateZones(programs: ProgramEntry[]): Promise<void> {
        const deviceId = this.deviceId;
        const zones = [...indexZones(programs)];
        if (!this.zones && deviceId && zones.length > 0) {
            // the modes and door openings exist only on fridges and wine coolers (and on fridges without Zone
            // kinds we know, to be safe); ovens, steamers and hobs don't have them
            const cooling = !zones.every(([zone, entry]) =>
                ["oven", "warmingDrawer", "timer", "hob"].includes(zoneKind(zone, entry)),
            );
            this.zones = new ZoneFeature(this.port, this.client, deviceId, {
                handlers: { ...COOLING_ZONES, ...HOB_ZONES, ...OVEN_ZONES },
                extensions: cooling ? [new CoolingExtension(this.client, () => this.info?.ecoInfo)] : [],
                hhApiVersion: this.meta?.hhApiVersion,
            });
        }
        await this.zones?.update(programs);
        // like the V-ZUG app, ovens get their Programs in the first oven Zone
        const ovenZone = zones.find(([zone, entry]) => zoneKind(zone, entry) === "oven");
        this.programZone = ovenZone && {
            name: ovenZone[0],
            running: ovenZone[1].status === "active" || ovenZone[1].status === "timed",
        };
    }

    /**
     * Writes `info.reachable` and the inverted `info.unreachable`, and logs a change.
     *
     * @param reachable - Whether the Appliance answered
     * @param reason - Why it is not reachable
     * @param level - With `error`, `reason` is logged as it is (a problem the user must fix)
     */
    private async setReachable(reachable: boolean, reason = "", level: "info" | "error" = "info"): Promise<void> {
        const changed = this.reachableValue !== reachable;
        this.reachableValue = reachable;
        const deviceId = this.currentDeviceId;
        if (deviceId) {
            await this.port.setStateChangedAsync(`${deviceId}.info.reachable`, { val: reachable, ack: true });
            await this.port.setStateChangedAsync(`${deviceId}.info.unreachable`, { val: !reachable, ack: true });
        }
        if (reachable) {
            if (changed) {
                const name = this.meta ? `${this.meta.description} (${this.meta.serial})` : "Appliance";
                this.port.log.info(`Connected to ${name} at ${this.host}`);
            }
            this.lastError = "";
        } else if (level === "error") {
            this.logOnce("error", reason);
        } else {
            this.logOnce("info", `The Appliance at ${this.host} is not reachable (${reason}), retrying later`);
        }
        if (changed) {
            this.options.onReachableChange?.(reachable);
        }
    }

    /**
     * Logs a message only if it differs from the last one, so a lasting problem isn't logged every poll.
     *
     * @param level - Log level
     * @param message - Message
     */
    private logOnce(level: "info" | "warn" | "error", message: string): void {
        if (message !== this.lastError) {
            this.lastError = message;
            this.port.log[level](message);
        } else {
            this.port.log.debug(message);
        }
    }

    private async createObjects(meta: ApplianceMeta): Promise<void> {
        const deviceId = deviceIdOf(meta.serial);
        if (!deviceId) {
            throw new ApplianceError("invalidAnswer", "The Appliance reports no serial number");
        }
        const name = meta.description || meta.model || meta.serial;
        // admin shows the device as connected or not from this state
        const statusStates = { onlineId: `${this.port.namespace}.${deviceId}.info.reachable` };
        await this.port.setObjectNotExistsAsync(deviceId, {
            type: "device",
            common: { name, statusStates },
            native: { host: this.host },
        });
        // also for devices created by an earlier version
        await this.port.extendObjectAsync(deviceId, { common: { name, statusStates }, native: { host: this.host } });
        await this.createChannel(deviceId, INFO_CHANNEL);
        await this.createChannel(deviceId, STATUS_CHANNEL, id => !WASHER_ONLY.includes(id) || meta.type === "WA");
        this.info = new ApplianceInfo(this.port, this.client, deviceId, meta);
        await this.info.createObjects();
        await this.createChannel(deviceId, FIRMWARE_CHANNEL);
        await this.port.subscribeStatesAsync(`${deviceId}.*`);

        const info = `${deviceId}.info`;
        await this.port.setStateChangedAsync(`${info}.model`, { val: meta.description, ack: true });
        await this.port.setStateChangedAsync(`${info}.type`, { val: meta.type, ack: true });
        await this.port.setStateChangedAsync(`${info}.serial`, { val: meta.serial, ack: true });
        await this.port.setStateChangedAsync(`${info}.articleNumber`, { val: meta.articleNumber, ack: true });
    }

    private async createChannel(
        deviceId: string,
        channel: ChannelDefinition,
        include: (id: string) => boolean = () => true,
    ): Promise<void> {
        const channelId = `${deviceId}.${channel.id}`;
        await this.port.setObjectNotExistsAsync(channelId, {
            type: "channel",
            common: { name: channel.name },
            native: {},
        });
        for (const [id, common] of Object.entries(channel.states)) {
            if (include(id)) {
                const stateId = `${channelId}.${id}`;
                await this.port.setObjectNotExistsAsync(stateId, { type: "state", common, native: {} });
                // a role corrected in a later version also reaches objects created before
                const existing = await this.port.getObjectAsync(stateId);
                if (existing && existing.common.role !== common.role) {
                    await this.port.extendObjectAsync(stateId, { common: { role: common.role } });
                }
            }
        }
    }

    private async writeStatus(status: ProgramStatus, fetchedAt: number): Promise<void> {
        const deviceId = this.deviceId;
        if (!deviceId) {
            return;
        }
        let endTime: number | null = null;
        if (status.state === "running" && status.remainingMinutes !== null) {
            endTime = Math.floor((fetchedAt + status.remainingMinutes * 60_000) / 60_000) * 60_000;
            if (this.endTime !== null && Math.abs(endTime - this.endTime) < END_TIME_JITTER_MS) {
                endTime = this.endTime;
            }
        } else if (status.state === "finished") {
            endTime = this.endTime ?? Math.floor(fetchedAt / 60_000) * 60_000;
        }
        this.endTime = endTime;

        const s = `${deviceId}.status`;
        const write = (id: string, val: ioBroker.StateValue): Promise<unknown> =>
            this.port.setStateChangedAsync(`${s}.${id}`, { val, ack: true });
        await write("program", status.program);
        await write("statusText", status.statusText);
        await write("state", status.state);
        await write("endTime", endTime);
        await write("remaining", status.remainingMinutes);
        if (this.meta?.type === "WA") {
            await write("addWash", status.addWash ?? false);
            await write("hygiene", status.hygiene ?? false);
        }
    }
}
