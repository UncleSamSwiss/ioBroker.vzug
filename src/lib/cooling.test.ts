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
        manager = new ApplianceManager(t.port, { appliances: [{ host: fake.host }], intervals: INTERVALS, retryDelayMs: 0 });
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

    describe("Zones", () => {
        beforeEach(async () => {
            await start();
        });

        it("creates one channel per cooling Zone below the zones folder", () => {
            assert.equal(t.object(`${DEVICE}.zones`)?.type, "folder");
            assert.equal(t.object(`${DEVICE}.zones.fridge1`)?.type, "channel");
            assert.equal(t.object(`${DEVICE}.zones.freezer1`)?.type, "channel");
            assert.equal((t.object(`${DEVICE}.zones.fridge1`)?.common.name as Record<string, string>).en, "Fridge 1");
            assert.equal((t.object(`${DEVICE}.zones.freezer1`)?.common.name as Record<string, string>).de, "Gefrierfach 1");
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
                { name: undefined, type: "number", role: "value.timer", unit: "min", min: 0, read: true, write: false },
            );
            assert.equal((common("zones.fridge1.superCoolDuration").name as Record<string, string>).en, "SuperCool duration");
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
