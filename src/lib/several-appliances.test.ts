import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { createTestAdapter, waitFor, type TestAdapter } from "../../test/lib/test-adapter.ts";
import { ApplianceManager } from "./appliance-manager.ts";

const V4000 = join(__dirname, "../../test/fixtures/adorawash-v4000");
/** Device of the fake in the `running` scenario (and those extending it). */
const FIRST = "12345_678901";
/** Device of the fake in the `second-idle` scenario: a second AdoraWash V4000 with another serial number. */
const SECOND = "12345_678902";

const INTERVALS = { runningMs: 30_000, idleMs: 60_000, unreachableMs: 300_000 };

describe("ApplianceManager with several Appliances", () => {
    let first: FakeAppliance;
    let second: FakeAppliance;
    let t: TestAdapter;
    let manager: ApplianceManager | undefined;

    async function startManager(hosts = [first.host, second.host]): Promise<ApplianceManager> {
        manager = new ApplianceManager(t.port, {
            appliances: hosts.map(host => ({ host })),
            intervals: INTERVALS,
            retryDelayMs: 0,
        });
        await manager.start();
        return manager;
    }

    /**
     * Restarts the adapter: stops the manager and starts a new one on the same objects and states.
     *
     * @param hosts - The hosts in the table after the restart
     */
    async function restartManager(hosts: string[]): Promise<void> {
        manager?.stop();
        await startManager(hosts);
    }

    /** Runs every scheduled poll and waits until each sync scheduled its next one. */
    async function runScheduledPolls(): Promise<void> {
        const count = t.pendingTimers().length;
        assert.ok(count > 0, "polls are scheduled");
        t.fireTimers();
        await waitFor(() => t.pendingTimers().length === count, "the next polls are scheduled");
    }

    function value(id: string): ioBroker.StateValue | undefined {
        return t.state(id)?.val;
    }

    beforeEach(async () => {
        first = new FakeAppliance(V4000, "running");
        second = new FakeAppliance(V4000, "second-idle");
        await first.start();
        await second.start();
        t = createTestAdapter();
    });

    afterEach(async () => {
        manager?.stop();
        manager = undefined;
        await first.stop();
        await second.stop();
    });

    it("creates one device per Appliance and updates them independently", async () => {
        await startManager();
        assert.equal(t.object(FIRST)?.type, "device");
        assert.equal(t.object(SECOND)?.type, "device");
        assert.equal(value(`${FIRST}.status.state`), "running");
        assert.equal(value(`${SECOND}.status.state`), "idle");
        assert.equal(value(`${SECOND}.info.serial`), "12345 678902");
        assert.deepEqual(t.pendingTimers().sort(), [INTERVALS.runningMs, INTERVALS.idleMs]);

        first.setScenario("finished");
        await runScheduledPolls();
        assert.equal(value(`${FIRST}.status.state`), "finished");
        assert.equal(value(`${SECOND}.status.state`), "idle");
        assert.equal(value("info.connection"), true);
    });

    it("keeps the other Appliance updating while one is unreachable, and reconnects", async () => {
        await startManager();
        await second.stop();
        await runScheduledPolls();
        assert.equal(value(`${SECOND}.info.reachable`), false);
        assert.equal(value(`${FIRST}.info.reachable`), true);
        assert.equal(value("info.connection"), false);
        assert.equal(value(`${SECOND}.status.state`), "idle", "the unreachable Appliance keeps its last values");

        first.setScenario("finished");
        await runScheduledPolls();
        assert.equal(value(`${FIRST}.status.state`), "finished");

        await second.start();
        await runScheduledPolls();
        assert.equal(value(`${SECOND}.info.reachable`), true);
        assert.equal(value(`${FIRST}.info.reachable`), true);
        assert.equal(value("info.connection"), true);
    });

    it("logs an unreachable Appliance once and its recovery once", async () => {
        await startManager();
        await second.stop();
        await runScheduledPolls();
        await runScheduledPolls();
        await runScheduledPolls();
        await second.start();
        await runScheduledPolls();
        await runScheduledPolls();
        const lines = (text: string): string[] =>
            t.logs.filter(l => l.level !== "debug" && l.message.includes(text)).map(l => l.message);
        assert.equal(lines(`at ${second.host} is not reachable`).length, 1);
        const connected = lines(`at ${second.host}`).filter(m => m.startsWith("Connected"));
        assert.equal(connected.length, 2, "connected at start and after the recovery");
        assert.equal(t.logs.find(l => l.message === connected[1])?.level, "info");
    });

    describe("when a row is removed from the table", () => {
        it("deletes that Appliance's device and everything below it at start", async () => {
            await startManager();
            assert.ok(t.objectIds().some(id => id.startsWith(`${SECOND}.status.`)));
            await restartManager([first.host]);
            assert.deepEqual(
                t.objectIds().filter(id => id === SECOND || id.startsWith(`${SECOND}.`)),
                [],
            );
            assert.equal(t.state(`${SECOND}.status.state`), undefined);
            assert.equal(t.object(FIRST)?.type, "device");
            assert.equal(value(`${FIRST}.status.state`), "running");
            assert.equal(value("info.connection"), true);
        });

        it("deletes the device also when no Appliance is configured any more", async () => {
            await startManager();
            await restartManager([]);
            assert.equal(t.object(FIRST), undefined);
            assert.equal(t.object(SECOND), undefined);
            assert.equal(t.object(`${FIRST}.info.serial`), undefined);
        });

        it("keeps the device of a configured Appliance that is unreachable at start", async () => {
            await startManager();
            await second.stop();
            await restartManager([first.host, second.host]);
            assert.equal(t.object(SECOND)?.type, "device");
            assert.equal(value(`${SECOND}.status.state`), "idle");
            assert.equal(value(`${SECOND}.info.reachable`), false);
            assert.equal(value("info.connection"), false);
        });

        it("deletes the old device when another Appliance answers at the same address", async () => {
            await startManager([second.host]);
            // the Appliance at this address was replaced by one with another serial number
            second.setScenario("running");
            await restartManager([second.host]);
            assert.equal(t.object(SECOND), undefined);
            assert.equal(t.object(FIRST)?.native.host, second.host);
        });

        it("keeps the device of an Appliance whose address changed", async () => {
            await startManager();
            const moved = new FakeAppliance(V4000, "second-idle");
            await moved.start();
            try {
                await second.stop();
                await restartManager([first.host, moved.host]);
                assert.equal(t.object(SECOND)?.type, "device");
                assert.equal(t.object(SECOND)?.native.host, moved.host);
                assert.equal(value(`${SECOND}.info.reachable`), true);
            } finally {
                manager?.stop();
                await moved.stop();
            }
        });
    });
});
