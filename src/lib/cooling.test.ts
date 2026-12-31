import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { createTestAdapter, type TestAdapter } from "../../test/lib/test-adapter.ts";
import { ApplianceManager } from "./appliance-manager.ts";

const COOLER = join(__dirname, "../../test/fixtures/hass-vzug/combicooler-v4000");
const DEVICE = "51071_000123";
const INTERVALS = { runningMs: 30_000, idleMs: 60_000, unreachableMs: 300_000 };

describe("ApplianceManager with a CombiCooler V4000", () => {
    let fake: FakeAppliance;
    let t: TestAdapter;
    let manager: ApplianceManager | undefined;

    async function start(scenario = "default"): Promise<ApplianceManager> {
        fake = new FakeAppliance(COOLER, scenario);
        await fake.start();
        manager = new ApplianceManager(t.port, {
            appliances: [{ host: fake.host }],
            intervals: INTERVALS,
            retryDelayMs: 0,
        });
        await manager.start();
        return manager;
    }

    function value(id: string): ioBroker.StateValue | undefined {
        return t.state(`${DEVICE}.${id}`)?.val;
    }

    function common(id: string): Partial<ioBroker.StateCommon> {
        const obj = t.object(`${DEVICE}.${id}`);
        assert.ok(obj, `object ${id} exists`);
        return obj.common as Partial<ioBroker.StateCommon>;
    }

    beforeEach(() => {
        t = createTestAdapter();
    });

    afterEach(async () => {
        manager?.stop();
        manager = undefined;
        await fake.stop();
    });

    /**
     * Writes a state like a user and lets the manager handle it.
     *
     * @param m - Manager under test
     * @param id - ID relative to the device
     * @param val - New value
     */
    async function userSets(m: ApplianceManager, id: string, val: ioBroker.StateValue): Promise<void> {
        const { id: fullId, state } = await t.userWrites(`${DEVICE}.${id}`, val);
        await m.handleStateChange(fullId, state);
    }

    function writes(): [string, string | undefined][] {
        return fake.writes.map(w => [w.command, w.value]);
    }

    describe("writes", () => {
        it("sends a changed target temperature for its Zone and acks the real value", async () => {
            const m = await start();
            await userSets(m, "zones.fridge1.targetTemperature", 7);
            assert.deepEqual(writes(), [["setProgram", '{"zone":"fridge1","temp":"7"}']]);
            assert.equal(t.state(`${DEVICE}.zones.fridge1.targetTemperature`)?.val, 7);
            assert.equal(t.state(`${DEVICE}.zones.fridge1.targetTemperature`)?.ack, true);
        });

        it("switches SuperCool on for the configured duration and shows the time left", async () => {
            const m = await start();
            await userSets(m, "zones.fridge1.superCool", true);
            assert.deepEqual(writes(), [["setProgram", '{"zone":"fridge1","superCool":"43200"}']]);
            assert.equal(value("zones.fridge1.superCool"), true);
            assert.equal(t.state(`${DEVICE}.zones.fridge1.superCool`)?.ack, true);
            assert.equal(value("zones.fridge1.superCoolRemaining"), 720);
        });

        it("keeps a changed duration in ioBroker and sends it with the next switch-on", async () => {
            const m = await start();
            await userSets(m, "zones.fridge1.superCoolDuration", 3);
            assert.equal(value("zones.fridge1.superCoolDuration"), 3);
            assert.equal(t.state(`${DEVICE}.zones.fridge1.superCoolDuration`)?.ack, true);
            assert.deepEqual(writes(), []);
            await userSets(m, "zones.fridge1.superCool", true);
            assert.deepEqual(writes(), [["setProgram", '{"zone":"fridge1","superCool":"10800"}']]);
        });

        it("clamps a duration to the range the Appliance allows", async () => {
            const m = await start();
            await userSets(m, "zones.fridge1.superCoolDuration", 100);
            assert.equal(value("zones.fridge1.superCoolDuration"), 24);
        });

        it("switches SuperFreeze off with 0", async () => {
            const m = await start();
            await userSets(m, "zones.freezer1.superFreeze", false);
            assert.deepEqual(writes(), [["setProgram", '{"zone":"freezer1","superFreeze":"0"}']]);
            assert.equal(value("zones.freezer1.superFreeze"), false);
            assert.equal(value("zones.freezer1.superFreezeRemaining"), 0);
        });

        it("acks the value the Appliance really has when it refuses a change in Standby", async () => {
            const m = await start("standby");
            await userSets(m, "zones.fridge1.targetTemperature", 7);
            assert.equal(writes().length, 1);
            assert.equal(t.state(`${DEVICE}.zones.fridge1.targetTemperature`)?.val, 6);
            assert.equal(t.state(`${DEVICE}.zones.fridge1.targetTemperature`)?.ack, true);
            assert.ok(t.logs.some(l => l.level === "warn" && l.message.includes("switch the Appliance on")));
        });
    });

    it("gives an Appliance without Zones (washer) no Zone, function or door objects", async () => {
        fake = new FakeAppliance(join(__dirname, "../../test/fixtures/adorawash-v4000"), "running");
        await fake.start();
        manager = new ApplianceManager(t.port, {
            appliances: [{ host: fake.host }],
            intervals: INTERVALS,
            retryDelayMs: 0,
        });
        await manager.start();
        const ids = t.objectIds();
        assert.ok(ids.includes("12345_678901.status"));
        assert.deepEqual(
            ids.filter(id => /^12345_678901\.(zones|functions|doors)/.test(id)),
            [],
        );
        assert.ok(!fake.requests.some(r => r.command.startsWith("getcmd")));
    });

    describe("appliance functions", () => {
        it("shows PartyCooling once for the whole Appliance and switches it on through the first Zone", async () => {
            const m = await start();
            assert.equal(t.object(`${DEVICE}.functions`)?.type, "channel");
            assert.equal(t.object(`${DEVICE}.zones.fridge1.partyCooling`), undefined);
            assert.equal(value("functions.partyCooling"), false);
            assert.equal(value("functions.partyCoolingRemaining"), 0);
            assert.equal(common("functions.partyCooling").role, "switch.mode.party");
            assert.equal(common("functions.partyCoolingDuration").max, 48);
            await userSets(m, "functions.partyCooling", true);
            assert.deepEqual(writes(), [["setProgram", '{"zone":"fridge1","partyCooling":"43200"}']]);
            assert.equal(value("functions.partyCooling"), true);
            assert.equal(value("functions.partyCoolingRemaining"), 720);
        });

        it("shows the modes the Appliance reports", async () => {
            await start();
            assert.equal(value("functions.holidayMode"), false);
            assert.equal(value("functions.silentPlus"), true);
            assert.equal(value("functions.sabbath"), false);
            assert.equal(value("functions.temperatureUnit"), "°C");
            assert.equal(t.object(`${DEVICE}.functions.monoFridge`), undefined);
            assert.equal(t.object(`${DEVICE}.functions.illumination`), undefined);
            assert.deepEqual(
                { ...common("functions.holidayMode"), name: undefined },
                { name: undefined, type: "boolean", role: "switch.mode.holiday", read: true, write: true },
            );
            assert.deepEqual(
                { ...common("functions.sabbath"), name: undefined },
                { name: undefined, type: "boolean", role: "indicator", read: true, write: false },
            );
            assert.deepEqual(
                { ...common("functions.temperatureUnit"), name: undefined },
                {
                    name: undefined,
                    type: "string",
                    role: "level.mode.temperatureunit",
                    states: { "°C": "°C", "°F": "°F" },
                    read: true,
                    write: true,
                },
            );
        });

        it("writes holiday mode through setcmdHolidayMode and acks the real value", async () => {
            const m = await start();
            await userSets(m, "functions.holidayMode", true);
            assert.deepEqual(writes(), [["setcmdHolidayMode", "true"]]);
            assert.equal(value("functions.holidayMode"), true);
            assert.equal(t.state(`${DEVICE}.functions.holidayMode`)?.ack, true);
        });

        it("writes the temperature unit through setcmdTemperatureUnit and shows the Zone temperatures in it", async () => {
            const m = await start();
            await userSets(m, "functions.temperatureUnit", "°F");
            assert.deepEqual(writes(), [["setcmdTemperatureUnit", "°F"]]);
            assert.equal(value("functions.temperatureUnit"), "°F");
            assert.equal(t.state(`${DEVICE}.functions.temperatureUnit`)?.ack, true);
            assert.equal(common("zones.fridge1.temperature").unit, "°F");
            assert.equal(common("zones.fridge1.targetTemperature").unit, "°F");
        });

        it("acks the real value of a mode when the Appliance refuses the change", async () => {
            const m = await start("standby");
            await userSets(m, "functions.holidayMode", true);
            assert.equal(value("functions.holidayMode"), false);
            assert.equal(t.state(`${DEVICE}.functions.holidayMode`)?.ack, true);
        });

        it("shows and sets the interior light of a wine cooler (0 to 5)", async () => {
            const m = await start("illumination");
            assert.equal(value("functions.illumination"), 3);
            assert.deepEqual(
                { ...common("functions.illumination"), name: undefined },
                { name: undefined, type: "number", role: "level", min: 0, max: 5, step: 1, read: true, write: true },
            );
            await userSets(m, "functions.illumination", 5);
            assert.deepEqual(writes(), [["setcmdIllumination", "5"]]);
            assert.equal(value("functions.illumination"), 5);
        });
    });

    describe("door openings", () => {
        beforeEach(async () => {
            await start();
        });

        it("reads getEcoInfo once per poll for the eco values and the door openings", async () => {
            assert.equal(fake.requests.filter(r => r.command === "getEcoInfo").length, 1, "first poll");
            fake.clearRequests();
            const { id, state } = await t.userWrites(`${DEVICE}.info.refresh`, true);
            await manager?.handleStateChange(id, state);
            assert.equal(fake.requests.filter(r => r.command === "getEcoInfo").length, 1, "refresh");
        });

        it("creates one channel per door below the doors folder", () => {
            assert.equal(t.object(`${DEVICE}.doors`)?.type, "folder");
            assert.equal(t.object(`${DEVICE}.doors.door0`)?.type, "channel");
            assert.equal((t.object(`${DEVICE}.doors.door1`)?.common.name as Record<string, string>).en, "Door 2");
        });

        it("shows openings and open durations of today and the 7- and 30-day averages", () => {
            assert.equal(value("doors.door0.openingsToday"), 44);
            assert.equal(value("doors.door0.openingsSevenDays"), 43);
            assert.equal(value("doors.door0.openingsThirtyDays"), 44);
            assert.equal(value("doors.door0.openToday"), 466);
            assert.equal(value("doors.door0.openSevenDays"), 377);
            assert.equal(value("doors.door0.openThirtyDays"), 442);
            assert.equal(value("doors.door1.openingsToday"), 2);
            assert.equal(value("doors.door1.openThirtyDays"), 21);
            assert.deepEqual(
                { ...common("doors.door0.openToday"), name: undefined },
                {
                    name: undefined,
                    type: "number",
                    role: "value.interval",
                    unit: "s",
                    min: 0,
                    read: true,
                    write: false,
                },
            );
            assert.deepEqual(
                { ...common("doors.door0.openingsToday"), name: undefined },
                { name: undefined, type: "number", role: "value", min: 0, read: true, write: false },
            );
        });
    });

    describe("Zones", () => {
        beforeEach(async () => {
            await start();
        });

        it("creates one channel per cooling Zone below the zones folder", () => {
            assert.equal(t.object(`${DEVICE}.zones`)?.type, "folder");
            assert.equal(t.object(`${DEVICE}.zones.fridge1`)?.type, "channel");
            assert.equal(t.object(`${DEVICE}.zones.freezer1`)?.type, "channel");
            assert.equal((t.object(`${DEVICE}.zones.fridge1`)?.common.name as Record<string, string>).en, "Fridge 1");
            assert.equal(
                (t.object(`${DEVICE}.zones.freezer1`)?.common.name as Record<string, string>).de,
                "Gefrierfach 1",
            );
        });

        it("shows whether the door of each Zone is open", () => {
            assert.equal(value("zones.fridge1.doorOpen"), false);
            assert.equal(value("zones.freezer1.doorOpen"), true);
            assert.deepEqual(
                { ...common("zones.fridge1.doorOpen"), name: undefined },
                { name: undefined, type: "boolean", role: "sensor.door", read: true, write: false },
            );
        });

        it("shows SuperCool and SuperFreeze with their duration setting and the time left", () => {
            assert.equal(value("zones.fridge1.superCool"), false);
            assert.equal(value("zones.fridge1.superCoolRemaining"), 0);
            assert.equal(value("zones.fridge1.superCoolDuration"), 12);
            assert.equal(value("zones.freezer1.superFreeze"), true);
            assert.equal(value("zones.freezer1.superFreezeRemaining"), 60);
            assert.equal(t.object(`${DEVICE}.zones.fridge1.superFreeze`), undefined);
            assert.equal(t.object(`${DEVICE}.zones.freezer1.superCool`), undefined);
            assert.deepEqual(
                { ...common("zones.fridge1.superCool"), name: undefined },
                { name: undefined, type: "boolean", role: "switch.mode.boost", read: true, write: true },
            );
            assert.deepEqual(
                { ...common("zones.freezer1.superFreezeDuration"), name: undefined },
                {
                    name: undefined,
                    type: "number",
                    role: "level.timer",
                    unit: "h",
                    min: 1,
                    max: 54,
                    step: 1,
                    def: 12,
                    read: true,
                    write: true,
                },
            );
            assert.deepEqual(
                { ...common("zones.freezer1.superFreezeRemaining"), name: undefined },
                {
                    name: undefined,
                    type: "number",
                    role: "value.interval",
                    unit: "min",
                    min: 0,
                    read: true,
                    write: false,
                },
            );
            assert.equal(
                (common("zones.fridge1.superCoolDuration").name as Record<string, string>).en,
                "SuperCool duration",
            );
        });

        it("deletes a Zone that the Appliance no longer reports", async () => {
            fake.setScenario("nofreezer");
            const { id, state } = await t.userWrites(`${DEVICE}.info.refresh`, true);
            await manager?.handleStateChange(id, state);
            assert.equal(t.object(`${DEVICE}.zones.freezer1`), undefined);
            assert.equal(t.object(`${DEVICE}.zones.freezer1.temperature`), undefined);
            assert.equal(t.object(`${DEVICE}.zones.fridge1`)?.type, "channel");
        });

        it("shows the actual and target temperature of each Zone", () => {
            assert.equal(value("zones.fridge1.temperature"), 6);
            assert.equal(value("zones.fridge1.targetTemperature"), 6);
            assert.equal(value("zones.freezer1.temperature"), -18);
            assert.equal(value("zones.freezer1.targetTemperature"), -18);
            assert.deepEqual(
                { ...common("zones.fridge1.temperature"), name: undefined },
                { name: undefined, type: "number", role: "value.temperature", unit: "°C", read: true, write: false },
            );
            assert.deepEqual(
                { ...common("zones.freezer1.targetTemperature"), name: undefined },
                {
                    name: undefined,
                    type: "number",
                    role: "level.temperature",
                    unit: "°C",
                    min: -22,
                    max: -14,
                    step: 1,
                    read: true,
                    write: true,
                },
            );
        });
    });
});
