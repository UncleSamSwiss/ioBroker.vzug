/**
 * Test wrapper around the mocked adapter of `@iobroker/testing`: builds the `AdapterPort` with what the mock
 * lacks (recursive `delObjectAsync`, timers) and offers helpers to read objects, states and logs.
 *
 * Timers are manual: a test sees the delays that were scheduled and fires them itself, so polling tests
 * don't depend on wall-clock time while the HTTP traffic to the fake Appliance stays real.
 */
import { utils } from "@iobroker/testing";
import type { AdapterPort, SetTimer, Timer } from "../../src/lib/adapter-port.ts";

interface ManualTimer {
    ms: number;
    callback: () => void;
    done: boolean;
}

/** A log line written by the code under test. */
export interface LogLine {
    level: "debug" | "info" | "warn" | "error";
    message: string;
}

/** The wrapped mock adapter. */
export interface TestAdapter {
    readonly port: AdapterPort;
    /** All log lines, oldest first. */
    readonly logs: LogLine[];
    /**
     * Returns the object with the given ID relative to the namespace.
     *
     * @param id - Relative ID, e.g. `info.connection`
     */
    object(id: string): ioBroker.Object | undefined;
    /**
     * Returns the state with the given ID relative to the namespace.
     *
     * @param id - Relative ID, e.g. `info.connection`
     */
    state(id: string): ioBroker.State | undefined;
    /** Returns all object IDs (relative to the namespace), sorted. */
    objectIds(): string[];
    /**
     * Writes a state with `ack: false` like a user or a script does, and returns it with its full ID.
     *
     * @param id - Relative ID
     * @param val - Value
     */
    userWrites(id: string, val: ioBroker.StateValue): Promise<{ id: string; state: ioBroker.State }>;
    /** The delays (ms) of all timers that are scheduled and have not run or been cancelled. */
    pendingTimers(): number[];
    /** Runs all pending timers now. */
    fireTimers(): void;
}

/** Creates a fresh mocked adapter with the namespace `vzug.0`. */
export function createTestAdapter(): TestAdapter {
    const { adapter, database } = utils.unit.createMocks({ name: "vzug" });
    const namespace = adapter.namespace;
    const full = (id: string): string => (id.startsWith(`${namespace}.`) ? id : `${namespace}.${id}`);
    const timers: ManualTimer[] = [];
    const logs: LogLine[] = [];
    const logger = (level: LogLine["level"]) => (message: string) => {
        logs.push({ level, message });
    };
    const log = {
        silly: logger("debug"),
        debug: logger("debug"),
        info: logger("info"),
        warn: logger("warn"),
        error: logger("error"),
        level: "debug",
    } satisfies ioBroker.Logger;

    const port: AdapterPort = {
        namespace,
        log,
        setObjectNotExistsAsync: (id, obj) => adapter.setObjectNotExistsAsync(id, obj),
        extendObjectAsync: (id, obj) => adapter.extendObjectAsync(id, obj),
        getObjectAsync: id => adapter.getObjectAsync(id),
        getObjectsAsync: pattern => Promise.resolve(database.getObjects(full(pattern))),
        getDeviceObjectsAsync: () => Promise.resolve(Object.values(database.getObjects(`${namespace}.*`, "device"))),
        delObjectAsync: (id, options) => {
            const fullId = full(id);
            for (const objectId of [...database.objects.keys()]) {
                if (objectId === fullId || (options.recursive && objectId.startsWith(`${fullId}.`))) {
                    database.deleteObject(objectId);
                    database.deleteState(objectId);
                }
            }
            return Promise.resolve();
        },
        getStateAsync: id => adapter.getStateAsync(id),
        setStateAsync: (id, state) => adapter.setStateAsync(id, state),
        setStateChangedAsync: (id, state) => adapter.setStateChangedAsync(id, state),
        subscribeStatesAsync: pattern => adapter.subscribeStatesAsync(pattern),
        setTimer: (callback, ms): Timer => {
            const timer: ManualTimer = { ms, callback, done: false };
            timers.push(timer);
            return {
                cancel: () => {
                    timer.done = true;
                },
            };
        },
    };

    return {
        port,
        logs,
        object: id => database.getObject(full(id)),
        state: id => database.getState(full(id)),
        objectIds: () => [...database.objects.keys()].map(id => id.slice(namespace.length + 1)).sort(),
        userWrites: async (id, val) => {
            await adapter.setStateAsync(full(id), { val, ack: false });
            const state = database.getState(full(id));
            if (!state) {
                throw new Error(`State ${id} was not written`);
            }
            return { id: full(id), state };
        },
        pendingTimers: () => timers.filter(t => !t.done).map(t => t.ms),
        fireTimers: () => {
            for (const timer of timers.filter(t => !t.done)) {
                timer.done = true;
                timer.callback();
            }
        },
    };
}

/**
 * A timer function with real (wall-clock) timers, for modules that are tested without the manual timers of
 * `createTestAdapter()` (client, search, discovery).
 *
 * @param callback - Function to run
 * @param ms - Delay in milliseconds
 */
export const realTimer: SetTimer = (callback, ms) => {
    const handle = setTimeout(callback, ms);
    return { cancel: () => clearTimeout(handle) };
};

/**
 * Waits until the condition is true (checked every 5 ms).
 *
 * @param condition - Condition to wait for
 * @param description - Text for the error when it times out
 * @param timeoutMs - Maximum time to wait
 */
export async function waitFor(condition: () => boolean, description: string, timeoutMs = 3000): Promise<void> {
    const start = Date.now();
    while (!condition()) {
        if (Date.now() - start > timeoutMs) {
            throw new Error(`Timed out waiting for: ${description}`);
        }
        await new Promise(resolve => setTimeout(resolve, 5));
    }
}
