import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { createTestAdapter, type TestAdapter } from "../../test/lib/test-adapter.ts";
import { ApplianceManager } from "./appliance-manager.ts";

const STEAMER = join(__dirname, "../../test/fixtures/hass-vzug/combairsteamer-v6000");
const DEVICE = "40695_200742";
const INTERVALS = { runningMs: 30_000, idleMs: 60_000, unreachableMs: 300_000 };

describe("ApplianceManager with a CombairSteamer V6000 (oven and steamer)", () => {
    let fake: FakeAppliance;
    let t: TestAdapter;
    let manager: ApplianceManager | undefined;

    async function start(scenario = "idle"): Promise<ApplianceManager> {
        fake = new FakeAppliance(STEAMER, scenario);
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

    /**
     * The parts of `common` a test checks, without the translated name.
     *
     * @param id - ID relative to the device
     */
    function shape(id: string): Partial<ioBroker.StateCommon> {
        return { ...common(id), name: undefined };
    }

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

    beforeEach(() => {
        t = createTestAdapter();
    });

    afterEach(async () => {
        manager?.stop();
        manager = undefined;
        await fake.stop();
    });

    describe("cooking chamber", () => {
        it("has the cavity and food probe temperatures, door, probe and preheating states with roles and units", async () => {
            await start();
            const zone = "zones.cookingChamber1";
            assert.equal(t.object(`${DEVICE}.${zone}`)?.type, "channel");
            assert.equal((t.object(`${DEVICE}.${zone}`)?.common.name as ioBroker.Translated).en, "Oven 1");
            const temperature = { type: "number", role: "value.temperature", unit: "°C", read: true, write: false };
            for (const id of ["temperature", "targetTemperature", "probeTemperature", "probeTargetTemperature"]) {
                assert.deepEqual(shape(`${zone}.${id}`), { name: undefined, ...temperature }, id);
            }
            assert.deepEqual(shape(`${zone}.probeInserted`), {
                name: undefined,
                type: "boolean",
                role: "indicator",
                read: true,
                write: false,
            });
            assert.deepEqual(shape(`${zone}.doorOpen`), {
                name: undefined,
                type: "boolean",
                role: "sensor.door",
                read: true,
                write: false,
            });
            assert.equal(shape(`${zone}.doorStatus`).role, "text");
            assert.equal(shape(`${zone}.preheatStatus`).role, "text");
            assert.equal(shape(`${zone}.status`).role, "text");
            assert.deepEqual(shape(`${zone}.remaining`), {
                name: undefined,
                type: "number",
                role: "value.interval",
                unit: "min",
                min: 0,
                read: true,
                write: false,
            });
        });

        it("corrects the role of a Zone's remaining time created by an earlier version", async () => {
            await t.port.setObjectNotExistsAsync(`${DEVICE}.zones.cookingChamber1.remaining`, {
                type: "state",
                common: {
                    name: "Remaining",
                    type: "number",
                    role: "value.timer",
                    unit: "min",
                    read: true,
                    write: false,
                },
                native: {},
            });
            await start();
            assert.equal(common("zones.cookingChamber1.remaining").role, "value.interval");
        });

        it("shows the values of an idle cooking chamber", async () => {
            await start();
            const zone = "zones.cookingChamber1";
            assert.equal(value(`${zone}.temperature`), null);
            assert.equal(value(`${zone}.probeInserted`), false);
            assert.equal(value(`${zone}.doorOpen`), false);
            assert.equal(value(`${zone}.doorStatus`), "closed");
            assert.equal(value(`${zone}.preheatStatus`), "inactive");
            assert.equal(value(`${zone}.status`), "idle");
            assert.equal(value(`${zone}.remaining`), null);
        });

        it("follows a running program: temperatures, probe, locked door, preheating and time left", async () => {
            await start("running");
            const zone = "zones.cookingChamber1";
            assert.equal(value(`${zone}.temperature`), 143);
            assert.equal(value(`${zone}.targetTemperature`), 180);
            assert.equal(value(`${zone}.probeTemperature`), 42);
            assert.equal(value(`${zone}.probeTargetTemperature`), 65);
            assert.equal(value(`${zone}.probeInserted`), true);
            assert.equal(value(`${zone}.doorOpen`), false);
            assert.equal(value(`${zone}.doorStatus`), "locked");
            assert.equal(value(`${zone}.preheatStatus`), "active");
            assert.equal(value(`${zone}.status`), "active");
            assert.equal(value(`${zone}.remaining`), 30);
        });

        it("switches the oven light with real booleans and acks the real value", async () => {
            const m = await start();
            assert.deepEqual(shape("zones.cookingChamber1.light"), {
                name: undefined,
                type: "boolean",
                role: "switch.light",
                read: true,
                write: true,
            });
            assert.equal(value("zones.cookingChamber1.light"), false);
            await userSets(m, "zones.cookingChamber1.light", true);
            assert.deepEqual(writes(), [["setProgram", '{"zone":"cookingChamber1","light":true}']]);
            assert.equal(value("zones.cookingChamber1.light"), true);
            assert.equal(t.state(`${DEVICE}.zones.cookingChamber1.light`)?.ack, true);
        });

        it("acks the real light value when the Appliance refuses the change in Standby", async () => {
            const m = await start("standby");
            await userSets(m, "zones.cookingChamber1.light", true);
            assert.equal(writes().length, 1);
            assert.equal(value("zones.cookingChamber1.light"), false);
            assert.equal(t.state(`${DEVICE}.zones.cookingChamber1.light`)?.ack, true);
            assert.ok(t.logs.some(l => l.level === "warn" && l.message.includes("switch the Appliance on")));
        });
    });

    it("doesn't ask an oven for the modes of a fridge", async () => {
        await start();
        assert.ok(!fake.requests.some(r => r.command.startsWith("getcmd")));
        assert.equal(t.object(`${DEVICE}.functions`), undefined);
    });

    describe("kitchen timer", () => {
        it("is a Zone of its own with a writable duration in minutes and a ringing indicator", async () => {
            await start();
            assert.equal(
                (t.object(`${DEVICE}.zones.countdown1`)?.common.name as ioBroker.Translated).en,
                "Kitchen timer 1",
            );
            assert.deepEqual(shape("zones.countdown1.duration"), {
                name: undefined,
                type: "number",
                role: "level.timer",
                unit: "min",
                min: 0,
                max: 4320,
                step: 1,
                read: true,
                write: true,
            });
            assert.deepEqual(shape("zones.countdown1.ringing"), {
                name: undefined,
                type: "boolean",
                role: "indicator.alarm",
                read: true,
                write: false,
            });
            assert.equal(value("zones.countdown1.duration"), 0);
            assert.equal(value("zones.countdown1.ringing"), false);
        });

        it("shows the minutes left of a running timer, rounded up", async () => {
            await start("running");
            assert.equal(value("zones.countdown1.duration"), 5);
            assert.equal(value("zones.countdown1.ringing"), false);
        });

        it("starts the timer like the V-ZUG app and acks the real value", async () => {
            const m = await start();
            await userSets(m, "zones.countdown1.duration", 10);
            assert.deepEqual(writes(), [
                ["setProgram", '{"zone":"countdown1","id":9000,"status":"active","duration":600}'],
            ]);
            assert.equal(value("zones.countdown1.duration"), 10);
            assert.equal(t.state(`${DEVICE}.zones.countdown1.duration`)?.ack, true);
        });

        it("stops the timer with 0", async () => {
            const m = await start("running");
            await userSets(m, "zones.countdown1.duration", 0);
            assert.deepEqual(writes(), [["setProgram", '{"zone":"countdown1","status":"idle"}']]);
            assert.equal(value("zones.cookingChamber1.status"), "active");
        });

        it("rings when the time is over", async () => {
            await start("ringing");
            assert.equal(value("zones.countdown1.ringing"), true);
            assert.equal(value("zones.countdown1.duration"), 0);
        });
    });

    it("sets the kitchen timer of a fridge with the duration in seconds", async () => {
        fake = new FakeAppliance(join(__dirname, "../../test/fixtures/hass-vzug/combicooler-v4000"), "default");
        await fake.start();
        const m = new ApplianceManager(t.port, {
            appliances: [{ host: fake.host }],
            intervals: INTERVALS,
            retryDelayMs: 0,
        });
        manager = m;
        await m.start();
        const cooler = "51071_000123";
        assert.equal(t.state(`${cooler}.zones.countdown1.duration`)?.val, 10);
        const { id, state } = await t.userWrites(`${cooler}.zones.countdown1.duration`, 15);
        await m.handleStateChange(id, state);
        assert.deepEqual(writes(), [["setProgram", '{"zone":"countdown1","duration":"900"}']]);
        assert.equal(t.state(`${cooler}.zones.countdown1.duration`)?.val, 15);
    });

    describe("warming drawer", () => {
        it("has a duration for the next start (minutes, in the Appliance's range), a start and a stop button", async () => {
            await start();
            assert.equal(
                (t.object(`${DEVICE}.zones.warmingDrawer1`)?.common.name as ioBroker.Translated).de,
                "Wärmeschublade 1",
            );
            const duration = shape("zones.warmingDrawer1.duration");
            assert.deepEqual(
                { ...duration, def: undefined },
                {
                    name: undefined,
                    def: undefined,
                    type: "number",
                    role: "level.timer",
                    unit: "min",
                    min: 30,
                    max: 720,
                    step: 1,
                    read: true,
                    write: true,
                },
            );
            assert.equal(value("zones.warmingDrawer1.duration"), 120);
            assert.equal(shape("zones.warmingDrawer1.start").role, "button.start");
            assert.equal(shape("zones.warmingDrawer1.stop").role, "button.stop");
            assert.equal(value("zones.warmingDrawer1.status"), "idle");
            assert.equal(value("zones.warmingDrawer1.remaining"), null);
        });

        it("starts with the chosen duration and shows the selected warming drawer", async () => {
            const m = await start();
            await userSets(m, "zones.warmingDrawer1.duration", 90);
            assert.deepEqual(writes(), []);
            assert.equal(value("zones.warmingDrawer1.duration"), 90);
            await userSets(m, "zones.warmingDrawer1.start", true);
            assert.deepEqual(writes(), [
                ["setProgram", '{"zone":"warmingDrawer1","id":103,"duration":5400,"status":"selected"}'],
            ]);
            assert.equal(value("zones.warmingDrawer1.status"), "selected");
            assert.equal(t.state(`${DEVICE}.zones.warmingDrawer1.start`)?.ack, true);
            assert.equal(value("zones.warmingDrawer1.start"), true);
        });

        it("shows the time left while it runs", async () => {
            await start("running");
            assert.equal(value("zones.warmingDrawer1.status"), "active");
            assert.equal(value("zones.warmingDrawer1.remaining"), 50);
        });

        it("has no duration and no start before hh API 1.5, but its status and stop", async () => {
            await start("hh-1.4");
            assert.equal(t.object(`${DEVICE}.zones.warmingDrawer1.duration`), undefined);
            assert.equal(t.object(`${DEVICE}.zones.warmingDrawer1.start`), undefined);
            assert.equal(shape("zones.warmingDrawer1.stop").role, "button.stop");
            assert.equal(value("zones.warmingDrawer1.status"), "idle");
        });
    });

    describe("programs", () => {
        it("has a folder per Program, with temperature and duration where the Appliance reports them", async () => {
            await start();
            assert.equal(t.object(`${DEVICE}.program.4`)?.type, "folder");
            assert.equal((t.object(`${DEVICE}.program.4`)?.common.name as ioBroker.Translated).en, "Hot air");
            assert.deepEqual(shape("program.4.temp"), {
                name: undefined,
                type: "number",
                role: "level.temperature",
                unit: "°C",
                min: 30,
                max: 250,
                step: 5,
                read: true,
                write: true,
            });
            assert.equal(shape("program.4.duration").role, "level.timer");
            assert.equal(shape("program.4.duration").unit, "s");
            assert.equal(value("program.4.temp"), 180);
            assert.equal(value("program.4.duration"), 3600);
            assert.equal(t.object(`${DEVICE}.program.5.send`)?.type, "state");
        });

        it("ignores the Zones when the Appliance answers a Program with its Zones", async () => {
            await start();
            assert.equal(t.object(`${DEVICE}.program.5.light`), undefined);
            assert.equal(t.object(`${DEVICE}.program.5.duration`), undefined);
        });

        it("sends a Program with temperature and duration to the cooking chamber", async () => {
            const m = await start();
            await userSets(m, "program.4.temp", 200);
            await userSets(m, "program.4.duration", 2700);
            await userSets(m, "program.4.send", true);
            assert.deepEqual(writes(), [
                ["setProgram", '{"id":4,"temp":200,"duration":2700,"preheat":false,"zone":"cookingChamber1"}'],
            ]);
            assert.equal(t.state(`${DEVICE}.program.4.send`)?.ack, true);
        });

        it("starts a Program remotely in the cooking chamber when Remote start is allowed", async () => {
            fake = new FakeAppliance(STEAMER, "idle");
            await fake.start();
            const m = new ApplianceManager(t.port, {
                appliances: [{ host: fake.host, remoteStart: true }],
                intervals: INTERVALS,
                retryDelayMs: 0,
            });
            manager = m;
            await m.start();
            await userSets(m, "program.4.start", true);
            assert.deepEqual(writes(), [
                ["setProgram", '{"id":4,"temp":180,"duration":3600,"preheat":false,"zone":"cookingChamber1"}'],
                ["setProgram", '{"status":"active","zone":"cookingChamber1"}'],
            ]);
        });

        it("refuses to send a Program while the cooking chamber runs one", async () => {
            const m = await start("running");
            await userSets(m, "program.4.send", true);
            assert.deepEqual(writes(), []);
            assert.ok(t.logs.some(l => l.level === "warn" && l.message.includes("a program is running")));
        });

        it("shows the Program selected in the cooking chamber", async () => {
            await start("selected");
            assert.equal(value("status.selectedProgram"), 4);
            assert.equal(value("zones.cookingChamber1.status"), "selected");
        });
    });

    describe("stop per Zone", () => {
        it("stops the cooking chamber and leaves the kitchen timer and the warming drawer running", async () => {
            const m = await start("running");
            assert.deepEqual(shape("zones.cookingChamber1.stop"), {
                name: undefined,
                type: "boolean",
                role: "button.stop",
                read: false,
                write: true,
            });
            await userSets(m, "zones.cookingChamber1.stop", true);
            assert.deepEqual(writes(), [["setProgram", '{"zone":"cookingChamber1","status":"idle"}']]);
            assert.equal(value("zones.cookingChamber1.status"), "idle");
            assert.equal(value("zones.warmingDrawer1.status"), "active");
            assert.equal(value("zones.countdown1.duration"), 5);
            assert.equal(t.state(`${DEVICE}.zones.cookingChamber1.stop`)?.ack, true);
        });

        it("stops the warming drawer alone", async () => {
            const m = await start("running");
            await userSets(m, "zones.warmingDrawer1.stop", true);
            assert.deepEqual(writes(), [["setProgram", '{"zone":"warmingDrawer1","status":"idle"}']]);
            assert.equal(value("zones.warmingDrawer1.status"), "idle");
            assert.equal(value("zones.cookingChamber1.status"), "active");
        });
    });
});
