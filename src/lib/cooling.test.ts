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
