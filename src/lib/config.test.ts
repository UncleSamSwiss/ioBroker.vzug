import assert from "node:assert/strict";
import { managerOptionsFromConfig, settingsIntervalsFromConfig } from "./config.ts";

const DEFAULTS: ioBroker.AdapterConfig = {
    appliances: [{ host: "192.168.1.20" }],
    intervalRunning: 30,
    intervalIdle: 60,
    intervalUnreachable: 5,
    intervalSettings: 60,
    intervalFirmware: 6,
};

describe("adapter config", () => {
    it("converts the polling intervals to milliseconds", () => {
        const options = managerOptionsFromConfig(DEFAULTS);
        assert.deepEqual(options.intervals, {
            runningMs: 30_000,
            idleMs: 60_000,
            unreachableMs: 300_000,
            firmwareMs: 21_600_000,
        });
        assert.deepEqual(settingsIntervalsFromConfig(DEFAULTS), { settingsMs: 3_600_000, firmwareMs: 21_600_000 });
    });

    it("passes the User settings interval to the manager", () => {
        assert.equal(managerOptionsFromConfig(DEFAULTS).settingsMs, 3_600_000);
        assert.equal(managerOptionsFromConfig({ ...DEFAULTS, intervalSettings: 1 }).settingsMs, 300_000);
    });

    it("raises intervals below their minimum", () => {
        const options = managerOptionsFromConfig({
            ...DEFAULTS,
            intervalRunning: 1,
            intervalIdle: 0,
            intervalUnreachable: 0,
        });
        assert.deepEqual(options.intervals, {
            runningMs: 10_000,
            idleMs: 10_000,
            unreachableMs: 60_000,
            firmwareMs: 21_600_000,
        });
        assert.deepEqual(settingsIntervalsFromConfig({ ...DEFAULTS, intervalSettings: 1, intervalFirmware: 0 }), {
            settingsMs: 300_000,
            firmwareMs: 3_600_000,
        });
    });

    it("reduces intervals above their maximum", () => {
        const options = managerOptionsFromConfig({
            ...DEFAULTS,
            intervalRunning: 3601,
            intervalIdle: 3_000_000,
            intervalUnreachable: 40_000,
            intervalSettings: 1e12,
            intervalFirmware: 169,
        });
        assert.deepEqual(options.intervals, {
            runningMs: 3_600_000,
            idleMs: 3_600_000,
            unreachableMs: 86_400_000,
            firmwareMs: 604_800_000,
        });
        assert.equal(options.settingsMs, 86_400_000);
        assert.deepEqual(settingsIntervalsFromConfig({ ...DEFAULTS, intervalSettings: 1441, intervalFirmware: 1e9 }), {
            settingsMs: 86_400_000,
            firmwareMs: 604_800_000,
        });
    });

    it("keeps intervals that are exactly at their maximum", () => {
        const options = managerOptionsFromConfig({
            ...DEFAULTS,
            intervalRunning: 3600,
            intervalIdle: 3600,
            intervalUnreachable: 1440,
            intervalSettings: 1440,
            intervalFirmware: 168,
        });
        assert.deepEqual(options.intervals, {
            runningMs: 3_600_000,
            idleMs: 3_600_000,
            unreachableMs: 86_400_000,
            firmwareMs: 604_800_000,
        });
        assert.equal(options.settingsMs, 86_400_000);
    });

    it("never exceeds the largest delay of setTimeout()", () => {
        const options = managerOptionsFromConfig({
            ...DEFAULTS,
            intervalRunning: Number.MAX_VALUE,
            intervalIdle: Number.MAX_VALUE,
            intervalUnreachable: Number.MAX_VALUE,
            intervalSettings: Number.MAX_VALUE,
            intervalFirmware: Number.MAX_VALUE,
        });
        for (const ms of [...Object.values(options.intervals), options.settingsMs]) {
            assert.ok(ms > 0 && ms <= 2_147_483_647, `${ms} ms is out of range`);
        }
    });

    it("uses the defaults for missing or invalid intervals", () => {
        const options = managerOptionsFromConfig({ appliances: [] } as unknown as ioBroker.AdapterConfig);
        assert.deepEqual(options.intervals, {
            runningMs: 30_000,
            idleMs: 60_000,
            unreachableMs: 300_000,
            firmwareMs: 21_600_000,
        });
    });

    it("passes the Appliance hosts and skips empty rows", () => {
        const options = managerOptionsFromConfig({
            ...DEFAULTS,
            appliances: [{ host: " 192.168.1.20:8080 " }, { host: "" }],
        });
        assert.deepEqual(options.appliances, [{ host: "192.168.1.20:8080" }]);
    });

    it("passes username and the decrypted password of an Appliance", () => {
        const options = managerOptionsFromConfig(
            {
                ...DEFAULTS,
                appliances: [{ host: "192.168.1.20", username: " admin ", password: "encrypted:pw" }],
            },
            value => value.replace(/^encrypted:/, ""),
        );
        assert.deepEqual(options.appliances, [{ host: "192.168.1.20", username: "admin", password: "pw" }]);
    });

    it("passes no login when the username is empty", () => {
        const options = managerOptionsFromConfig(
            { ...DEFAULTS, appliances: [{ host: "192.168.1.20", username: "", password: "" }] },
            () => assert.fail("nothing to decrypt"),
        );
        assert.deepEqual(options.appliances, [{ host: "192.168.1.20" }]);
    });

    it("allows Remote start only for the rows where it is checked", () => {
        const options = managerOptionsFromConfig({
            ...DEFAULTS,
            appliances: [
                { host: "192.168.1.20", remoteStart: true },
                { host: "192.168.1.21", username: "admin", password: "pw", remoteStart: true },
                { host: "192.168.1.22", remoteStart: false },
                { host: "192.168.1.23" },
            ],
        });
        assert.deepEqual(options.appliances, [
            { host: "192.168.1.20", remoteStart: true },
            { host: "192.168.1.21", username: "admin", password: "pw", remoteStart: true },
            { host: "192.168.1.22" },
            { host: "192.168.1.23" },
        ]);
    });
});
