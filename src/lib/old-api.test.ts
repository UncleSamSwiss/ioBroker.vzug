import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { createTestAdapter, type TestAdapter } from "../../test/lib/test-adapter.ts";
import { ApplianceManager } from "./appliance-manager.ts";

const FIXTURES = join(__dirname, "../../test/fixtures/hass-vzug");
const INTERVALS = { runningMs: 30_000, idleMs: 60_000, unreachableMs: 300_000 };

/**
 * Appliances with an old hh API (no `getDeviceInfo`, `getProgram`, `getZHMode`): the Adora SLQ washer and the
 * Adora TSLQ WP dryer of the Home Assistant integration.
 */
describe("Appliances without getDeviceInfo (old hh API)", () => {
    let fake: FakeAppliance;
    let t: TestAdapter;
    let manager: ApplianceManager;

    async function start(appliance: string): Promise<void> {
        fake = new FakeAppliance(join(FIXTURES, appliance), "idle");
        await fake.start();
        t = createTestAdapter();
        manager = new ApplianceManager(t.port, {
            appliances: [{ host: fake.host }],
            intervals: INTERVALS,
            retryDelayMs: 0,
        });
        await manager.start();
    }

    function value(id: string): ioBroker.StateValue | undefined {
        return t.state(id)?.val;
    }

    afterEach(async () => {
        manager.stop();
        await fake.stop();
    });

    it("identifies the Adora SLQ washer by the serial of ai getDeviceStatus and its model description", async () => {
        await start("adora-slq");
        const device = "33493_832315";
        assert.equal(t.object(device)?.common.name, "Adora SLQ Emulator");
        assert.equal(value(`${device}.info.serial`), "33493 832315");
        assert.equal(value(`${device}.info.model`), "Adora SLQ Emulator");
        assert.equal(value(`${device}.info.type`), "");
        assert.equal(value(`${device}.info.reachable`), true);
        assert.equal(value(`${device}.status.state`), "idle");
        assert.equal(value(`${device}.settings.settings.spinningXat`), "1200");
        assert.equal(value(`${device}.firmware.hhgVersion`), "W4215911");
    });

    it("gives the Adora TSLQ WP dryer its status and User settings, but no program controls", async () => {
        await start("adora-tslq-wp");
        const device = "61358_902645";
        assert.equal(value(`${device}.info.model`), "Adora TSLQ WP Emulator");
        assert.equal(value(`${device}.info.reachable`), true);
        assert.equal(value(`${device}.status.state`), "idle");
        assert.ok(t.object(`${device}.settings.UserXsettings.LevelXofXdryness`));
        const ids = t.objectIds();
        for (const part of ["program", "zones", "optidos", "status.addWash", "status.hygiene"]) {
            assert.ok(!ids.some(id => id.startsWith(`${device}.${part}`)), `no ${part}`);
        }
        assert.deepEqual(fake.writes, []);
    });
});
