/**
 * Which existing devices belong to the configured Appliances, and which ones are left over from Appliances
 * that were removed from the table. A device stores the host it was reached at in `native.host`.
 */
import type { AdapterPort } from "./adapter-port.ts";

/** What the cleanup needs to know about one configured Appliance after its first poll. */
export interface ConfiguredAppliance {
    /** The host of the table row. */
    host: string;
    /** Device ID (from the serial number), or `undefined` when the Appliance hasn't answered yet. */
    deviceId: string | undefined;
}

/** A device object, reduced to what the cleanup uses. */
interface DeviceRef {
    /** Device ID relative to the namespace. */
    id: string;
    host: string | undefined;
}

async function readDevices(port: AdapterPort): Promise<DeviceRef[]> {
    const prefix = `${port.namespace}.`;
    return (await port.getDeviceObjectsAsync())
        .filter(obj => obj._id.startsWith(prefix) && !obj._id.slice(prefix.length).includes("."))
        .map(obj => ({
            id: obj._id.slice(prefix.length),
            host: typeof obj.native?.host === "string" ? obj.native.host : undefined,
        }));
}

/**
 * Returns, per configured host, the ID of the existing device that was last reached at that host.
 *
 * @param port - The adapter
 * @param hosts - The configured hosts
 */
export async function knownDeviceIds(port: AdapterPort, hosts: string[]): Promise<Map<string, string>> {
    const known = new Map<string, string>();
    for (const device of await readDevices(port)) {
        if (device.host !== undefined && hosts.includes(device.host) && !known.has(device.host)) {
            known.set(device.host, device.id);
        }
    }
    return known;
}

/**
 * Deletes (recursively) every device that belongs to no configured Appliance. A device is kept when an
 * Appliance answered with its serial number, or when it was last reached at a configured host whose
 * Appliance hasn't answered yet (it may only be switched off).
 *
 * @param port - The adapter
 * @param appliances - The configured Appliances after their first poll
 */
export async function deleteRemovedDevices(port: AdapterPort, appliances: ConfiguredAppliance[]): Promise<void> {
    const identified = new Set(appliances.map(a => a.deviceId).filter(id => id !== undefined));
    const waiting = new Set(appliances.filter(a => a.deviceId === undefined).map(a => a.host));
    for (const device of await readDevices(port)) {
        if (identified.has(device.id) || (device.host !== undefined && waiting.has(device.host))) {
            continue;
        }
        port.log.info(`Deleting the device ${device.id}: its Appliance is no longer configured`);
        await port.delObjectAsync(device.id, { recursive: true });
    }
}
