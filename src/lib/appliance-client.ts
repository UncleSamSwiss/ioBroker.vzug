/**
 * Appliance client: talks to one V-ZUG Appliance over its local HTTP API.
 *
 * Requests are `GET /<component>?command=<name>[&value=<url-encoded value>]`. The `ai` component is the network
 * interface (device status, firmware, updates, cloud, push notifications), the `hh` component the household
 * appliance (device info, User settings, programs, Eco info, V-ZUG-Home mode). Requests to one Appliance run one
 * after the other (concurrent requests make Appliances answer `400.03` more often), and each failed read is
 * retried once (writes are sent once). With a username, requests use HTTP digest authentication.
 */
import { randomBytes } from "node:crypto";
import type { SetTimer } from "./adapter-port.ts";
import { digestAuthorization, parseDigestChallenge, type DigestChallenge } from "./digest-auth.ts";

export type Component = "ai" | "hh";

/**
 * Why a request failed:
 * - `unreachable`: no answer (network error, timeout, closed client)
 * - `authFailed`: the Appliance rejected the login (HTTP 401)
 * - `refused`: the Appliance doesn't know or doesn't allow the command now (HTTP 404, e.g. in Standby, or HTTP 403,
 *   e.g. a dishwasher that gets a program while its display is off)
 * - `busy`: the Appliance answers, but this component is temporarily unavailable (HTTP 503, e.g.
 *   `{"error":{"code":503.01,"message":"HHG temporarily unavailable."}}` from `hh` while a firmware update is
 *   installed)
 * - `invalidAnswer`: an error answer like `{"error":{"code":400.03}}` or an answer that can't be parsed
 */
export type ApplianceErrorKind = "unreachable" | "authFailed" | "refused" | "busy" | "invalidAnswer";

/** Failures that a retry doesn't fix. */
const NOT_RETRIED: ApplianceErrorKind[] = ["authFailed", "refused", "busy"];

/** A failed request to an Appliance. */
export class ApplianceError extends Error {
    public readonly kind: ApplianceErrorKind;
    /** The `code` of an `{"error":{"code":…}}` answer, if there was one. */
    public readonly code: number | undefined;

    public constructor(kind: ApplianceErrorKind, message: string, code?: number) {
        super(message);
        this.name = "ApplianceError";
        this.kind = kind;
        this.code = code;
    }
}

/** Answer of `ai getDeviceStatus`. */
export interface AiDeviceStatus {
    DeviceName: string;
    Serial: string;
    /** `"true"` when idle or in Standby, `"false"` while a program runs or is finished. */
    Inactive: string;
    Program: string;
    Status: string;
    ProgramEnd: { End: string; EndType: string };
    deviceUuid?: string;
}

/** Answer of `hh getDeviceInfo` (hh API 1.3 and later). */
export interface DeviceInfo {
    model: string;
    description: string;
    type: string;
    name: string;
    serialNumber: string;
    articleNumber: string;
    apiVersion: string;
    zhMode?: number;
}

/** A parameter of a program as the Appliance reports it, e.g. `{"set":40}` or `{"act":false}`. */
export interface ProgramValue {
    set?: unknown;
    act?: unknown;
    min?: unknown;
    max?: unknown;
    step?: unknown;
    options?: unknown[];
}

/** One entry of `hh getProgram`: the Selected or Running program, or a Zone. */
export interface ProgramEntry {
    id?: number;
    zone?: string;
    status?: string;
    name?: string;
    [key: string]: ProgramValue | string | number | undefined;
}

/** What identifies an Appliance, read once when it is first reached. */
export interface ApplianceMeta {
    serial: string;
    /** Model description, e.g. `AdoraWash V4000`. */
    description: string;
    /** Model code, e.g. `AW4T`. */
    model: string;
    /** Appliance type code, e.g. `WA` (washer); empty if unknown. */
    type: string;
    articleNumber: string;
    /** Version of the `ai` API, e.g. `1.8.0`, if the Appliance reports it. */
    aiApiVersion: string | undefined;
    /** Version of the `hh` API, e.g. `1.7.0`, if the Appliance reports it. */
    hhApiVersion: string | undefined;
}

/** How to reach and use one Appliance: one row of the Appliance table. */
export interface ApplianceConnection {
    /** IP address or host name, optionally with `:port` or an `http://` prefix. */
    host: string;
    /** Username for HTTP digest authentication; no login when empty. */
    username?: string;
    /** Password for HTTP digest authentication (already decrypted). */
    password?: string;
    /** Whether Programs may be started from ioBroker (Remote start); default not. Not used by the client. */
    remoteStart?: boolean;
}

/** Options of the client: the connection without `remoteStart`, timeouts and the timer function. */
export interface ApplianceClientOptions extends Omit<ApplianceConnection, "remoteStart"> {
    /** Timeout of one request in milliseconds (default 10 s). */
    timeoutMs?: number;
    /** Wait before the retry of a failed read in milliseconds (default 1 s). */
    retryDelayMs?: number;
    /** The adapter's timers, for the wait before a retry. */
    setTimer: SetTimer;
}

/** Options of one command. */
export interface CommandOptions {
    /** The `value` parameter; objects are sent as compact JSON. */
    value?: string | Record<string, unknown>;
    /** Number of attempts (default: 2 = one retry for reads, 1 for writes). */
    attempts?: number;
}

/** Talks to one Appliance. */
export class ApplianceClient {
    public readonly baseUrl: string;
    private readonly timeoutMs: number;
    private readonly retryDelayMs: number;
    private readonly setTimer: SetTimer;
    private readonly closing = new AbortController();
    private queue: Promise<unknown> = Promise.resolve();
    private readonly login: { username: string; password: string } | undefined;
    /** The last digest challenge, reused (with a counted `nc`) until the Appliance sends a new one. */
    private challenge: DigestChallenge | undefined;
    private nonceCount = 0;

    /**
     * @param options - Host, login, timeouts and timers
     */
    public constructor(options: ApplianceClientOptions) {
        const host = options.host.trim().replace(/\/+$/, "");
        this.baseUrl = /^https?:\/\//i.test(host) ? host : `http://${host}`;
        this.timeoutMs = options.timeoutMs ?? 10_000;
        this.retryDelayMs = options.retryDelayMs ?? 1_000;
        this.setTimer = options.setTimer;
        if (options.username) {
            this.login = { username: options.username, password: options.password ?? "" };
        }
    }

    /** Aborts all running requests; later requests fail as `unreachable`. */
    public close(): void {
        this.closing.abort();
    }

    /** Reads what identifies the Appliance: serial, model, type and API versions. */
    public async readMeta(): Promise<ApplianceMeta> {
        const aiApiVersion = await this.optional(this.apiVersion("ai"));
        const hhApiVersion = await this.optional(this.apiVersion("hh"));
        const info = await this.optional(this.getDeviceInfo());
        if (info) {
            return {
                serial: info.serialNumber,
                description: info.description,
                model: info.model,
                type: info.type,
                articleNumber: info.articleNumber,
                aiApiVersion,
                hhApiVersion: hhApiVersion ?? info.apiVersion,
            };
        }
        // Appliances before hh API 1.3 have no getDeviceInfo
        const status = await this.getAiDeviceStatus();
        const description = (await this.optional(this.commandText("ai", "getModelDescription"))) ?? "";
        return {
            serial: status.Serial,
            description: description.trim(),
            model: "",
            type: "",
            articleNumber: "",
            aiApiVersion,
            hhApiVersion,
        };
    }

    /** `ai getDeviceStatus`: program, status text and end time. */
    public async getAiDeviceStatus(): Promise<AiDeviceStatus> {
        const answer = await this.commandJson("ai", "getDeviceStatus");
        if (!isRecord(answer) || typeof answer.Inactive !== "string") {
            throw new ApplianceError("invalidAnswer", "Unexpected answer to getDeviceStatus");
        }
        const end = isRecord(answer.ProgramEnd) ? answer.ProgramEnd : {};
        return {
            DeviceName: asString(answer.DeviceName),
            Serial: asString(answer.Serial),
            Inactive: answer.Inactive,
            Program: asString(answer.Program),
            Status: asString(answer.Status),
            ProgramEnd: { End: asString(end.End), EndType: asString(end.EndType) },
            deviceUuid: typeof answer.deviceUuid === "string" ? answer.deviceUuid : undefined,
        };
    }

    /** `hh getDeviceInfo`. */
    public async getDeviceInfo(): Promise<DeviceInfo> {
        const answer = await this.commandJson("hh", "getDeviceInfo");
        if (!isRecord(answer) || typeof answer.serialNumber !== "string") {
            throw new ApplianceError("invalidAnswer", "Unexpected answer to getDeviceInfo");
        }
        return {
            model: asString(answer.model),
            description: asString(answer.description),
            type: asString(answer.type),
            name: asString(answer.name),
            serialNumber: answer.serialNumber,
            articleNumber: asString(answer.articleNumber),
            apiVersion: asString(answer.apiVersion),
            zhMode: typeof answer.zhMode === "number" ? answer.zhMode : undefined,
        };
    }

    /** `hh getProgram` without value: the Selected or Running program (or the Zones). */
    public async getProgram(): Promise<ProgramEntry[]> {
        const answer = await this.commandJson("hh", "getProgram");
        if (answer === undefined) {
            return [];
        }
        if (!Array.isArray(answer)) {
            throw new ApplianceError("invalidAnswer", "Unexpected answer to getProgram");
        }
        return answer.filter(isRecord) as ProgramEntry[];
    }

    /**
     * Sends a command and parses the answer as JSON (`undefined` for an empty answer).
     *
     * @param component - `ai` or `hh`
     * @param command - The command name
     * @param options - Value and attempts
     */
    public async commandJson(component: Component, command: string, options: CommandOptions = {}): Promise<unknown> {
        const text = await this.command(component, command, options, true);
        return text === "" ? undefined : JSON.parse(text);
    }

    /**
     * Sends a command and returns the answer as text.
     *
     * @param component - `ai` or `hh`
     * @param command - The command name
     * @param options - Value and attempts
     */
    public async commandText(component: Component, command: string, options: CommandOptions = {}): Promise<string> {
        return this.command(component, command, options, false);
    }

    private async apiVersion(component: Component): Promise<string | undefined> {
        const answer = await this.commandJson(component, "getAPIVersion");
        return isRecord(answer) && typeof answer.value === "string" ? answer.value : undefined;
    }

    /**
     * Returns undefined when the Appliance refuses or doesn't know the command.
     *
     * @param request - The running request
     */
    private async optional<T>(request: Promise<T>): Promise<T | undefined> {
        try {
            return await request;
        } catch (e) {
            if (e instanceof ApplianceError && (e.kind === "refused" || e.kind === "invalidAnswer")) {
                return undefined;
            }
            throw e;
        }
    }

    private command(component: Component, command: string, options: CommandOptions, json: boolean): Promise<string> {
        const run = this.queue.then(() => this.send(component, command, options, json));
        this.queue = run.catch(() => undefined);
        return run;
    }

    private async send(component: Component, command: string, options: CommandOptions, json: boolean): Promise<string> {
        // a write the Appliance refuses must reach it only once: only reads are retried
        const attempts = Math.max(1, options.attempts ?? (isWriteCommand(command) ? 1 : 2));
        let lastError: ApplianceError | undefined;
        for (let attempt = 1; attempt <= attempts; attempt++) {
            if (attempt > 1 && this.retryDelayMs > 0) {
                await this.wait(this.retryDelayMs);
            }
            try {
                return await this.sendOnce(component, command, options.value, json);
            } catch (e) {
                const error = toApplianceError(e, command);
                if (NOT_RETRIED.includes(error.kind) || this.closing.signal.aborted) {
                    throw error;
                }
                lastError = error;
            }
        }
        throw lastError ?? new ApplianceError("unreachable", `${command} failed`);
    }

    private async sendOnce(
        component: Component,
        command: string,
        value: CommandOptions["value"],
        json: boolean,
    ): Promise<string> {
        if (this.closing.signal.aborted) {
            throw new ApplianceError("unreachable", "The client was closed");
        }
        // Build the query by hand: some Appliances only accept %20 for spaces and this order of parameters
        let url = `${this.baseUrl}/${component}?command=${encodeURIComponent(command)}`;
        if (value !== undefined) {
            const text = typeof value === "string" ? value : JSON.stringify(value);
            url += `&value=${encodeURIComponent(text)}`;
        }
        url += `&_=${Date.now()}`;

        let { response, body } = await this.fetchOnce(url, command);
        if (response.status === 401 && this.login) {
            // The first request, or the nonce expired: answer the new challenge once
            const challenge = parseDigestChallenge(response.headers.get("www-authenticate"));
            if (challenge) {
                this.challenge = challenge;
                this.nonceCount = 0;
                ({ response, body } = await this.fetchOnce(url, command));
            }
        }
        if (response.status === 401) {
            this.challenge = undefined;
            throw new ApplianceError(
                "authFailed",
                this.login
                    ? `${command}: the Appliance rejected the login`
                    : `${command}: the Appliance requires a login`,
            );
        }
        const errorCode = parseErrorCode(body);
        if (response.status === 404 || errorCode === 404) {
            throw new ApplianceError("refused", `${command}: refused by the Appliance (404)`, 404);
        }
        if (response.status === 403 || (errorCode !== undefined && Math.floor(errorCode) === 403)) {
            throw new ApplianceError(
                "refused",
                `${command}: refused by the Appliance (${errorCode ?? 403})`,
                errorCode ?? 403,
            );
        }
        if (response.status === 503 || (errorCode !== undefined && Math.floor(errorCode) === 503)) {
            throw new ApplianceError(
                "busy",
                `${command}: the Appliance is temporarily unavailable (${errorCode ?? 503}), e.g. while it installs a firmware update`,
                errorCode,
            );
        }
        if (errorCode !== undefined) {
            throw new ApplianceError("invalidAnswer", `${command}: error ${errorCode}`, errorCode);
        }
        if (!response.ok) {
            throw new ApplianceError("invalidAnswer", `${command}: HTTP ${response.status}`);
        }
        if (json && body.trim() !== "") {
            try {
                JSON.parse(body);
            } catch {
                throw new ApplianceError("invalidAnswer", `${command}: the answer is not valid JSON`);
            }
        }
        return body.trim() === "" ? "" : body;
    }

    private async fetchOnce(url: string, command: string): Promise<{ response: Response; body: string }> {
        const headers: Record<string, string> = {};
        if (this.login && this.challenge) {
            const { pathname, search } = new URL(url);
            this.nonceCount++;
            headers.Authorization = digestAuthorization({
                challenge: this.challenge,
                username: this.login.username,
                password: this.login.password,
                method: "GET",
                uri: `${pathname}${search}`,
                nc: this.nonceCount,
                cnonce: randomBytes(8).toString("hex"),
            });
        }
        let response: Response;
        try {
            response = await fetch(url, {
                headers,
                signal: AbortSignal.any([this.closing.signal, AbortSignal.timeout(this.timeoutMs)]),
            });
        } catch (e) {
            throw new ApplianceError("unreachable", `${command}: ${errorText(e)}`);
        }
        const body = await response.text().catch((e: unknown) => {
            throw new ApplianceError("unreachable", `${command}: ${errorText(e)}`);
        });
        return { response, body };
    }

    private wait(ms: number): Promise<void> {
        return new Promise(resolve => {
            const signal = this.closing.signal;
            const timer = this.setTimer(done, ms);
            function done(): void {
                timer.cancel();
                signal.removeEventListener("abort", done);
                resolve();
            }
            signal.addEventListener("abort", done);
        });
    }
}

function parseErrorCode(body: string): number | undefined {
    if (!body.trimStart().startsWith("{")) {
        return undefined;
    }
    try {
        const parsed: unknown = JSON.parse(body);
        if (isRecord(parsed) && isRecord(parsed.error)) {
            const code = Number(parsed.error.code);
            return Number.isNaN(code) ? 0 : code;
        }
    } catch {
        // not JSON: handled by the caller
    }
    return undefined;
}

/**
 * Whether a command changes something on the Appliance: `set*` (User settings, `setProgram`, `setcmd*`), `do*`
 * (actions, `doAIUpdate`, `doHHGUpdate`) and `checkUpdate`.
 *
 * @param command - The command name
 */
export function isWriteCommand(command: string): boolean {
    return /^(set|do)./.test(command) || command === "checkUpdate";
}

function toApplianceError(e: unknown, command: string): ApplianceError {
    return e instanceof ApplianceError ? e : new ApplianceError("unreachable", `${command}: ${errorText(e)}`);
}

function errorText(e: unknown): string {
    if (e instanceof Error) {
        const cause = e.cause instanceof Error ? `: ${e.cause.message}` : "";
        return `${e.message}${cause}`;
    }
    return String(e);
}

/**
 * Checks that a value is a plain object.
 *
 * @param value - Any value
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
    return typeof value === "string" ? value : "";
}
