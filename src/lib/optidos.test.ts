import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { createTestAdapter, type TestAdapter } from "../../test/lib/test-adapter.ts";
import { ApplianceManager } from "./appliance-manager.ts";

const V6000 = join(__dirname, "../../test/fixtures/hass-vzug/adorawash-v6000");
const V6000_DEVICE = "33147_536171";
const OPTIDOS = `${V6000_DEVICE}.optidos`;

const INTERVALS = { runningMs: 30_000, idleMs: 60_000, unreachableMs: 300_000 };

describe("OptiDos of an AdoraWash V6000", () => {
    let fake: FakeAppliance;
    let t: TestAdapter;
    let manager: ApplianceManager | undefined;

    async function startManager(scenario: string): Promise<ApplianceManager> {
        fake = new FakeAppliance(V6000, scenario);
        await fake.start();
        manager = new ApplianceManager(t.port, {
            appliances: [{ host: fake.host }],
            intervals: INTERVALS,
            retryDelayMs: 0,
        });
        await manager.start();
        return manager;
    }

    function common(id: string): Partial<ioBroker.StateCommon> {
        const obj = t.object(id);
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

    describe("before hh API 1.12 (getCommand)", () => {
        it("shows detergent, dosage and fill level of both trays", async () => {
            await startManager("optidos");
            assert.equal(t.object(OPTIDOS)?.type, "channel");
            assert.equal(t.state(`${OPTIDOS}.detergentA`)?.val, "Colour detergent");
            assert.equal(t.state(`${OPTIDOS}.detergentB`)?.val, "Fabric conditioner");
            assert.equal(t.state(`${OPTIDOS}.dosageA`)?.val, 70);
            assert.equal(t.state(`${OPTIDOS}.dosageB`)?.val, 50);
            assert.equal(t.state(`${OPTIDOS}.levelA`)?.val, "reserve");
            assert.equal(t.state(`${OPTIDOS}.levelB`)?.val, "ok");
            assert.equal(t.state(`${OPTIDOS}.detergentA`)?.ack, true);
            assert.equal(common(`${OPTIDOS}.dosageA`).type, "number");
        });

        it("shows the detergent as a dropdown, the dosage with its range and the level read-only", async () => {
            await startManager("optidos");
            const detergent = common(`${OPTIDOS}.detergentA`);
            assert.equal(detergent.write, true);
            assert.equal(detergent.type, "string");
            assert.equal(detergent.role, "level.setting");
            assert.equal((detergent.states as Record<string, string>)["Woollens detergent"], "Woollens detergent");
            assert.equal(Object.keys(detergent.states as Record<string, string>).length, 10);
            assert.deepEqual(
                [common(`${OPTIDOS}.dosageA`).min, common(`${OPTIDOS}.dosageA`).max],
                [40, 100],
                "a reversed range is sorted",
            );
            assert.equal(common(`${OPTIDOS}.dosageA`).role, "level");
            assert.equal(common(`${OPTIDOS}.dosageA`).write, true);
            assert.equal(common(`${OPTIDOS}.levelA`).write, false);
            assert.equal(common(`${OPTIDOS}.levelA`).type, "string");
            assert.equal((common(`${OPTIDOS}.detergentA`).name as ioBroker.Translated).de, "Waschmittel A");
        });

        it("doesn't ask for getUserSettings", async () => {
            await startManager("optidos");
            assert.ok(!fake.requests.some(r => r.command === "getUserSettings"));
        });
    });

    describe("from hh API 1.12 (getUserSettings)", () => {
        it("shows detergent, dosage and fill level of both trays", async () => {
            await startManager("optidos-hh112");
            assert.equal(t.state(`${OPTIDOS}.detergentA`)?.val, "Woollens detergent");
            assert.equal(t.state(`${OPTIDOS}.detergentB`)?.val, "No detergent");
            assert.equal(t.state(`${OPTIDOS}.dosageA`)?.val, 60);
            assert.equal(t.state(`${OPTIDOS}.dosageB`)?.val, 30);
            assert.equal(t.state(`${OPTIDOS}.levelA`)?.val, "ok");
            assert.equal(t.state(`${OPTIDOS}.levelB`)?.val, "empty");
            assert.deepEqual([common(`${OPTIDOS}.dosageA`).min, common(`${OPTIDOS}.dosageA`).max], [20, 120]);
            assert.ok(
                !fake.requests.some(r => r.command === "getCommand" && r.value === "dosageA"),
                "the old commands aren't read",
            );
        });

        it("sends a dosage with set<command> and acks the value the Appliance reports", async () => {
            const m = await startManager("optidos-hh112");
            const { id, state } = await t.userWrites(`${OPTIDOS}.dosageA`, 80);
            await m.handleStateChange(id, state);
            assert.deepEqual(
                fake.writes.map(w => [w.command, w.value]),
                [["setdosageA", "80"]],
            );
            // the fake doesn't change its getUserSettings answers: the Appliance still reports 60
            assert.equal(t.state(`${OPTIDOS}.dosageA`)?.val, 60);
            assert.equal(t.state(`${OPTIDOS}.dosageA`)?.ack, true);
        });
    });

    describe("without OptiDos", () => {
        it("creates no optidos channel when the requests are refused (recorded AdoraWash V6000)", async () => {
            await startManager("idle");
            assert.ok(t.object(`${V6000_DEVICE}.settings`), "the User settings are read");
            assert.equal(t.object(OPTIDOS), undefined);
            assert.deepEqual(
                t.objectIds().filter(i => i.startsWith(`${OPTIDOS}.`)),
                [],
            );
        });

        it("creates no optidos channel for an AdoraWash V4000 (400.03)", async () => {
            fake = new FakeAppliance(join(__dirname, "../../test/fixtures/adorawash-v4000"), "running");
            await fake.start();
            manager = new ApplianceManager(t.port, {
                appliances: [{ host: fake.host }],
                intervals: INTERVALS,
                retryDelayMs: 0,
            });
            await manager.start();
            assert.ok(t.object("12345_678901.settings"), "the User settings are read");
            assert.equal(t.object("12345_678901.optidos"), undefined);
        });
    });

    describe("changes", () => {
        async function write(m: ApplianceManager, id: string, val: ioBroker.StateValue): Promise<void> {
            const change = await t.userWrites(id, val);
            await m.handleStateChange(change.id, change.state);
        }

        it("sends a dosage and acks the value the Appliance then reports", async () => {
            const m = await startManager("optidos");
            await write(m, `${OPTIDOS}.dosageA`, 55);
            assert.deepEqual(
                fake.writes.map(w => [w.command, w.value]),
                [["setdosageA", "55"]],
            );
            assert.equal(t.state(`${OPTIDOS}.dosageA`)?.val, 55);
            assert.equal(t.state(`${OPTIDOS}.dosageA`)?.ack, true);
        });

        it("sends a detergent by its text", async () => {
            const m = await startManager("optidos");
            await write(m, `${OPTIDOS}.detergentB`, "Woollens detergent");
            assert.deepEqual(
                fake.writes.map(w => [w.command, w.value]),
                [["setdetergentBneutral", "Woollens detergent"]],
            );
            assert.equal(t.state(`${OPTIDOS}.detergentB`)?.val, "Woollens detergent");
            assert.equal(t.state(`${OPTIDOS}.detergentB`)?.ack, true);
        });

        it("doesn't send a dosage out of range or an unknown detergent, and acks the old value", async () => {
            const m = await startManager("optidos");
            await write(m, `${OPTIDOS}.dosageA`, 150);
            await write(m, `${OPTIDOS}.detergentA`, "Soap");
            assert.deepEqual(fake.writes, []);
            assert.equal(t.state(`${OPTIDOS}.dosageA`)?.val, 70);
            assert.equal(t.state(`${OPTIDOS}.dosageA`)?.ack, true);
            assert.equal(t.state(`${OPTIDOS}.detergentA`)?.val, "Colour detergent");
            assert.equal(t.state(`${OPTIDOS}.detergentA`)?.ack, true);
            assert.equal(t.logs.filter(l => l.level === "warn").length, 2);
        });

        it("in Standby acks the old value and logs a warning to switch the Appliance on", async () => {
            const m = await startManager("optidos-standby");
            t.logs.length = 0;
            await write(m, `${OPTIDOS}.dosageB`, 60);
            assert.deepEqual(
                fake.writes.map(w => [w.command, w.value]),
                [["setdosageB", "60"]],
            );
            assert.equal(t.state(`${OPTIDOS}.dosageB`)?.val, 50);
            assert.equal(t.state(`${OPTIDOS}.dosageB`)?.ack, true);
            const warnings = t.logs.filter(l => l.level !== "debug");
            assert.equal(warnings.length, 1);
            assert.match(warnings[0].message, /dosage of OptiDos tray B/);
            assert.match(warnings[0].message, /switch the appliance on/);
        });

        it("doesn't send a fill level, and acks it", async () => {
            const m = await startManager("optidos");
            await write(m, `${OPTIDOS}.levelA`, "full");
            assert.deepEqual(fake.writes, []);
            assert.equal(t.state(`${OPTIDOS}.levelA`)?.val, "reserve");
            assert.equal(t.state(`${OPTIDOS}.levelA`)?.ack, true);
        });
    });
});
