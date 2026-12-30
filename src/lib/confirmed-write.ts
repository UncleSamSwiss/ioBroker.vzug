/**
 * Sends a change to an Appliance and confirms the state with the value the Appliance really has.
 *
 * Used for every write that the Appliance can refuse while it is in Standby or while its V-ZUG-Home mode
 * doesn't allow control (User settings, OptiDos, …). Nothing is queued: a refused change is logged once as a
 * warning and the state is set back to the Appliance's value with `ack: true`.
 */
import type { AdapterPort } from "./adapter-port.ts";
import { ApplianceError, isRecord, type ApplianceClient } from "./appliance-client.ts";

/** V-ZUG-Home mode that allows control over the network ("operate and display"). */
export const VZUG_HOME_MODE_OPERATE = 2;

export interface ConfirmedWrite {
    /** State ID relative to the namespace. */
    id: string;
    /** What is changed, for the log, e.g. `the setting "Schleudern"`. */
    what: string;
    /** Sends the change to the Appliance. */
    send(): Promise<void>;
    /**
     * Reads the value the Appliance has after the change (or after the refusal). Returns `undefined` when the
     * Appliance doesn't report one; then `fallback` is used.
     */
    readBack(): Promise<ioBroker.StateValue | undefined>;
    /** The last value the Appliance reported, used when it can't be read back. */
    fallback: ioBroker.StateValue;
}

/**
 * Sends the change and acks the state with the Appliance's value.
 *
 * @param port - The adapter
 * @param client - The client of the Appliance
 * @param write - What to send and how to read the result
 * @returns whether the Appliance accepted the change
 */
export async function writeConfirmed(
    port: AdapterPort,
    client: ApplianceClient,
    write: ConfirmedWrite,
): Promise<boolean> {
    let accepted = true;
    try {
        await write.send();
    } catch (e) {
        accepted = false;
        if (e instanceof ApplianceError && e.kind === "refused") {
            port.log.warn(await refusedMessage(client, write.what));
        } else {
            port.log.warn(`Changing ${write.what} failed: ${e instanceof Error ? e.message : String(e)}`);
        }
    }
    await confirm(port, write.id, await readBackOrFallback(write));
    return accepted;
}

/**
 * Acks a state with a value without sending anything, e.g. after a value the Appliance can't take.
 *
 * @param port - The adapter
 * @param id - State ID relative to the namespace
 * @param val - The value the Appliance has
 */
export async function confirm(port: AdapterPort, id: string, val: ioBroker.StateValue): Promise<void> {
    // setStateAsync, not setStateChangedAsync: the state must get ack: true even if the value is the same
    await port.setStateAsync(id, { val, ack: true });
}

/**
 * The warning for a change the Appliance refused (HTTP 404): mentions the V-ZUG-Home mode when it doesn't
 * allow control.
 *
 * @param client - The client of the Appliance
 * @param what - What was changed
 */
export async function refusedMessage(client: ApplianceClient, what: string): Promise<string> {
    const mode = await readVzugHomeMode(client);
    const hint =
        mode !== undefined && mode !== VZUG_HOME_MODE_OPERATE
            ? ' and set its V-ZUG-Home mode to "operate and display"'
            : "";
    return `The Appliance refused to change ${what}: switch the appliance on${hint} and try again`;
}

async function readVzugHomeMode(client: ApplianceClient): Promise<number | undefined> {
    try {
        const answer = await client.commandJson("hh", "getZHMode", { attempts: 1 });
        return isRecord(answer) && typeof answer.value === "number" ? answer.value : undefined;
    } catch {
        return undefined;
    }
}

async function readBackOrFallback(write: ConfirmedWrite): Promise<ioBroker.StateValue> {
    try {
        const val = await write.readBack();
        return val === undefined ? write.fallback : val;
    } catch {
        return write.fallback;
    }
}
