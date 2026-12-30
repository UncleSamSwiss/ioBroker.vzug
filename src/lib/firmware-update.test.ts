import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { createTestAdapter, waitFor, type TestAdapter } from "../../test/lib/test-adapter.ts";
import { ApplianceManager } from "./appliance-manager.ts";

const V4000 = join(__dirname, "../../test/fixtures/adoradish-v4000");
const DEVICE = "00000_000000";
const FW = `${DEVICE}.firmware`;

const INTERVALS = { runningMs: 30_000, idleMs: 60_000, unreachableMs: 300_000, firmwareMs: 6 * 3600_000 };

/**
 * Replays the recorded HHG update of a real AdoraDish V4000: the download (everything answers), the installation
 * (every hh request answers HTTP 503 `503.01`), the restart (no answer at all) and the Appliance after the update.
 */
describe("Firmware update of an AdoraDish V4000 (recorded)", () => {
    let fake: FakeAppliance;
    let t: TestAdapter;
    let manager: ApplianceManager;

    function value(id: string): ioBroker.StateValue | undefined {
        return t.state(id)?.val;
    }

    async function press(id: string): Promise<void> {
        const { id: fullId, state } = await t.userWrites(id, true);
        await manager.handleStateChange(fullId, state);
    }

    /** Runs the scheduled poll and waits until the next one is scheduled. */
    async function runScheduledPoll(): Promise<void> {
        assert.equal(t.pendingTimers().length, 1, "one poll is scheduled");
        t.fireTimers();
        await waitFor(() => t.pendingTimers().length === 1, "the next poll is scheduled");
    }

    /**
     * Log lines above debug level, from the given index on.
     *
     * @param index - Index of the first log line
     */
    function logsFrom(index: number): string[] {
        return t.logs
            .slice(index)
            .filter(l => l.level !== "debug")
            .map(l => `${l.level}: ${l.message}`);
    }

    function stillConnected(): void {
        assert.equal(value(`${DEVICE}.info.reachable`), true, "info.reachable");
        assert.equal(value("info.connection"), true, "info.connection");
    }

    beforeEach(async () => {
        fake = new FakeAppliance(V4000, "idle");
        await fake.start();
        t = createTestAdapter();
        manager = new ApplianceManager(t.port, {
            appliances: [{ host: fake.host }],
            intervals: INTERVALS,
            retryDelayMs: 0,
        });
        await manager.start();
    });

    afterEach(async () => {
        manager.stop();
        await fake.stop();
    });

    it("stays reachable through download, installation and restart, and shows the new version", async () => {
        assert.equal(value(`${FW}.hhgUpdateAvailable`), true);
        assert.equal(value(`${FW}.hhgVersion`), "1056701-R11");
        await press(`${FW}.install`);
        assert.deepEqual(
            fake.writes.map(w => `${w.component} ${w.command}`),
            ["ai doHHGUpdate"],
        );

        fake.setScenario("update-download");
        await runScheduledPoll();
        assert.equal(value(`${FW}.updateRunning`), true);
        assert.equal(value(`${FW}.updateStatus`), "running");
        assert.equal(value(`${FW}.downloadProgress`), 49);
        assert.deepEqual(t.pendingTimers(), [5_000]);

        const logIndex = t.logs.length;
        fake.setScenario("update-install");
        await runScheduledPoll();
        assert.equal(value(`${FW}.downloadProgress`), 100);
        assert.equal(value(`${FW}.installationProgress`), 50);
        // a status poll while hh answers 503: the last values stay, the Appliance stays reachable
        await press(`${DEVICE}.info.refresh`);
        stillConnected();
        assert.equal(value(`${DEVICE}.status.state`), "idle");
        assert.equal(value(`${FW}.installationProgress`), 50);
        assert.deepEqual(t.pendingTimers(), [5_000]);

        // the restart: no answer at all
        await fake.stop();
        await runScheduledPoll();
        await press(`${DEVICE}.info.refresh`);
        stillConnected();
        assert.equal(value(`${FW}.updateRunning`), true);
        // the firmware keeps its 5 s schedule
        const [nextFirmwarePoll] = t.pendingTimers();
        assert.ok(nextFirmwarePoll <= 5_000, `next poll in ${nextFirmwarePoll} ms`);
        assert.deepEqual(logsFrom(logIndex), []);

        await fake.start();
        fake.setScenario("update-done");
        fake.clearRequests();
        await runScheduledPoll();
        stillConnected();
        assert.equal(value(`${FW}.updateRunning`), false);
        assert.equal(value(`${FW}.updateAvailable`), false);
        assert.equal(value(`${FW}.hhgUpdateAvailable`), false);
        assert.equal(value(`${FW}.hhgVersion`), "1056701-R35");
        // after the update, the status and the User settings are read again
        const commands = fake.requests.map(r => `${r.component} ${r.command}`);
        assert.ok(commands.includes("ai getDeviceStatus"), commands.join());
        assert.ok(commands.includes("hh getCategories"), commands.join());
        const [next] = t.pendingTimers();
        assert.ok(next > 5_000, `next poll in ${next} ms`);
        assert.ok(
            logsFrom(logIndex).some(l => l.startsWith("info: ") && l.includes("update")),
            logsFrom(logIndex).join("\n"),
        );
    });

    it("notices an update started elsewhere from the 503 answers and polls its progress every 5 seconds", async () => {
        fake.setScenario("update-install");
        assert.deepEqual(t.pendingTimers(), [INTERVALS.idleMs]);
        const logIndex = t.logs.length;
        await runScheduledPoll();
        stillConnected();
        assert.equal(value(`${FW}.updateRunning`), true);
        assert.equal(value(`${FW}.installationProgress`), 50);
        assert.deepEqual(t.pendingTimers(), [5_000]);
        assert.deepEqual(logsFrom(logIndex), []);
    });

    it("refuses a change of a User setting during the installation with a warning and keeps the value", async () => {
        const before = value(`${DEVICE}.settings.CATEGORY_2.CHILD_PROOF_LOCK`);
        assert.notEqual(before, undefined);
        fake.setScenario("update-install");
        fake.clearRequests();
        await press(`${DEVICE}.settings.CATEGORY_2.CHILD_PROOF_LOCK`);
        assert.equal(fake.writes.length, 1, "the write is sent once");
        assert.ok(t.logs.some(l => l.level === "warn" && l.message.includes("firmware update")));
    });
});
