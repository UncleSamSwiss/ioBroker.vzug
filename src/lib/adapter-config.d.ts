// This file extends the AdapterConfig type from "@iobroker/types"

// Augment the globally declared type ioBroker.AdapterConfig
declare global {
    namespace ioBroker {
        /** One row of the Appliance table. */
        interface ApplianceConfig {
            /** IP address or host name, optionally with `:port` */
            host: string;
            /** Username for the login; empty when the Appliance needs none */
            username?: string;
            /** Password for the login, encrypted by admin (`encryptedAttributes`); decrypt with `adapter.decrypt()` */
            password?: string;
            /** Model and serial number, filled in by the network search (read-only column, not used otherwise) */
            name?: string;
            /** Whether Programs may be started from ioBroker (Remote start); missing means not allowed */
            remoteStart?: boolean;
        }

        interface AdapterConfig {
            appliances: ApplianceConfig[];
            /** Polling interval while a program runs, in seconds */
            intervalRunning: number;
            /** Polling interval while no program runs, in seconds */
            intervalIdle: number;
            /** Polling interval of an unreachable Appliance, in minutes */
            intervalUnreachable: number;
            /** Polling interval of the User settings, in minutes */
            intervalSettings: number;
            /** Polling interval of the firmware, in hours */
            intervalFirmware: number;
        }
    }
}

// this is required so the above AdapterConfig is found by TypeScript / type checking
export {};
