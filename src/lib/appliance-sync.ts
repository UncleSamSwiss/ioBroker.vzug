/**
 * Appliance sync: keeps one Appliance's ioBroker device up to date. It owns the polling schedule, turns the
 * Appliance's answers into objects and state values, and handles commands (`ack: false`) for its states.
 */
import type { AdapterPort, Timer } from "./adapter-port.ts";
import { ApplianceClient, ApplianceError, type ApplianceMeta } from "./appliance-client.ts";
import { ApplianceInfo } from "./appliance-info.ts";
import { deviceIdOf, INFO_CHANNEL, STATUS_CHANNEL, type ChannelDefinition } from "./appliance-objects.ts";
import { deriveProgramStatus, type ProgramStatus } from "./program-status.ts";
import { UserSettings } from "./user-settings.ts";

/** Time between two polls, in milliseconds, depending on what the Appliance does. */
export interface PollIntervals {
    /** A program is running or finished. */
    runningMs: number;
    /** No program. */
    idleMs: number;
    /** The Appliance didn't answer. */
    unreachableMs: number;
}

export interface ApplianceSyncOptions {
    /** IP address or host name of the Appliance, optionally with `:port`. */
    host: string;
    /** Username for the login (HTTP digest authentication); no login when empty. */
    username?: string;
    /** Password for the login. */
    password?: string;
    intervals: PollIntervals;
    /** Wait before the retry of a failed request (default 1 s). */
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
    private settingsReadAt: number | undefined;
    private settingsRequested = false;
    private timer: Timer | undefined;
    private polling: Promise<void> | undefined;
    private pollAgain = false;
    private stopped = false;

    public constructor(port: AdapterPort, options: ApplianceSyncOptions) {
        this.port = port;
        this.options = options;
        this.client = new ApplianceClient({
            host: options.host,
            retryDelayMs: options.retryDelayMs,
            timeoutMs: options.timeoutMs,
            username: options.username,
            password: options.password,
        });
    }

    /** Whether the Appliance rejected the login (or requires one) at the last poll. */
    public get loginRejected(): boolean {
        return this.loginRejectedValue;
    }

    /** The host this sync talks to. */
    public get host(): string {
        return this.options.host;
    }

    /** Device ID (serial number), known after the Appliance was reached once. */
    public get deviceId(): string | undefined {
        return this.meta ? deviceIdOf(this.meta.serial) : undefined;
    }

    /** Device ID of the Appliance, or of the device known from an earlier run until the Appliance answers. */
    private get currentDeviceId(): string | undefined {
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
        if (relative === `${deviceId}.info.refresh`) {
            await this.port.setStateAsync(relative, { val: state.val, ack: true });
            this.settingsRequested = true;
            await this.refresh();
            return true;
        }
        await this.settings?.handleCommand(relative.slice(deviceId.length + 1), state);
        return true;
    }

    private trigger(): Promise<void> {
        if (this.stopped) {
            return Promise.resolve();
        }
        this.timer?.cancel();
        this.timer = undefined;
        if (this.polling) {
            this.pollAgain = true;
            return this.polling;
        }
        this.polling = this.runPolls();
        return this.polling;
    }

    private async runPolls(): Promise<void> {
        try {
            do {
                this.pollAgain = false;
                await this.pollOnce();
            } while (this.pollAgain && !this.stopped);
        } finally {
            this.polling = undefined;
            this.scheduleNext();
        }
    }

    private scheduleNext(): void {
        if (this.stopped) {
            return;
        }
        const { intervals } = this.options;
        let ms = intervals.runningMs;
        if (!this.reachable) {
            ms = intervals.unreachableMs;
        } else if (this.lastStatus?.state === "idle") {
            ms = intervals.idleMs;
        }
        this.timer = this.port.setTimer(() => {
            this.timer = undefined;
            void this.trigger();
        }, ms);
    }

    private async pollOnce(): Promise<void> {
        try {
            if (!this.meta) {
                const meta = await this.client.readMeta();
                await this.createObjects(meta);
                this.meta = meta;
                this.settings = new UserSettings(this.port, this.client, deviceIdOf(meta.serial));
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
            this.lastStatus = status;
            await this.info?.poll();
            this.loginRejectedValue = false;
            await this.setReachable(true);
        } catch (e) {
            if (this.stopped) {
                return;
            }
            this.loginRejectedValue = e instanceof ApplianceError && e.kind === "authFailed";
            if (this.loginRejectedValue) {
                const what = this.options.username ? "rejected the login" : "requires a login";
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
        this.settingsReadAt = now;
    }

    /**
     * Writes `info.reachable` and logs a change.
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
        await this.port.setObjectNotExistsAsync(deviceId, {
            type: "device",
            common: { name },
            native: { host: this.host },
        });
        await this.port.extendObjectAsync(deviceId, { common: { name }, native: { host: this.host } });
        await this.createChannel(deviceId, INFO_CHANNEL);
        await this.createChannel(deviceId, STATUS_CHANNEL, id => !WASHER_ONLY.includes(id) || meta.type === "WA");
        this.info = new ApplianceInfo(this.port, this.client, deviceId, meta);
        await this.info.createObjects();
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
                await this.port.setObjectNotExistsAsync(`${channelId}.${id}`, { type: "state", common, native: {} });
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
