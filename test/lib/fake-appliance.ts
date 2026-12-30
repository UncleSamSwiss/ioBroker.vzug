/**
 * A fake V-ZUG Appliance for tests: a `node:http` server that answers `/ai` and `/hh` requests
 * from a fixture folder. See DEVELOPMENT.md for the fixture layout.
 *
 * This file must only import Node.js built-ins: the integration test loads it with plain Node.js.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

/** One request the fake received. */
export interface FakeRequest {
    component: string;
    command: string;
    value: string | undefined;
}

/** How the fake answers write commands (`set*`, `do*`, `checkUpdate`) without their own fixture file. */
export type WritePolicy = "accept" | "refuse" | "ignore";

/** Contents of an optional `scenario.json` in a scenario folder. */
interface ScenarioConfig {
    /** Scenario folder to take every answer from that this folder doesn't have. */
    extends?: string;
    /**
     * `accept` (default): HTTP 200 with an empty body, and `getCommand` reports the value of an accepted
     * `set<command>` from then on. `refuse`: HTTP 404 `{"error":{"code":404}}` (Standby). `ignore`: HTTP 200 with
     * an empty body, but the value doesn't change.
     */
    writes?: WritePolicy;
    /** Every read fails once with `{"error":{"code":400.03}}` before it succeeds, alternating. */
    flaky?: boolean;
    /**
     * Components that answer every request with HTTP 503 `{"error":{"code":503.01,…}}`, like `hh` while the
     * Appliance installs a firmware update.
     */
    unavailable?: string[];
}

interface ResolvedScenario {
    folders: string[];
    writes: WritePolicy;
    flaky: boolean;
    unavailable: string[];
}

interface Failure {
    component: string;
    command: string;
    status: number;
    body: string;
    times: number;
}

const ERROR_404 = '{"error":{"code":404}}';
/** Realm and nonce of the digest challenge (like the fake Appliance of the Home Assistant integration). */
const REALM = "vzug-test";
const NONCE = "fake-nonce-0001";
const ERROR_400_03 = '{"error":{"code":400.03}}';
const ERROR_503_01 = '{"error":{"code":503.01,"message":"HHG temporarily unavailable."}}';

/**
 * Returns the fixture file name of a request: `<component>_<command>[_<value with every
 * character except A-Z, a-z, 0-9 replaced by _>_].json`.
 *
 * @param component - `ai` or `hh`
 * @param command - The command, e.g. `getDeviceStatus`
 * @param value - The value parameter, if any
 */
export function fixtureFileName(component: string, command: string, value?: string): string {
    const suffix = value === undefined ? "" : `_${value.replace(/[^A-Za-z0-9]/g, "_")}_`;
    return `${component}_${command}${suffix}.json`;
}

function isWriteCommand(command: string): boolean {
    // User settings are written as set<command> / do<command> with the raw key, e.g. setspinningXat;
    // this also covers setProgram and setcmd<command> of the Zones
    return /^(set|do)./.test(command) || command === "checkUpdate";
}

/** Fake V-ZUG Appliance. */
export class FakeAppliance {
    /** All requests, in the order they arrived. */
    public readonly requests: FakeRequest[] = [];
    /** All write requests, in the order they arrived. */
    public readonly writes: FakeRequest[] = [];
    /** The highest number of requests that were handled at the same time. */
    public maxConcurrentRequests = 0;
    /** Delay before every answer, in milliseconds. */
    public delayMs = 0;
    /** Number of requests answered with HTTP 401 because they had no or a wrong login. */
    public rejectedLogins = 0;

    private readonly fixtureDir: string;
    private scenario: string;
    private server: Server | undefined;
    private portNumber = 0;
    private concurrent = 0;
    private failures: Failure[] = [];
    private readonly flakyFailed = new Set<string>();
    /** Values of accepted `set<command>` writes by command, reported by `getCommand` from then on. */
    private readonly settingValues = new Map<string, string>();
    /** Answers changed by accepted writes, by fixture file name; cleared when the scenario changes. */
    private readonly remembered = new Map<string, string>();
    private login: { username: string; password: string } | undefined;

    /**
     * @param fixtureDir - Absolute path of the Appliance's fixture folder (holds one folder per scenario)
     * @param scenario - Name of the scenario folder to start with
     */
    public constructor(fixtureDir: string, scenario: string) {
        this.fixtureDir = fixtureDir;
        this.scenario = scenario;
    }

    /** `host:port` to put into the adapter config. */
    public get host(): string {
        return `127.0.0.1:${this.portNumber}`;
    }

    /** Starts listening on a random port of 127.0.0.1 (or the port of an earlier start). */
    public async start(): Promise<void> {
        if (this.server) {
            return;
        }
        const server = createServer((req, res) => void this.handle(req, res));
        await new Promise<void>((resolve, reject) => {
            server.once("error", reject);
            server.listen(this.portNumber, "127.0.0.1", () => resolve());
        });
        this.portNumber = (server.address() as AddressInfo).port;
        this.server = server;
    }

    /** Stops the server: the Appliance becomes unreachable. Call `start()` to bring it back on the same port. */
    public async stop(): Promise<void> {
        const server = this.server;
        if (!server) {
            return;
        }
        this.server = undefined;
        server.closeAllConnections();
        await new Promise<void>(resolve => server.close(() => resolve()));
    }

    /**
     * Switches to another scenario folder.
     *
     * @param scenario - Name of the scenario folder
     */
    public setScenario(scenario: string): void {
        this.scenario = scenario;
        this.flakyFailed.clear();
        this.remembered.clear();
    }

    /**
     * Lets the next request(s) of a command fail.
     *
     * @param component - `ai` or `hh`
     * @param command - The command
     * @param options - Answer and how often (default: HTTP 400 `{"error":{"code":400.03}}`, once)
     * @param options.status - HTTP status of the failing answer
     * @param options.body - Body of the failing answer
     * @param options.times - Number of requests that fail
     */
    public failNext(
        component: string,
        command: string,
        options: { status?: number; body?: string; times?: number } = {},
    ): void {
        this.failures.push({
            component,
            command,
            status: options.status ?? 400,
            body: options.body ?? ERROR_400_03,
            times: options.times ?? 1,
        });
    }

    /**
     * Requires HTTP digest authentication (MD5, `qop=auth`) for every request from now on.
     *
     * @param username - The username the Appliance accepts
     * @param password - The password the Appliance accepts
     */
    public requireLogin(username: string, password: string): void {
        this.login = { username, password };
    }

    /** Forgets all recorded requests and writes. */
    public clearRequests(): void {
        this.requests.length = 0;
        this.writes.length = 0;
        this.maxConcurrentRequests = 0;
    }

    private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
        this.concurrent++;
        this.maxConcurrentRequests = Math.max(this.maxConcurrentRequests, this.concurrent);
        try {
            if (this.login && !isAuthorized(req, this.login)) {
                this.rejectedLogins++;
                res.writeHead(401, {
                    "WWW-Authenticate": `Digest realm="${REALM}", qop="auth", nonce="${NONCE}", algorithm=MD5`,
                });
                res.end();
                return;
            }
            const answer = await this.answer(req);
            if (this.delayMs > 0) {
                await new Promise(resolve => setTimeout(resolve, this.delayMs));
            }
            res.writeHead(answer.status, { "Content-Type": "application/json; charset=utf-8" });
            res.end(answer.body);
        } catch (e) {
            res.writeHead(500);
            res.end(String(e));
        } finally {
            this.concurrent--;
        }
    }

    private async answer(req: IncomingMessage): Promise<{ status: number; body: string }> {
        const url = new URL(req.url ?? "/", "http://fake");
        const component = url.pathname.replace(/^\/+/, "");
        const command = url.searchParams.get("command") ?? "";
        const value = url.searchParams.get("value") ?? undefined;
        const request: FakeRequest = { component, command, value };
        this.requests.push(request);
        if ((component !== "ai" && component !== "hh") || !command) {
            return { status: 400, body: '{"error":{"code":400.07,"message":"Parameter command missing."}}' };
        }

        const failure = this.failures.find(f => f.component === component && f.command === command);
        if (failure) {
            failure.times--;
            if (failure.times <= 0) {
                this.failures = this.failures.filter(f => f !== failure);
            }
            return { status: failure.status, body: failure.body };
        }

        const scenario = await this.resolveScenario(this.scenario);
        const fileName = fixtureFileName(component, command, value);
        const write = isWriteCommand(command);
        if (write) {
            this.writes.push(request);
        }
        if (scenario.unavailable.includes(component)) {
            return { status: 503, body: ERROR_503_01 };
        }
        if (!write && scenario.flaky) {
            if (!this.flakyFailed.delete(fileName)) {
                this.flakyFailed.add(fileName);
                return { status: 400, body: ERROR_400_03 };
            }
        }

        const body = this.remembered.get(fileName) ?? (await this.readFixture(scenario.folders, fileName));
        if (body !== undefined) {
            return { status: statusOf(body), body: this.withSettingValue(command, value, body) };
        }
        if (write) {
            if (scenario.writes === "refuse") {
                return { status: 404, body: ERROR_404 };
            }
            if (scenario.writes === "accept") {
                const setting = /^set(.+)$/.exec(command);
                if (setting && value !== undefined) {
                    this.settingValues.set(setting[1], value);
                }
                await this.remember(scenario.folders, component, command, value);
            }
            return { status: 200, body: "" };
        }
        return { status: 404, body: ERROR_404 };
    }

    /**
     * Changes the answers of later reads like the Appliance does after an accepted write:
     * - `setcmd<Name>` with a value: `getcmd<Name>` answers that value.
     * - `setProgram` with `{"zone":…, <key>: "<number>"}`: `set` of that key of the Zone in `getProgram` becomes
     *   the number (or the boolean, e.g. `light`); for every key except `temp` (whose `act` is measured) `act`
     *   too. `status` and `id` replace the Zone's own `status` and `id`.
     *
     * @param folders - Scenario folders
     * @param component - `ai` or `hh`
     * @param command - The write command
     * @param value - Its value
     */
    private async remember(folders: string[], component: string, command: string, value?: string): Promise<void> {
        if (value === undefined) {
            return;
        }
        if (command.startsWith("setcmd")) {
            this.remembered.set(fixtureFileName(component, `getcmd${command.slice(6)}`), value);
            return;
        }
        if (command !== "setProgram") {
            return;
        }
        const change = JSON.parse(value) as Record<string, unknown>;
        if (typeof change.zone !== "string") {
            return;
        }
        const fileName = fixtureFileName(component, "getProgram");
        const body = this.remembered.get(fileName) ?? (await this.readFixture(folders, fileName));
        if (body === undefined) {
            return;
        }
        const entries = JSON.parse(body) as Record<string, unknown>[];
        const entry = entries.find(e => e.zone === change.zone);
        if (!entry) {
            return;
        }
        for (const [key, raw] of Object.entries(change)) {
            const current = entry[key];
            if (key === "zone") {
                continue;
            }
            if (key === "status" || key === "id") {
                entry[key] = raw;
                continue;
            }
            if (typeof current !== "object" || current === null) {
                continue;
            }
            const parameter = current as Record<string, unknown>;
            const next = typeof raw === "boolean" ? raw : Number(raw);
            parameter.set = next;
            if (key !== "temp") {
                parameter.act = next;
            }
        }
        this.remembered.set(fileName, JSON.stringify(entries));
    }

    private async resolveScenario(name: string): Promise<ResolvedScenario> {
        const folders: string[] = [];
        let writes: WritePolicy | undefined;
        let flaky: boolean | undefined;
        let unavailable: string[] | undefined;
        let current: string | undefined = name;
        while (current !== undefined) {
            if (folders.includes(current)) {
                throw new Error(`Scenario ${name} extends itself`);
            }
            folders.push(current);
            const config = await this.readScenarioConfig(current);
            writes ??= config.writes;
            flaky ??= config.flaky;
            unavailable ??= config.unavailable;
            current = config.extends;
        }
        return { folders, writes: writes ?? "accept", flaky: flaky ?? false, unavailable: unavailable ?? [] };
    }

    private async readScenarioConfig(scenario: string): Promise<ScenarioConfig> {
        try {
            return JSON.parse(
                await readFile(join(this.fixtureDir, scenario, "scenario.json"), "utf8"),
            ) as ScenarioConfig;
        } catch (e) {
            if ((e as NodeJS.ErrnoException).code === "ENOENT") {
                return {};
            }
            throw e;
        }
    }

    /**
     * Puts the value of an accepted `set<command>` into the answer of `getCommand <command>`, like the
     * Appliance reports a changed User setting.
     *
     * @param command - The command of the request
     * @param value - Its value parameter
     * @param body - The fixture answer
     */
    private withSettingValue(command: string, value: string | undefined, body: string): string {
        const changed = value === undefined ? undefined : this.settingValues.get(value);
        if (command !== "getCommand" || changed === undefined) {
            return body;
        }
        const parsed = JSON.parse(body) as Record<string, unknown>;
        return JSON.stringify({ ...parsed, value: changed });
    }

    private async readFixture(folders: string[], fileName: string): Promise<string | undefined> {
        for (const folder of folders) {
            try {
                return await readFile(join(this.fixtureDir, folder, fileName), "utf8");
            } catch (e) {
                if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
                    throw e;
                }
            }
        }
        return undefined;
    }
}

/**
 * HTTP status the real Appliances send with a body: 404 for `{"error":{"code":404}}`, 503 for
 * `{"error":{"code":503.01}}` (temporarily unavailable), 400 for other errors.
 *
 * @param body - Answer body
 */
function statusOf(body: string): number {
    const match = /^\s*\{\s*"error"\s*:\s*\{\s*"code"\s*:\s*([0-9.]+)/.exec(body);
    if (!match) {
        return 200;
    }
    const status = Math.floor(Number(match[1]));
    return status === 404 || status === 503 ? status : 400;
}

/**
 * Checks the digest `Authorization` header of a request (RFC 7616, MD5, `qop=auth`).
 *
 * @param req - The request
 * @param login - The accepted username and password
 * @param login.username - Accepted username
 * @param login.password - Accepted password
 */
function isAuthorized(req: IncomingMessage, login: { username: string; password: string }): boolean {
    const header = req.headers.authorization ?? "";
    if (!header.startsWith("Digest ")) {
        return false;
    }
    const parts: Record<string, string> = {};
    for (const match of header.slice(7).matchAll(/(\w+)=(?:"([^"]*)"|([^\s,]+))/g)) {
        parts[match[1]] = match[2] ?? match[3];
    }
    if (parts.username !== login.username || parts.realm !== REALM || parts.nonce !== NONCE) {
        return false;
    }
    if (parts.uri !== req.url || parts.qop !== "auth") {
        return false;
    }
    const md5 = (text: string): string => createHash("md5").update(text).digest("hex");
    const ha1 = md5(`${login.username}:${REALM}:${login.password}`);
    const ha2 = md5(`${req.method ?? "GET"}:${parts.uri}`);
    return parts.response === md5(`${ha1}:${NONCE}:${parts.nc}:${parts.cnonce}:auth:${ha2}`);
}
