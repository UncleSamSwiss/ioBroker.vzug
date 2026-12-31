/**
 * The narrow part of the ioBroker adapter that the Appliance modules use. `main.ts` builds it from the real
 * adapter with `createAdapterPort()`; the tests build it from the mocks of `@iobroker/testing`.
 */

/** A scheduled callback. */
export interface Timer {
    /** Stops the timer; the callback doesn't run. */
    cancel(): void;
}

/**
 * Runs the callback once after `ms` milliseconds. The adapter implements it with its own timers (which stop on
 * unload, see `adapterTimer()`), never with the global `setTimeout()`.
 */
export type SetTimer = (callback: () => void, ms: number) => Timer;

/**
 * The timer function of the real adapter (`adapter.setTimeout()`/`adapter.clearTimeout()`).
 *
 * @param adapter - The adapter instance
 */
export function adapterTimer(adapter: ioBroker.Adapter): SetTimer {
    return (callback, ms) => {
        const handle = adapter.setTimeout(callback, ms);
        return { cancel: () => adapter.clearTimeout(handle) };
    };
}

/** What the Appliance modules need from the adapter. */
export interface AdapterPort {
    /** `<adapter>.<instance>`, e.g. `vzug.0`. */
    readonly namespace: string;
    /** The adapter's logger. */
    readonly log: ioBroker.Logger;
    /** Creates the object unless it exists (never overwrites what the user changed). */
    setObjectNotExistsAsync(id: string, obj: ioBroker.SettableObject): Promise<unknown>;
    /** Changes parts of an object (merges into it). */
    extendObjectAsync(id: string, obj: ioBroker.PartialObject): Promise<unknown>;
    /** Reads an own object by its ID relative to the namespace. */
    getObjectAsync(id: string): Promise<ioBroker.Object | null | undefined>;
    /**
     * Returns the adapter's own objects whose ID matches the pattern, keyed by their full ID.
     *
     * @param pattern - Pattern relative to the namespace, e.g. `12345_678901.settings.*`
     */
    getObjectsAsync(pattern: string): Promise<Record<string, ioBroker.Object>>;
    /** Returns all device objects of the adapter instance. */
    getDeviceObjectsAsync(): Promise<ioBroker.Object[]>;
    /** Deletes an own object, with `recursive` also everything below it. */
    delObjectAsync(id: string, options: { recursive: boolean }): Promise<void>;
    /** Reads an own state. */
    getStateAsync(id: string): Promise<ioBroker.State | null | undefined>;
    /** Writes the state, also when the value didn't change (use it to confirm commands). */
    setStateAsync(id: string, state: ioBroker.SettableState): Promise<unknown>;
    /** Writes the state only when the value changed (use it for polled values). */
    setStateChangedAsync(id: string, state: ioBroker.SettableState): Promise<unknown>;
    /** Subscribes to changes of own states matching the pattern. */
    subscribeStatesAsync(pattern: string): Promise<unknown>;
    /** Runs a callback once after a delay, with the adapter's own timers. */
    setTimer: SetTimer;
}

/**
 * Builds the port from the real adapter.
 *
 * @param adapter - The adapter instance
 */
export function createAdapterPort(adapter: ioBroker.Adapter): AdapterPort {
    return {
        namespace: adapter.namespace,
        log: adapter.log,
        setObjectNotExistsAsync: (id, obj) => adapter.setObjectNotExistsAsync(id, obj),
        extendObjectAsync: (id, obj) => adapter.extendObjectAsync(id, obj),
        getObjectAsync: id => adapter.getObjectAsync(id),
        getObjectsAsync: async pattern => {
            const objects = await adapter.getForeignObjectsAsync(`${adapter.namespace}.${pattern}`);
            return Object.fromEntries(
                Object.entries(objects ?? {}).filter((entry): entry is [string, ioBroker.Object] => !!entry[1]),
            );
        },
        getDeviceObjectsAsync: async () =>
            Object.values(await adapter.getForeignObjectsAsync(`${adapter.namespace}.*`, "device")),
        delObjectAsync: (id, options) => adapter.delObjectAsync(id, options),
        getStateAsync: id => adapter.getStateAsync(id),
        setStateAsync: (id, state) => adapter.setStateAsync(id, state),
        setStateChangedAsync: (id, state) => adapter.setStateChangedAsync(id, state),
        subscribeStatesAsync: pattern => adapter.subscribeStatesAsync(pattern),
        setTimer: adapterTimer(adapter),
    };
}
