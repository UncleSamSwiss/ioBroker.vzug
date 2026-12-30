/*
 * Created with @iobroker/create-adapter v4.3.0
 */

import * as utils from "@iobroker/adapter-core";
import { createAdapterPort } from "./lib/adapter-port.ts";
import { ApplianceManager } from "./lib/appliance-manager.ts";
import { managerOptionsFromConfig } from "./lib/config.ts";

class Vzug extends utils.Adapter {
    private manager: ApplianceManager | undefined;

    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({
            ...options,
            name: "vzug",
        });
        this.on("ready", this.onReady.bind(this));
        this.on("stateChange", this.onStateChange.bind(this));
        this.on("unload", this.onUnload.bind(this));
    }

    /**
     * Is called when databases are connected and adapter received configuration.
     */
    private async onReady(): Promise<void> {
        this.manager = new ApplianceManager(
            createAdapterPort(this),
            managerOptionsFromConfig(this.config, value => this.decrypt(value)),
        );
        try {
            await this.manager.start();
        } catch (e) {
            this.log.error(`Starting the Appliance syncs failed: ${String(e)}`);
        }
    }

    /**
     * Is called when adapter shuts down - callback has to be called under any circumstances!
     *
     * @param callback - Callback function
     */
    private onUnload(callback: () => void): void {
        try {
            this.manager?.stop();
            this.setState("info.connection", false, true).catch(() => {
                // the adapter is stopping: nothing left to do
            });
        } catch (error) {
            this.log.error(`Error during unloading: ${(error as Error).message}`);
        } finally {
            callback();
        }
    }

    /**
     * Is called if a subscribed state changes
     *
     * @param id - State ID
     * @param state - State object
     */
    private onStateChange(id: string, state: ioBroker.State | null | undefined): void {
        this.manager?.handleStateChange(id, state).catch((e: unknown) => {
            this.log.error(`Handling the change of ${id} failed: ${String(e)}`);
        });
    }
}

if (require.main !== module) {
    // Export the constructor in compact mode
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new Vzug(options);
} else {
    // otherwise start the instance directly
    (() => new Vzug())();
}
