/**
 * The search button of the settings page: finds Appliances on the network, reads model and serial number from
 * each and merges them into the Appliance table. The answer is in the form the jsonConfig `sendTo` button
 * understands with `useNative` (`native` is written into the form) and a `result` key from its `result` texts.
 */

import type { SetTimer } from "./adapter-port.ts";
import { ApplianceClient, isRecord } from "./appliance-client.ts";
import { discoverHosts } from "./discovery.ts";

/** Answer of the `searchAppliances` message. */
export interface SearchAnswer {
    /** The merged table; missing when nothing was found, so the form stays as it is. */
    native?: { appliances: ioBroker.ApplianceConfig[] };
    /**
     * `searchFound` (args: found, new), `searchFoundConfigured` (args: found, new, the hosts of the found Appliances
     * that were already in the table) or `searchNothingFound`.
     */
    result: "searchFound" | "searchFoundConfigured" | "searchNothingFound";
    /** Values for the `%s` of the result text. */
    args?: string[];
}

/** How to search. */
export interface SearchOptions {
    /** The adapter's timers (time limits of the search and of reading each Appliance). */
    setTimer: SetTimer;
    /** Finds the addresses of Appliances (default: the UDP network search). */
    discover?: () => Promise<string[]>;
    /** Time limit to read model and serial number of one Appliance, in milliseconds (default 5 s). */
    identifyTimeoutMs?: number;
}

/**
 * Searches the network and merges the found Appliances into the table: a found Appliance that is already in the
 * table gets its model and serial number in `name`, a new one is added at the end. Never rejects.
 *
 * @param rows - The Appliance table as it is in the settings form
 * @param options - How to search (for tests)
 */
export async function searchAppliances(
    rows: ioBroker.ApplianceConfig[],
    options: SearchOptions,
): Promise<SearchAnswer> {
    const discover = options.discover ?? (() => discoverHosts({ setTimer: options.setTimer }));
    const hosts = await discover();
    if (hosts.length === 0) {
        return { result: "searchNothingFound" };
    }
    const names = await Promise.all(
        hosts.map(host => identify(host, options.identifyTimeoutMs ?? 5_000, options.setTimer)),
    );
    const appliances = rows.map(row => ({ ...row }));
    let added = 0;
    const configured: string[] = [];
    hosts.forEach((host, i) => {
        const row = appliances.find(r => sameHost(r.host, host));
        if (row) {
            row.name = names[i] || row.name || "";
            configured.push(row.host);
        } else {
            appliances.push({ host, username: "", password: "", name: names[i] });
            added++;
        }
    });
    const args = [String(hosts.length), String(added)];
    if (configured.length > 0) {
        return { native: { appliances }, result: "searchFoundConfigured", args: [...args, configured.join(", ")] };
    }
    return { native: { appliances }, result: "searchFound", args };
}

/**
 * The Appliance table from the message of the settings page (`{ appliances: [...] }`); broken rows are skipped.
 *
 * @param message - The message as it arrived
 */
export function tableOf(message: unknown): ioBroker.ApplianceConfig[] {
    const rows = isRecord(message) && Array.isArray(message.appliances) ? (message.appliances as unknown[]) : [];
    return rows.filter((row): row is ioBroker.ApplianceConfig => isRecord(row) && typeof row.host === "string");
}

/**
 * Model and serial number, e.g. `AdoraWash V4000 (12345 678901)`; empty if the Appliance doesn't tell them.
 *
 * @param host - Address of the found Appliance
 * @param timeoutMs - Time limit for reading it
 * @param setTimer - The adapter's timers
 */
async function identify(host: string, timeoutMs: number, setTimer: SetTimer): Promise<string> {
    const client = new ApplianceClient({ host, timeoutMs, retryDelayMs: 0, setTimer });
    const timer = setTimer(() => client.close(), timeoutMs);
    try {
        const meta = await client.readMeta();
        return meta.description ? `${meta.description} (${meta.serial})` : meta.serial;
    } catch {
        // e.g. it requires a login: the user enters it in the table
        return "";
    } finally {
        timer.cancel();
        client.close();
    }
}

/**
 * Compares a configured host (maybe with `http://` or a port) with a found address.
 *
 * @param configured - Host as in the table
 * @param found - Address that answered the search
 */
function sameHost(configured: string, found: string): boolean {
    const normalize = (host: string): string =>
        host
            .trim()
            .replace(/^https?:\/\//i, "")
            .replace(/\/+$/, "")
            .replace(/:80$/, "")
            .toLowerCase();
    return normalize(configured) === normalize(found);
}
