/**
 * Network search: finds V-ZUG Appliances in the local IPv4 networks with their UDP broadcast. The request
 * `DISCOVERY_LAN_INTERFACE_REQUEST` goes to port 2047 of each network's broadcast address; every Appliance
 * answers with `DISCOVERY_LAN_INTERFACE_RESPONSE`, and the sender of the answer is its address.
 */

import { createSocket, type Socket } from "node:dgram";
import { networkInterfaces } from "node:os";
import type { SetTimer, Timer } from "./adapter-port.ts";

/** The UDP port Appliances listen on for the search, and answer to. */
export const DISCOVERY_PORT = 2047;
const REQUEST = "DISCOVERY_LAN_INTERFACE_REQUEST";
const RESPONSE = "DISCOVERY_LAN_INTERFACE_RESPONSE";

/** One local IPv4 network to search. */
export interface DiscoveryNetwork {
    /** Own address in the network; the search socket is bound to it. */
    address: string;
    /** Broadcast address of the network. */
    broadcast: string;
}

/** How to search. */
export interface DiscoveryOptions {
    /** The adapter's timers, for the time the answers are collected. */
    setTimer: SetTimer;
    /** Networks to search (default: every external IPv4 network of this host). */
    networks?: DiscoveryNetwork[];
    /** Port the request is sent to (default 2047). */
    port?: number;
    /** Local port of the search socket (default 2047, like the V-ZUG app; another one if it is in use). */
    localPort?: number;
    /** How long to collect answers, in milliseconds (default 3 s). */
    timeoutMs?: number;
}

/**
 * Sends the search request into every network and collects the addresses that answer within the timeout.
 * Never rejects: a network that can't be searched is skipped. All sockets are closed when it resolves.
 *
 * @param options - Timers, networks, ports and timeout
 */
export async function discoverHosts(options: DiscoveryOptions): Promise<string[]> {
    const networks = options.networks ?? localIpv4Networks();
    const found = new Set<string>();
    await Promise.all(
        networks.map(network =>
            searchNetwork(network, options, host => found.add(host)).catch(() => {
                // a network that can't be searched (e.g. the interface went away) has no Appliances to offer
            }),
        ),
    );
    return [...found];
}

async function searchNetwork(
    network: DiscoveryNetwork,
    options: DiscoveryOptions,
    onFound: (host: string) => void,
): Promise<void> {
    const socket = createSocket({ type: "udp4", reuseAddr: true });
    let timer: Timer | undefined;
    try {
        socket.on("error", () => {
            // errors after binding (e.g. ICMP unreachable) don't end the search
        });
        socket.on("message", (message, sender) => {
            if (message.toString("latin1").startsWith(RESPONSE)) {
                onFound(sender.address);
            }
        });
        await bind(socket, network.address, options.localPort ?? DISCOVERY_PORT);
        socket.setBroadcast(true);
        await new Promise<void>((resolve, reject) =>
            socket.send(REQUEST, options.port ?? DISCOVERY_PORT, network.broadcast, error =>
                error ? reject(error) : resolve(),
            ),
        );
        await new Promise<void>(resolve => {
            timer = options.setTimer(resolve, options.timeoutMs ?? 3_000);
        });
    } finally {
        timer?.cancel();
        await closeSocket(socket);
    }
}

/** Binds to the port, or to any free port if that one is in use. */
async function bind(socket: Socket, address: string, port: number): Promise<void> {
    try {
        await bindOnce(socket, address, port);
    } catch (e) {
        if (port === 0 || (e as NodeJS.ErrnoException).code !== "EADDRINUSE") {
            throw e;
        }
        await bindOnce(socket, address, 0);
    }
}

function bindOnce(socket: Socket, address: string, port: number): Promise<void> {
    return new Promise((resolve, reject) => {
        const onError = (error: Error): void => reject(error);
        socket.once("error", onError);
        socket.bind(port, address, () => {
            socket.off("error", onError);
            resolve();
        });
    });
}

function closeSocket(socket: Socket): Promise<void> {
    return new Promise(resolve => {
        try {
            socket.close(() => resolve());
        } catch {
            // never bound or already closed
            resolve();
        }
    });
}

/** The external IPv4 networks of this host. */
export function localIpv4Networks(): DiscoveryNetwork[] {
    return ipv4Networks(networkInterfaces());
}

/**
 * The external IPv4 networks of the given interfaces, with their broadcast addresses.
 *
 * @param interfaces - Interfaces as `os.networkInterfaces()` returns them
 */
export function ipv4Networks(
    interfaces: NodeJS.Dict<{ family: string | number; internal: boolean; address: string; netmask: string }[]>,
): DiscoveryNetwork[] {
    const networks: DiscoveryNetwork[] = [];
    for (const addresses of Object.values(interfaces)) {
        for (const info of addresses ?? []) {
            if ((info.family === "IPv4" || info.family === 4) && !info.internal) {
                networks.push({ address: info.address, broadcast: broadcastAddress(info.address, info.netmask) });
            }
        }
    }
    return networks;
}

function broadcastAddress(address: string, netmask: string): string {
    const ip = address.split(".").map(Number);
    const mask = netmask.split(".").map(Number);
    return ip.map((part, i) => (part | (~mask[i] & 255)) & 255).join(".");
}
