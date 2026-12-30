import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { createTestAdapter, type TestAdapter } from "../../test/lib/test-adapter.ts";
import { ApplianceManager } from "./appliance-manager.ts";
import { programControlAllowed } from "./hob.ts";

const HOB = join(__dirname, "../../test/fixtures/hass-vzug/cooktop-v4000");
const DEVICE = "41071_000456";
const INTERVALS = { runningMs: 30_000, idleMs: 60_000, unreachableMs: 300_000 };

describe("ApplianceManager with a CookTop V4000 (hob)", () => {
    let fake: FakeAppliance;
    let t: TestAdapter;
    let manager: ApplianceManager | undefined;

    async function start(scenario = "default"): Promise<ApplianceManager> {
        fake = new FakeAppliance(HOB, scenario);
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

    it("shows the power level and pan detection of each cooking Zone", async () => {
        await start();
        assert.equal(value("zones.1.level"), 7.5);
        assert.equal(value("zones.1.panDetected"), true);
        assert.equal(value("zones.2.level"), 0);
        assert.equal(value("zones.2.panDetected"), false);
    });

    it("names the cooking Zones with the letters of the hob and makes their states read-only", async () => {
        await start();
        assert.equal((t.object(`${DEVICE}.zones.1`)?.common.name as ioBroker.Translated).en, "Cooking zone A");
        assert.equal((t.object(`${DEVICE}.zones.2`)?.common.name as ioBroker.Translated).de, "Kochzone B");
        assert.equal(common("zones.1.level").type, "number");
        assert.equal(common("zones.1.level").write, false);
        assert.equal(common("zones.1.panDetected").type, "boolean");
        assert.equal(common("zones.1.panDetected").write, false);
    });

    it("follows the hob when a Zone is switched off and the pan removed", async () => {
        const m = await start();
        fake.setScenario("off");
        const { id, state } = await t.userWrites(`${DEVICE}.info.refresh`, true);
        await m.handleStateChange(id, state);
        assert.equal(value("zones.1.level"), 0);
        assert.equal(value("zones.1.panDetected"), false);
    });

    it("sends nothing when a user changes a hob state and acks the real value", async () => {
        const m = await start();
        const { id, state } = await t.userWrites(`${DEVICE}.zones.1.level`, 3);
        await m.handleStateChange(id, state);
        assert.deepEqual(fake.writes, []);
        assert.equal(t.state(`${DEVICE}.zones.1.level`)?.val, 7.5);
        assert.equal(t.state(`${DEVICE}.zones.1.level`)?.ack, true);
    });

    it("gives a hob no program controls, start or stop buttons", async () => {
        await start();
        const ids = t.objectIds().filter(id => id.startsWith(`${DEVICE}.`));
        assert.ok(ids.includes(`${DEVICE}.zones.1.level`));
        const programControls = ids.filter(id => id.startsWith(`${DEVICE}.program`) || /\.(start|stop|send)$/.test(id));
        assert.deepEqual(programControls, []);
    });
});

describe("programControlAllowed", () => {
    it("allows program controls for dishwashers, ovens and fridges, never for hobs", () => {
        assert.equal(programControlAllowed("GS"), true);
        assert.equal(programControlAllowed("ST"), true);
        assert.equal(programControlAllowed("KS"), true);
        assert.equal(programControlAllowed("GK"), false);
    });
});
