/**
 * Runs one Appliance sync per configured Appliance and keeps `info.connection` true only while every
 * Appliance is reachable. `main.ts` is a thin shell around it.
 */
import type { AdapterPort } from "./adapter-port.ts";
import { ApplianceClient } from "./appliance-client.ts";
import { ApplianceSync, type PollIntervals } from "./appliance-sync.ts";
import { deleteRemovedDevices, knownDeviceIds } from "./device-cleanup.ts";
import { collectDiagnostics } from "./diagnostics.ts";
import { healthFindings, readApplianceHealth } from "./health.ts";

/** One row of the Appliance table. */
export interface ApplianceOptions {
    /** IP address or host name, optionally with `:port`. */
    host: string;
    /** Username for the login; no login when empty. */
    username?: string;
    /** Password for the login (already decrypted). */
    password?: string;
    /** Whether Programs may be started from ioBroker (Remote start); default not. */
    remoteStart?: boolean;
}

export interface ManagerOptions {
    appliances: ApplianceOptions[];
    intervals: PollIntervals;
    /** Time between two reads of the User settings (default 1 h). */
    settingsMs?: number;
    /** Wait before the retry of a failed request (default 1 s). */
    retryDelayMs?: number;
    /** Timeout of one request (default 10 s). */
    timeoutMs?: number;
}

/** Runs the Appliance syncs of the adapter instance. */
export class ApplianceManager {
    private readonly port: AdapterPort;
    private readonly options: ManagerOptions;
    private readonly syncs: ApplianceSync[] = [];
    private readonly diagnosticsClients = new Set<ApplianceClient>();
    private connected: boolean | undefined;

    public constructor(port: AdapterPort, options: ManagerOptions) {
        this.port = port;
        this.options = options;
    }

    /**
     * Starts all Appliance syncs; resolves when each one finished its first poll. Then deletes the devices
     * of Appliances that were removed from the table.
     */
    public async start(): Promise<void> {
        await this.setConnection(false);
        // One sync per host: the first row of a host wins
        const appliances = new Map<string, ApplianceOptions>();
        for (const a of this.options.appliances) {
            const host = a.host.trim();
            if (host !== "" && !appliances.has(host)) {
                appliances.set(host, { ...a, host });
            }
        }
        const hosts = [...appliances.keys()];
        if (hosts.length === 0) {
            this.port.log.warn("No Appliance is configured: add one in the adapter settings");
        }
        const known = await knownDeviceIds(this.port, hosts);
        for (const { host, username, password, remoteStart } of appliances.values()) {
            this.syncs.push(
                new ApplianceSync(this.port, {
                    host,
                    username,
                    password,
                    remoteStart,
                    intervals: this.options.intervals,
                    settingsMs: this.options.settingsMs,
                    retryDelayMs: this.options.retryDelayMs,
                    timeoutMs: this.options.timeoutMs,
                    knownDeviceId: known.get(host),
                    onReachableChange: () => this.updateConnection(),
                }),
            );
        }
        await Promise.all(this.syncs.map(sync => sync.start()));
        await deleteRemovedDevices(
            this.port,
            this.syncs.map(sync => ({ host: sync.host, deviceId: sync.deviceId })),
        );
    }

    /** Hosts of the Appliances that rejected the login (or require one) at their last poll. */
    public loginRejectedHosts(): string[] {
        return this.syncs.filter(sync => sync.loginRejected).map(sync => sync.host);
    }

    /**
     * The findings of the system health (message `getHealth`), from what the syncs already know: no request
     * goes to an Appliance.
     */
    public async getHealth(): Promise<ioBroker.HealthFinding[]> {
        const appliances = await Promise.all(this.syncs.map(sync => readApplianceHealth(this.port, sync)));
        return healthFindings(this.port.namespace, appliances);
    }

    /** Stops all timers and requests. */
    public stop(): void {
        for (const sync of this.syncs) {
            sync.stop();
        }
        for (const client of this.diagnosticsClients) {
            client.close();
        }
    }

    /**
     * Collects the anonymized answers of all read commands of an Appliance (see `diagnostics.ts`), with the
     * login of the configured row of this host, if there is one. The result never contains the host or the
     * credentials.
     *
     * @param host - IP address or host name as in the Appliance table
     */
    public async diagnostics(host: string): Promise<string> {
        const trimmed = host.trim();
        const row = this.options.appliances.find(a => a.host.trim() === trimmed);
        const client = new ApplianceClient({
            host: trimmed,
            username: row?.username,
            password: row?.password,
            retryDelayMs: this.options.retryDelayMs,
            timeoutMs: this.options.timeoutMs,
        });
        this.diagnosticsClients.add(client);
        try {
            const secrets = [trimmed, row?.username ?? "", row?.password ?? ""].filter(s => s !== "");
            return await collectDiagnostics(client, secrets);
        } finally {
            this.diagnosticsClients.delete(client);
            client.close();
        }
    }

    /**
     * Passes a state change to the Appliance it belongs to.
     *
     * @param id - Full state ID
     * @param state - The new state
     */
    public async handleStateChange(id: string, state: ioBroker.State | null | undefined): Promise<void> {
        for (const sync of this.syncs) {
            if (await sync.handleStateChange(id, state)) {
                return;
            }
        }
    }

    private updateConnection(): void {
        const connected = this.syncs.length > 0 && this.syncs.every(sync => sync.reachable);
        this.setConnection(connected).catch((e: unknown) =>
            this.port.log.error(`Cannot write info.connection: ${String(e)}`),
        );
    }

    private async setConnection(connected: boolean): Promise<void> {
        if (this.connected === connected) {
            return;
        }
        this.connected = connected;
        await this.port.setStateAsync("info.connection", { val: connected, ack: true });
    }
}
