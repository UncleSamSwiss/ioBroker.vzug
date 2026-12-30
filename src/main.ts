/*
 * Created with @iobroker/create-adapter v4.3.0
 */

import * as utils from "@iobroker/adapter-core";
import { adapterTimer, createAdapterPort } from "./lib/adapter-port.ts";
import { ApplianceManager } from "./lib/appliance-manager.ts";
import { searchAppliances, tableOf } from "./lib/appliance-search.ts";
import { managerOptionsFromConfig } from "./lib/config.ts";
import { answerDiagnosticsMessage } from "./lib/diagnostics.ts";
import { helpAnswer } from "./lib/help.ts";

class Vzug extends utils.Adapter {
    private manager: ApplianceManager | undefined;

    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({
            ...options,
            name: "vzug",
        });
        this.on("ready", this.onReady.bind(this));
        this.on("stateChange", this.onStateChange.bind(this));
        this.on("message", this.onMessage.bind(this));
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

    /**
     * Is called when a message arrives (from the settings page or a script); answers every message with a callback.
     *
     * @param obj - The message
     */
    private onMessage(obj: ioBroker.Message): void {
        if (!obj?.callback) {
            return;
        }
        this.answerMessage(obj)
            .catch((e: unknown) => ({ error: String(e) }))
            .then(answer => this.sendTo(obj.from, obj.command, answer, obj.callback))
            .catch((e: unknown) => {
                this.log.error(`Answering the message ${obj.command} failed: ${String(e)}`);
            });
    }

    private async answerMessage(obj: ioBroker.Message): Promise<ioBroker.MessagePayload> {
        switch (obj.command) {
            case "help":
                return helpAnswer();
            case "getHealth":
                return this.manager ? await this.manager.getHealth() : [];
            case "searchAppliances":
                return { ...(await searchAppliances(tableOf(obj.message), { setTimer: adapterTimer(this) })) };
            case "diagnostics":
                return {
                    ...(await answerDiagnosticsMessage(obj.message, host =>
                        this.manager
                            ? this.manager.diagnostics(host)
                            : Promise.reject(new Error("The adapter is starting")),
                    )),
                };
            default:
                return { error: `Unknown command: ${obj.command}` };
        }
    }
}

if (require.main !== module) {
    // Export the constructor in compact mode
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new Vzug(options);
} else {
    // otherwise start the instance directly
    (() => new Vzug())();
}
