/**
 * Program control of one Appliance (ADR 0001): a `program.<programId>` folder per Program with its Program
 * draft, `send` and `reset` buttons (and `start` when Remote start is allowed), plus `program.stop`,
 * `program.command` and `status.selectedProgram`. Only for Appliance types that accept programs over the network.
 */
import type { AdapterPort } from "./adapter-port.ts";
import { versionAtLeast } from "./api-version.ts";
import { ApplianceError, isRecord, type ApplianceClient, type ProgramEntry } from "./appliance-client.ts";
import { programControlAllowed } from "./hob.ts";
import { updateStateCommon } from "./user-settings.ts";
import {
    draftParameters,
    programCommand,
    setProgramRequests,
    validDraftValue,
    type DraftParameter,
    type DraftValue,
} from "./program-drafts.ts";
import { programName } from "./program-names.ts";
import { PROGRAM_TEXTS } from "./program-texts.ts";

/**
 * Appliance types that accept programs over the network. Washers and dryers refuse `setProgram`, hobs are only
 * operated at the hob.
 */
export const PROGRAM_APPLIANCE_TYPES = ["GS", "BO", "ST", "MW", "KS"];

export interface ProgramControlOptions {
    /** Device ID of the Appliance. */
    deviceId: string;
    /** Version of the `hh` API, decides how `setProgram` is sent. */
    hhApiVersion: string | undefined;
    /** Whether the user allowed Remote start: each Program folder gets a `start` button. */
    remoteStart: boolean;
    /** Whether a program is running now (sending is refused then). */
    isRunning: () => boolean;
    /** Reads the Appliance's status now, e.g. after a command. */
    refresh: () => Promise<void>;
    /** The Zone that runs the Programs (the first oven Zone); undefined: no Zone. */
    programZone?: () => string | undefined;
}

/** One Program as it is in the object tree. */
interface ProgramInfo {
    id: number;
    /** The name the Appliance reports, if any. */
    reportedName: string;
    parameters: DraftParameter[];
}

/** Program folders, drafts and program commands of one Appliance. */
export class ProgramControl {
    private readonly port: AdapterPort;
    private readonly client: ApplianceClient;
    private readonly options: ProgramControlOptions;
    private programs = new Map<number, ProgramInfo>();

    public constructor(port: AdapterPort, client: ApplianceClient, options: ProgramControlOptions) {
        this.port = port;
        this.client = client;
        this.options = options;
    }

    /**
     * Whether an Appliance type gets program control (program channel, send, stop, JSON command): only the
     * types that accept programs, never washers, dryers or hobs. The one place that decides it.
     *
     * @param type - Appliance type code, e.g. `GS`
     */
    public static accepts(type: string): boolean {
        return programControlAllowed(type) && PROGRAM_APPLIANCE_TYPES.includes(type);
    }

    private get channelId(): string {
        return `${this.options.deviceId}.program`;
    }

    /**
     * Reads the Programs and their parameters from the Appliance and updates the folders: new Programs are
     * added, Programs the Appliance no longer has are deleted, the users' draft values are kept and made valid.
     */
    public async sync(): Promise<void> {
        const ids = await this.readProgramIds();
        if (ids.length === 0) {
            this.programs = new Map();
            await this.port.delObjectAsync(this.channelId, { recursive: true });
            await this.port.delObjectAsync(`${this.options.deviceId}.status.selectedProgram`, { recursive: false });
            return;
        }
        await this.createChannel();
        const programs = new Map<number, ProgramInfo>();
        for (const id of ids) {
            const details = await this.readDetails(id);
            const info: ProgramInfo = {
                id,
                reportedName: typeof details.name === "string" ? details.name : "",
                parameters: draftParameters(details),
            };
            await this.syncFolder(info);
            programs.set(id, info);
        }
        const channel = await this.port.getObjectAsync(this.channelId);
        const known = String(channel?.native?.programs ?? "")
            .split(",")
            .filter(id => id !== "");
        for (const id of known) {
            if (!programs.has(Number(id))) {
                await this.port.delObjectAsync(`${this.channelId}.${id}`, { recursive: true });
            }
        }
        await this.port.extendObjectAsync(this.channelId, { native: { programs: ids.join(",") } });
        this.programs = programs;
        await this.writeSelectedStates();
    }

    /**
     * Writes `status.selectedProgram` from the answer of `getProgram`.
     *
     * @param entries - Answer of `hh getProgram`
     */
    public async writeStatus(entries: ProgramEntry[]): Promise<void> {
        if (this.programs.size === 0) {
            return;
        }
        const zone = this.options.programZone?.();
        const selected = entries.find(e => e.zone === zone && typeof e.id === "number" && e.status === "selected");
        await this.port.setStateChangedAsync(`${this.options.deviceId}.status.selectedProgram`, {
            val: selected?.id ?? null,
            ack: true,
        });
    }

    /**
     * Handles a command for a program state.
     *
     * @param relative - State ID relative to the namespace
     * @param state - The new state (`ack: false`)
     * @returns whether the state belongs to the program control
     */
    public async handleStateChange(relative: string, state: ioBroker.State): Promise<boolean> {
        const prefix = `${this.channelId}.`;
        if (!relative.startsWith(prefix)) {
            return false;
        }
        const rest = relative.slice(prefix.length);
        if (rest === "stop") {
            await this.stop(relative, state);
            return true;
        }
        if (rest === "command") {
            await this.sendCommand(relative, state);
            return true;
        }
        const [programId, key, ...more] = rest.split(".");
        const program = this.programs.get(Number(programId));
        if (!program || key === undefined || more.length > 0) {
            return false;
        }
        if (key === "send") {
            await this.send(program, relative, state);
        } else if (key === "start" && this.options.remoteStart) {
            await this.start(program, relative, state);
        } else if (key === "reset") {
            await this.reset(program);
            await this.port.setStateAsync(relative, { val: state.val, ack: true });
        } else {
            const parameter = program.parameters.find(p => p.key === key);
            if (!parameter) {
                return false;
            }
            const value = validDraftValue(parameter, state.val);
            await this.port.setStateAsync(relative, { val: value, ack: true });
        }
        return true;
    }

    private async readProgramIds(): Promise<number[]> {
        try {
            const answer = await this.client.commandJson("hh", "getAllProgramIds");
            if (!Array.isArray(answer)) {
                return [];
            }
            return answer.filter((id): id is number => typeof id === "number" && Number.isInteger(id) && id >= 0);
        } catch (e) {
            if (e instanceof ApplianceError && (e.kind === "refused" || e.kind === "invalidAnswer")) {
                return [];
            }
            throw e;
        }
    }

    private async readDetails(id: number): Promise<ProgramEntry> {
        try {
            const answer = await this.client.commandJson("hh", "getProgram", { value: { id } });
            const entries: unknown[] = Array.isArray(answer) ? answer : [answer];
            // some Appliances with Zones answer with all their Zones instead of the Program
            const entry = entries.find(e => isRecord(e) && e.id === id) ?? entries[0];
            return isRecord(entry) && (entry.id === id || entry.zone === undefined) ? (entry as ProgramEntry) : {};
        } catch (e) {
            if (e instanceof ApplianceError && (e.kind === "refused" || e.kind === "invalidAnswer")) {
                this.port.log.debug(`The Appliance reports no details of program ${id}: ${e.message}`);
                return {};
            }
            throw e;
        }
    }

    private async createChannel(): Promise<void> {
        const channel = this.channelId;
        await this.port.setObjectNotExistsAsync(channel, {
            type: "channel",
            common: { name: PROGRAM_TEXTS.programs },
            native: {},
        });
        await this.port.setObjectNotExistsAsync(`${channel}.stop`, {
            type: "state",
            common: { name: PROGRAM_TEXTS.stop, type: "boolean", role: "button.stop", read: false, write: true },
            native: {},
        });
        await this.port.setObjectNotExistsAsync(`${channel}.command`, {
            type: "state",
            common: { name: PROGRAM_TEXTS.command, type: "string", role: "json", read: true, write: true },
            native: {},
        });
        await this.port.setObjectNotExistsAsync(`${this.options.deviceId}.status.selectedProgram`, {
            type: "state",
            common: {
                name: PROGRAM_TEXTS.selectedProgram,
                type: "number",
                role: "value",
                read: true,
                write: false,
            },
            native: {},
        });
    }

    private async syncFolder(program: ProgramInfo): Promise<void> {
        const folder = `${this.channelId}.${program.id}`;
        const name = programName(program.id, program.reportedName);
        await this.port.setObjectNotExistsAsync(folder, { type: "folder", common: { name }, native: {} });
        await this.port.extendObjectAsync(folder, { common: { name } });
        await this.port.setObjectNotExistsAsync(`${folder}.send`, {
            type: "state",
            common: { name: PROGRAM_TEXTS.send, type: "boolean", role: "button", read: false, write: true },
            native: {},
        });
        await this.port.setObjectNotExistsAsync(`${folder}.reset`, {
            type: "state",
            common: { name: PROGRAM_TEXTS.reset, type: "boolean", role: "button", read: false, write: true },
            native: {},
        });
        if (this.options.remoteStart) {
            await this.port.setObjectNotExistsAsync(`${folder}.start`, {
                type: "state",
                common: { name: PROGRAM_TEXTS.start, type: "boolean", role: "button.start", read: false, write: true },
                native: {},
            });
        } else {
            await this.port.delObjectAsync(`${folder}.start`, { recursive: false });
        }
        for (const parameter of program.parameters) {
            await this.syncParameter(`${folder}.${parameter.key}`, parameter);
        }
        const existing = await this.port.getObjectAsync(folder);
        const keys = program.parameters.map(p => p.key);
        for (const key of String(existing?.native?.parameters ?? "").split(",")) {
            if (key !== "" && !keys.includes(key)) {
                await this.port.delObjectAsync(`${folder}.${key}`, { recursive: true });
            }
        }
        await this.port.extendObjectAsync(folder, { native: { parameters: keys.join(",") } });
    }

    private async syncParameter(id: string, parameter: DraftParameter): Promise<void> {
        const native = { default: parameter.defaultValue };
        await this.port.setObjectNotExistsAsync(id, { type: "state", common: parameter.common, native });
        const existing = await this.port.getObjectAsync(id);
        // only what changed, and an option list is replaced instead of merged
        await updateStateCommon(
            this.port,
            id,
            (existing?.common ?? {}) as Partial<ioBroker.StateCommon>,
            parameter.common,
        );
        if (JSON.stringify(existing?.native?.default) !== JSON.stringify(native.default)) {
            await this.port.extendObjectAsync(id, { native });
        }
        const current = await this.port.getStateAsync(id);
        const value =
            current?.val === null || current?.val === undefined
                ? parameter.defaultValue
                : validDraftValue(parameter, current.val);
        if (current?.val !== value || !current.ack) {
            await this.port.setStateAsync(id, { val: value, ack: true });
        }
    }

    private async writeSelectedStates(): Promise<void> {
        const states: Record<string, string> = {};
        for (const program of this.programs.values()) {
            const name = programName(program.id, program.reportedName);
            states[String(program.id)] = program.reportedName || (typeof name === "string" ? name : name.en);
        }
        const id = `${this.options.deviceId}.status.selectedProgram`;
        const existing = await this.port.getObjectAsync(id);
        if (existing?.type === "state") {
            await updateStateCommon(this.port, id, existing.common, { ...existing.common, states });
        }
    }

    private async draftValues(program: ProgramInfo): Promise<Record<string, DraftValue>> {
        const values: Record<string, DraftValue> = {};
        for (const parameter of program.parameters) {
            const state = await this.port.getStateAsync(`${this.channelId}.${program.id}.${parameter.key}`);
            values[parameter.key] = validDraftValue(parameter, state?.val);
        }
        return values;
    }

    private async send(program: ProgramInfo, id: string, state: ioBroker.State): Promise<void> {
        try {
            if (this.options.isRunning()) {
                this.port.log.warn(
                    `Program ${program.id} was not sent: a program is running. Stop it first with ${this.channelId}.stop.`,
                );
                return;
            }
            const command = this.inZone(programCommand(program.id, await this.draftValues(program)));
            await this.setProgram(command, `Sending program ${program.id}`);
        } finally {
            await this.port.setStateAsync(id, { val: state.val, ack: true });
        }
        await this.options.refresh();
    }

    /**
     * Remote start: sends the Program with its draft values, then asks the Appliance to start it
     * (`{"status":"active"}`), like the Home Assistant integration's experimental start.
     *
     * @param program - The Program to start
     * @param id - State ID of the start button
     * @param state - The command
     */
    private async start(program: ProgramInfo, id: string, state: ioBroker.State): Promise<void> {
        try {
            if (this.options.isRunning()) {
                this.port.log.warn(
                    `Program ${program.id} was not started: a program is running. Stop it first with ${this.channelId}.stop.`,
                );
                return;
            }
            const command = this.inZone(programCommand(program.id, await this.draftValues(program)));
            if (await this.setProgram(command, `Sending program ${program.id}`)) {
                await this.setProgram(this.inZone({ status: "active" }), `Starting program ${program.id}`);
            }
        } finally {
            await this.port.setStateAsync(id, { val: state.val, ack: true });
        }
        await this.options.refresh();
    }

    /**
     * Adds the Zone that runs the Programs (the first oven Zone) to a `setProgram` command, like the
     * V-ZUG app; commands of Appliances without such a Zone stay as they are.
     *
     * @param command - The `setProgram` object
     */
    private inZone(command: Record<string, unknown>): Record<string, unknown> {
        const zone = this.options.programZone?.();
        return zone === undefined ? command : { ...command, zone };
    }

    private async reset(program: ProgramInfo): Promise<void> {
        for (const parameter of program.parameters) {
            await this.port.setStateAsync(`${this.channelId}.${program.id}.${parameter.key}`, {
                val: parameter.defaultValue,
                ack: true,
            });
        }
    }

    private async stop(id: string, state: ioBroker.State): Promise<void> {
        try {
            if (versionAtLeast(this.options.hhApiVersion, [1, 3, 0], "old")) {
                await this.setProgram({ status: "idle" }, "Stopping the program");
            } else {
                await this.request("Stopping the program", () => this.client.commandText("hh", "doTurnOff"));
            }
        } finally {
            await this.port.setStateAsync(id, { val: state.val, ack: true });
        }
        await this.options.refresh();
    }

    private async sendCommand(id: string, state: ioBroker.State): Promise<void> {
        const text = typeof state.val === "string" ? state.val.trim() : "";
        try {
            JSON.parse(text);
        } catch {
            this.port.log.warn(`${id} needs valid JSON for setProgram, e.g. {"id":50}; it was not sent`);
            await this.port.setStateAsync(id, { val: "", ack: true });
            return;
        }
        let answer: string;
        try {
            answer = await this.client.commandText("hh", "setProgram", { value: text });
        } catch (e) {
            this.port.log.warn(`The Appliance did not accept the program command ${text}: ${errorText(e)}`);
            const code = e instanceof ApplianceError ? (e.code ?? e.kind) : "failed";
            await this.port.setStateAsync(id, { val: JSON.stringify({ error: { code } }), ack: true });
            return;
        }
        await this.port.setStateAsync(id, { val: answer.trim() === "" ? text : answer, ack: true });
        await this.options.refresh();
    }

    /** @returns whether the Appliance accepted every request */
    private async setProgram(command: Record<string, unknown>, action: string): Promise<boolean> {
        for (const value of setProgramRequests(command, this.options.hhApiVersion)) {
            const ok = await this.request(action, () => this.client.commandText("hh", "setProgram", { value }));
            if (!ok) {
                return false;
            }
        }
        return true;
    }

    private async request(action: string, run: () => Promise<unknown>): Promise<boolean> {
        try {
            await run();
            return true;
        } catch (e) {
            const hint =
                e instanceof ApplianceError && e.kind === "refused"
                    ? "the Appliance refused it. Check that V-ZUG-Home mode allows control and the Appliance is switched on (a dishwasher only accepts a program while its display is on, e.g. with the door open)."
                    : errorText(e);
            this.port.log.warn(`${action} failed: ${hint}`);
            return false;
        }
    }
}

function errorText(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}
