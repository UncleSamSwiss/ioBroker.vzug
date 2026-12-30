import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { createTestAdapter, waitFor, type TestAdapter } from "../../test/lib/test-adapter.ts";
import { ApplianceManager } from "./appliance-manager.ts";
import { firmwareStateValues, parseUpdateStatus } from "./firmware.ts";

const V4000 = join(__dirname, "../../test/fixtures/adorawash-v4000");
const DEVICE = "12345_678901";
const FW = `${DEVICE}.firmware`;

const INTERVALS = { runningMs: 30_000, idleMs: 60_000, unreachableMs: 300_000, firmwareMs: 6 * 3600_000 };

describe("Firmware of an AdoraWash V4000", () => {
    let fake: FakeAppliance;
    let t: TestAdapter;
    let manager: ApplianceManager | undefined;

    async function startManager(): Promise<ApplianceManager> {
        manager = new ApplianceManager(t.port, {
            appliances: [{ host: fake.host }],
            intervals: INTERVALS,
            retryDelayMs: 0,
        });
        await manager.start();
        return manager;
    }

    /**
     * Presses a button of `firmware.*` like a user and waits until the command is handled.
     *
     * @param m - The manager under test
     * @param button - `check` or `install`
     */
    async function press(m: ApplianceManager, button: string): Promise<void> {
        const { id, state } = await t.userWrites(`${FW}.${button}`, true);
        await m.handleStateChange(id, state);
    }

    function value(id: string): ioBroker.StateValue | undefined {
        return t.state(id)?.val;
    }

    function common(id: string): Partial<ioBroker.StateCommon> {
        const obj = t.object(id);
        assert.ok(obj, `object ${id} exists`);
        return obj.common as Partial<ioBroker.StateCommon>;
    }

    beforeEach(async () => {
        fake = new FakeAppliance(V4000, "running");
        await fake.start();
        t = createTestAdapter();
    });

    afterEach(async () => {
        manager?.stop();
        manager = undefined;
        await fake.stop();
    });

    it("shows the installed versions and that no update is available", async () => {
        await startManager();
        assert.equal(t.object(FW)?.type, "channel");
        assert.equal(value(`${FW}.aiVersion`), "1052633-R20");
        assert.equal(value(`${FW}.hhgVersion`), "1032589-R18");
        assert.equal(value(`${FW}.updateAvailable`), false);
        assert.equal(value(`${FW}.aiUpdateAvailable`), false);
        assert.equal(value(`${FW}.hhgUpdateAvailable`), false);
        assert.equal(value(`${FW}.updatePossible`), false);
        assert.equal(value(`${FW}.updateRunning`), false);
        assert.equal(value(`${FW}.updateStatus`), "idle");
        assert.equal(value(`${FW}.downloadProgress`), 0);
        assert.equal(value(`${FW}.installationProgress`), 0);
        assert.equal(common(`${FW}.aiVersion`).role, "info.firmware");
        assert.equal(common(`${FW}.downloadProgress`).unit, "%");
        assert.equal(common(`${FW}.updateAvailable`).write, false);
    });

    it("sends checkUpdate when the check button is pressed, acks it and reads the new update status", async () => {
        const m = await startManager();
        fake.setScenario("update-available");
        fake.clearRequests();
        await press(m, "check");
        assert.deepEqual(
            fake.writes.map(w => `${w.component} ${w.command}`),
            ["ai checkUpdate"],
        );
        assert.equal(t.state(`${FW}.check`)?.ack, true);
        assert.equal(value(`${FW}.updateAvailable`), true);
        assert.equal(value(`${FW}.hhgUpdateAvailable`), true);
        assert.equal(value(`${FW}.aiUpdateAvailable`), false);
        assert.equal(value(`${FW}.updatePossible`), true);
    });

    it("refuses to install with a warning while the update isn't possible", async () => {
        fake.setScenario("update-blocked");
        const m = await startManager();
        assert.equal(value(`${FW}.updateAvailable`), true);
        assert.equal(value(`${FW}.updatePossible`), false);
        fake.clearRequests();
        await press(m, "install");
        assert.deepEqual(fake.writes, []);
        assert.equal(t.state(`${FW}.install`)?.ack, true);
        assert.ok(t.logs.some(l => l.level === "warn" && l.message.includes("can't be installed now")));
    });

    it("installs the available update when it is possible", async () => {
        fake.setScenario("update-available");
        const m = await startManager();
        fake.clearRequests();
        await press(m, "install");
        assert.deepEqual(
            fake.writes.map(w => `${w.component} ${w.command}`),
            ["ai doHHGUpdate"],
        );
        assert.equal(t.state(`${FW}.install`)?.ack, true);
    });

    it("sends nothing and warns when there is no update to install", async () => {
        fake.setScenario("idle");
        const m = await startManager();
        fake.clearRequests();
        await press(m, "install");
        assert.deepEqual(fake.writes, []);
        assert.ok(t.logs.some(l => l.level === "warn" && l.message.includes("no firmware update")));
    });

    describe("polling", () => {
        /** Runs the scheduled poll and waits until the next one is scheduled. */
        async function runScheduledPoll(): Promise<void> {
            assert.equal(t.pendingTimers().length, 1, "one poll is scheduled");
            t.fireTimers();
            await waitFor(() => t.pendingTimers().length === 1, "the next poll is scheduled");
        }

        it("polls the progress every 5 seconds while an update runs, without the status", async () => {
            fake.setScenario("updating");
            await startManager();
            assert.equal(value(`${FW}.updateRunning`), true);
            assert.equal(value(`${FW}.updateStatus`), "downloading");
            assert.equal(value(`${FW}.downloadProgress`), 40);
            assert.deepEqual(t.pendingTimers(), [5_000]);
            fake.clearRequests();
            await runScheduledPoll();
            const commands = fake.requests.map(r => `${r.component} ${r.command}`);
            assert.ok(commands.includes("ai getUpdateStatus"), commands.join());
            assert.ok(!commands.includes("ai getDeviceStatus"), commands.join());
            assert.deepEqual(t.pendingTimers(), [5_000]);
        });

        it("settles back to the regular intervals when the update is done", async () => {
            fake.setScenario("updating");
            await startManager();
            fake.setScenario("idle");
            await runScheduledPoll();
            assert.equal(value(`${FW}.updateRunning`), false);
            assert.equal(value(`${FW}.updateAvailable`), false);
            // The status poll keeps its own schedule (idle interval from the first poll)
            const [next] = t.pendingTimers();
            assert.ok(next > INTERVALS.idleMs - 2_000 && next <= INTERVALS.idleMs, `next poll in ${next} ms`);
        });

        it("polls every minute after an install while the update is still pending", async () => {
            fake.setScenario("update-available");
            manager = new ApplianceManager(t.port, {
                appliances: [{ host: fake.host }],
                intervals: { ...INTERVALS, idleMs: 120_000 },
                retryDelayMs: 0,
            });
            await manager.start();
            assert.deepEqual(t.pendingTimers(), [120_000]);
            await press(manager, "install");
            assert.deepEqual(t.pendingTimers(), [60_000]);
        });

        it("reads the firmware on its own interval, not on every status poll", async () => {
            fake.setScenario("idle");
            await startManager();
            fake.clearRequests();
            await runScheduledPoll();
            await runScheduledPoll();
            assert.ok(fake.requests.some(r => r.command === "getDeviceStatus" && r.component === "ai"));
            assert.equal(fake.requests.filter(r => r.command === "getUpdateStatus").length, 0);
        });

        it("reads the firmware when the refresh button is pressed", async () => {
            const m = await startManager();
            fake.setScenario("update-available");
            const { id, state } = await t.userWrites(`${DEVICE}.info.refresh`, true);
            await m.handleStateChange(id, state);
            assert.equal(value(`${FW}.updateAvailable`), true);
        });
    });
});

describe("parseUpdateStatus", () => {
    it("takes the progress from the top level when no component reports itself as running", () => {
        const values = firmwareStateValues(
            parseUpdateStatus({
                status: "running",
                progress: { download: 100, installation: 30 },
                isHHGUpdateAvailable: true,
                components: [
                    { name: "HHG", running: false, available: true, progress: { download: 0, installation: 0 } },
                ],
            }),
        );
        assert.equal(values.updateRunning, true);
        assert.equal(values.downloadProgress, 100);
        assert.equal(values.installationProgress, 30);
    });

    it("reads the answer after a real update (isSynced false) as idle without an update", () => {
        const values = firmwareStateValues(
            parseUpdateStatus({
                status: "idle",
                isAIUpdateAvailable: false,
                isHHGUpdateAvailable: false,
                isSynced: false,
                components: [
                    { name: "HHG", running: false, available: false, progress: { download: 0, installation: 0 } },
                ],
            }),
        );
        assert.equal(values.updateRunning, false);
        assert.equal(values.updateAvailable, false);
        assert.equal(values.downloadProgress, 0);
    });
});
