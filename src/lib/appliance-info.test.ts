import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { createTestAdapter, type TestAdapter } from "../../test/lib/test-adapter.ts";
import { ApplianceManager } from "./appliance-manager.ts";

const FIXTURES = join(__dirname, "../../test/fixtures");
const DEVICE = "12345_678901";

const INTERVALS = { runningMs: 30_000, idleMs: 60_000, unreachableMs: 300_000 };

describe("ApplianceManager: Eco info, notifications, cloud, V-ZUG-Home mode and errors", () => {
    let fake: FakeAppliance;
    let t: TestAdapter;
    let manager: ApplianceManager | undefined;

    async function start(appliance: string, scenario: string): Promise<ApplianceManager> {
        fake = new FakeAppliance(join(FIXTURES, appliance), scenario);
        await fake.start();
        manager = new ApplianceManager(t.port, {
            appliances: [{ host: fake.host }],
            intervals: INTERVALS,
            retryDelayMs: 0,
        });
        await manager.start();
        return manager;
    }

    async function pressRefresh(m: ApplianceManager): Promise<void> {
        const { id, state } = await t.userWrites(`${DEVICE}.info.refresh`, true);
        await m.handleStateChange(id, state);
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

    describe("Eco info", () => {
        it("shows water and energy of the washer as numbers with units", async () => {
            await start("adorawash-v4000", "running");
            assert.equal(t.object(`${DEVICE}.eco`)?.type, "channel");
            const expected: Record<string, [number, string]> = {
                waterTotal: [3880.4, "l"],
                waterAverage: [65.2, "l"],
                waterProgram: [70.8, "l"],
                energyTotal: [48.9, "kWh"],
                energyAverage: [0.8, "kWh"],
                energyProgram: [0.9, "kWh"],
            };
            for (const [id, [val, unit]] of Object.entries(expected)) {
                assert.equal(value(`eco.${id}`), val, id);
                assert.equal(t.state(`${DEVICE}.eco.${id}`)?.ack, true, id);
                const c = common(`eco.${id}`);
                assert.equal(c.type, "number", id);
                assert.equal(c.unit, unit, id);
                assert.equal(c.read, true, id);
                assert.equal(c.write, false, id);
            }
            assert.equal(common("eco.energyTotal").role, "value.energy.consumed");
            assert.equal(common("eco.energyProgram").role, "value.energy.consumed");
            assert.equal(common("eco.energyAverage").role, "value.energy");
            assert.equal(common("eco.waterTotal").role, "value");
            assert.equal((common("eco.waterTotal").name as Record<string, string>).en, "Water total");
        });

        it("creates no last month and last year values when the Appliance doesn't report them", async () => {
            await start("adorawash-v4000", "running");
            assert.equal(t.object(`${DEVICE}.eco.energyLastMonth`), undefined);
            assert.equal(t.object(`${DEVICE}.eco.energyLastYear`), undefined);
        });

        it("updates the totals when the washer goes from finished to idle", async () => {
            const m = await start("adorawash-v4000", "finished");
            assert.equal(value("eco.waterTotal"), 3880.4);
            fake.setScenario("idle");
            await pressRefresh(m);
            assert.equal(value("eco.waterTotal"), 3951.2);
            assert.equal(value("eco.waterAverage"), 65.5);
            assert.equal(value("eco.energyTotal"), 49.7);
        });

        it("keeps the last values when the Appliance answers only zeros", async () => {
            const m = await start("adorawash-v4000", "running");
            fake.setScenario("eco-zero");
            await pressRefresh(m);
            assert.equal(value("eco.waterTotal"), 3880.4);
            assert.equal(value("eco.energyTotal"), 48.9);
        });

        it("shows last month and last year where the Appliance reports them", async () => {
            await start("adorawash-v4000", "eco-months");
            assert.equal(value("eco.energyLastMonth"), 20.284);
            assert.equal(value("eco.energyLastYear"), 192.178);
            assert.equal(common("eco.energyLastMonth").unit, "kWh");
            assert.equal(common("eco.energyLastYear").role, "value.energy.consumed");
        });
    });

    describe("notifications", () => {
        it("shows the last push notification and its time", async () => {
            const m = await start("adorawash-v4000", "running");
            assert.equal(value("info.lastNotification"), "Update erfolgreich");
            assert.equal(value("info.lastNotificationTime"), Date.parse("2026-10-03T07:24:56Z"));
            fake.setScenario("idle");
            await pressRefresh(m);
            assert.equal(
                value("info.lastNotification"),
                "Programm 40°C Buntwäsche beendet – Energie: 0,9kWh, Wasser: 70ℓ",
            );
            assert.equal(value("info.lastNotificationTime"), Date.parse("2026-12-30T16:28:57Z"));
            assert.equal(common("info.lastNotification").role, "text");
            assert.equal(common("info.lastNotificationTime").role, "date");
            assert.equal(common("info.lastNotificationTime").type, "number");
        });
    });

    describe("cloud and V-ZUG-Home mode", () => {
        it("shows the cloud status", async () => {
            await start("adorawash-v4000", "running");
            assert.equal(value("info.cloudStatus"), "connected");
            assert.equal(common("info.cloudStatus").type, "string");
            assert.equal(common("info.cloudStatus").write, false);
        });

        it("shows the V-ZUG-Home mode with its states", async () => {
            await start("adorawash-v4000", "running");
            assert.equal(value("info.vzugHomeMode"), 2);
            const c = common("info.vzugHomeMode");
            assert.equal(c.type, "number");
            assert.equal(c.write, false);
            assert.deepEqual(c.states, { 0: "Off", 1: "Display only", 2: "Operate and display" });
        });
    });

    describe("errors", () => {
        it("shows no problem without display errors", async () => {
            await start("adorawash-v4000", "running");
            assert.equal(value("info.problem"), false);
            assert.equal(value("info.errors"), "");
            assert.equal(common("info.problem").role, "indicator.error");
            assert.equal(common("info.problem").type, "boolean");
        });

        it("sets the problem indicator and lists the errors shown on the display", async () => {
            const m = await start("adorawash-v4000", "running");
            fake.setScenario("display-errors");
            await pressRefresh(m);
            assert.equal(value("info.problem"), true);
            assert.equal(value("info.errors"), "E12, E36");
            fake.setScenario("running");
            await pressRefresh(m);
            assert.equal(value("info.problem"), false);
            assert.equal(value("info.errors"), "");
        });
    });

    it("stays reachable when an Appliance doesn't know these commands", async () => {
        await start("adorawash-v4000", "no-extras");
        assert.equal(value("info.reachable"), true);
        assert.equal(value("status.state"), "running");
        assert.equal(t.object(`${DEVICE}.eco`), undefined);
    });
});
