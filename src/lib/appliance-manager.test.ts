import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { createTestAdapter, waitFor, type TestAdapter } from "../../test/lib/test-adapter.ts";
import { ApplianceManager, type ManagerOptions } from "./appliance-manager.ts";

const V4000 = join(__dirname, "../../test/fixtures/adorawash-v4000");
const DEVICE = "12345_678901";

const INTERVALS = { runningMs: 30_000, idleMs: 60_000, unreachableMs: 300_000 };

describe("ApplianceManager with an AdoraWash V4000", () => {
    let fake: FakeAppliance;
    let t: TestAdapter;
    let manager: ApplianceManager | undefined;

    async function startManager(options: Partial<ManagerOptions> = {}): Promise<ApplianceManager> {
        manager = new ApplianceManager(t.port, {
            appliances: [{ host: fake.host }],
            intervals: INTERVALS,
            retryDelayMs: 0,
            ...options,
        });
        await manager.start();
        return manager;
    }

    /**
     * Presses the refresh button like a user and waits until the poll it triggers is done.
     *
     * @param m - The manager under test
     */
    async function pressRefresh(m: ApplianceManager): Promise<void> {
        const { id, state } = await t.userWrites(`${DEVICE}.info.refresh`, true);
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

    describe("in the running scenario", () => {
        beforeEach(async () => {
            await startManager();
        });

        it("creates the device named by its model", () => {
            const device = t.object(DEVICE);
            assert.ok(device);
            assert.equal(device.type, "device");
            assert.equal(device.common.name, "AdoraWash V4000");
            assert.equal(t.object(`${DEVICE}.info`)?.type, "channel");
            assert.equal(t.object(`${DEVICE}.status`)?.type, "channel");
        });

        it("gives durations a role that admin doesn't show as a date", () => {
            assert.equal(t.object(`${DEVICE}.status.remaining`)?.common.role, "value.interval");
            // admin formats roles matching this as a date (value.timer matches it too)
            const asDate = /^value\.time|^date/;
            const durationUnits = ["ms", "s", "min", "h", "d"];
            for (const id of t.objectIds()) {
                const common = t.object(id)?.common as Partial<ioBroker.StateCommon> | undefined;
                if (common?.unit && durationUnits.includes(common.unit)) {
                    assert.ok(!asDate.test(common.role ?? ""), `${id} (${common.role}) is shown as a date`);
                }
            }
        });

        it("shows the device as connected from info.reachable", () => {
            const common = t.object(DEVICE)?.common as ioBroker.DeviceCommon | undefined;
            assert.deepEqual(common?.statusStates, { onlineId: `${t.port.namespace}.${DEVICE}.info.reachable` });
        });

        it("shows the Appliance information", () => {
            assert.equal(value(`${DEVICE}.info.model`), "AdoraWash V4000");
            assert.equal(value(`${DEVICE}.info.type`), "WA");
            assert.equal(value(`${DEVICE}.info.serial`), "12345 678901");
            assert.equal(value(`${DEVICE}.info.articleNumber`), "1104200001");
            assert.equal(value(`${DEVICE}.info.reachable`), true);
            assert.equal(value(`${DEVICE}.info.unreachable`), false);
        });

        it("defines the information states with roles, types and read/write flags", () => {
            for (const id of ["model", "type", "serial", "articleNumber"]) {
                assert.equal(common(`${DEVICE}.info.${id}`).type, "string", id);
                assert.equal(common(`${DEVICE}.info.${id}`).write, false, id);
                assert.equal(common(`${DEVICE}.info.${id}`).read, true, id);
            }
            assert.equal(common(`${DEVICE}.info.model`).role, "info.model");
            assert.equal(common(`${DEVICE}.info.serial`).role, "info.serial");
            assert.equal((common(`${DEVICE}.info.type`).states as Record<string, string>).WA, "Washer");
            assert.deepEqual(
                { ...common(`${DEVICE}.info.reachable`), name: undefined },
                { name: undefined, type: "boolean", role: "indicator.reachable", read: true, write: false },
            );
            assert.deepEqual(
                { ...common(`${DEVICE}.info.unreachable`), name: undefined },
                { name: undefined, type: "boolean", role: "indicator.maintenance.unreach", read: true, write: false },
            );
            assert.equal(Object.keys(common(`${DEVICE}.info.unreachable`).name as Record<string, string>).length, 11);
            assert.deepEqual(
                { ...common(`${DEVICE}.info.refresh`), name: undefined },
                { name: undefined, type: "boolean", role: "button", read: false, write: true },
            );
        });

        it("gives fixed states translated names", () => {
            const name = common(`${DEVICE}.info.serial`).name as Record<string, string>;
            assert.equal(name.en, "Serial number");
            assert.equal(name.de, "Seriennummer");
            assert.equal(Object.keys(name).length, 11);
        });

        it("writes all values with ack", () => {
            const states = t.objectIds().filter(id => t.object(id)?.type === "state" && t.state(id));
            assert.ok(states.length >= 10);
            for (const id of states) {
                assert.equal(t.state(id)?.ack, true, id);
            }
        });

        it("sets info.connection to true", () => {
            assert.equal(value("info.connection"), true);
        });

        it("shows the Running program", () => {
            assert.equal(value(`${DEVICE}.status.program`), "40°C Buntwäsche");
            assert.equal(value(`${DEVICE}.status.statusText`), "Endschleudern\nEnde um 17:27");
            assert.equal(value(`${DEVICE}.status.state`), "running");
            assert.equal(value(`${DEVICE}.status.remaining`), 2);
            assert.equal(value(`${DEVICE}.status.addWash`), false);
            assert.equal(value(`${DEVICE}.status.hygiene`), false);
        });

        it("shows the end time as the remaining time from now, in whole minutes", () => {
            const end = value(`${DEVICE}.status.endTime`);
            assert.equal(typeof end, "number");
            const expected = Date.now() + 2 * 60_000;
            assert.ok(Math.abs((end as number) - expected) <= 60_000, `end time ${String(end)}`);
            assert.equal((end as number) % 60_000, 0);
        });

        it("defines the status states with roles, types and units", () => {
            assert.equal(common(`${DEVICE}.status.state`).type, "string");
            assert.deepEqual(common(`${DEVICE}.status.state`).states, {
                idle: "Idle",
                running: "Running",
                finished: "Finished",
            });
            assert.equal(common(`${DEVICE}.status.statusText`).role, "info.status");
            assert.equal(common(`${DEVICE}.status.endTime`).role, "date.end");
            assert.equal(common(`${DEVICE}.status.endTime`).type, "number");
            assert.equal(common(`${DEVICE}.status.remaining`).unit, "min");
            assert.equal(common(`${DEVICE}.status.remaining`).type, "number");
            assert.equal(common(`${DEVICE}.status.addWash`).type, "boolean");
            for (const id of ["program", "statusText", "state", "endTime", "remaining", "addWash", "hygiene"]) {
                assert.equal(common(`${DEVICE}.status.${id}`).write, false, id);
                assert.equal(common(`${DEVICE}.status.${id}`).read, true, id);
            }
        });
    });

    describe("program state", () => {
        it("is finished when the remaining time reaches 0 while the Appliance still reports the program", async () => {
            const m = await startManager();
            fake.setScenario("finished");
            await pressRefresh(m);
            assert.equal(value(`${DEVICE}.status.state`), "finished");
            assert.equal(value(`${DEVICE}.status.program`), "40°C Buntwäsche");
            assert.equal(value(`${DEVICE}.status.statusText`), "Auflockern (Türöffnung möglich)");
            assert.equal(value(`${DEVICE}.status.remaining`), 0);
            assert.equal(value(`${DEVICE}.status.addWash`), true);
        });

        it("is idle without program and status text when the Appliance is inactive", async () => {
            const m = await startManager();
            fake.setScenario("idle");
            await pressRefresh(m);
            assert.equal(value(`${DEVICE}.status.state`), "idle");
            assert.equal(value(`${DEVICE}.status.program`), "");
            assert.equal(value(`${DEVICE}.status.statusText`), "");
            assert.equal(value(`${DEVICE}.status.remaining`), null);
            assert.equal(value(`${DEVICE}.status.endTime`), null);
        });

        it("is idle in Standby (reachable, display off)", async () => {
            fake.setScenario("standby");
            await startManager();
            assert.equal(value(`${DEVICE}.status.state`), "idle");
            assert.equal(value(`${DEVICE}.info.reachable`), true);
        });
    });
});

describe("ApplianceManager reachability and polling", () => {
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

    /** Runs the scheduled poll and waits until it is done (the next poll is scheduled after it). */
    async function runScheduledPoll(): Promise<void> {
        assert.equal(t.pendingTimers().length, 1, "one poll is scheduled");
        t.fireTimers();
        await waitFor(() => t.pendingTimers().length === 1, "the next poll is scheduled");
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

    it("stays reachable when a request answers 400.03 once", async () => {
        await startManager();
        fake.failNext("ai", "getDeviceStatus");
        fake.setScenario("finished");
        await runScheduledPoll();
        assert.equal(t.state(`${DEVICE}.status.state`)?.val, "finished");
        assert.equal(t.state(`${DEVICE}.info.reachable`)?.val, true);
        assert.equal(t.state("info.connection")?.val, true);
    });

    it("stays reachable when every request answers 400.03 once before it succeeds", async () => {
        fake.setScenario("flaky");
        await startManager();
        assert.equal(t.state(`${DEVICE}.status.state`)?.val, "running");
        assert.equal(t.state("info.connection")?.val, true);
    });

    it("becomes unreachable when the Appliance stops answering, keeping the last values", async () => {
        await startManager();
        await fake.stop();
        await runScheduledPoll();
        assert.equal(t.state(`${DEVICE}.info.reachable`)?.val, false);
        assert.equal(t.state(`${DEVICE}.info.reachable`)?.ack, true);
        assert.equal(t.state(`${DEVICE}.info.unreachable`)?.val, true);
        assert.equal(t.state(`${DEVICE}.info.unreachable`)?.ack, true);
        assert.equal(t.state("info.connection")?.val, false);
        assert.equal(t.state(`${DEVICE}.status.state`)?.val, "running");
    });

    it("logs an unreachable Appliance once, not on every poll", async () => {
        await startManager();
        await fake.stop();
        await runScheduledPoll();
        await runScheduledPoll();
        await runScheduledPoll();
        const lines = t.logs.filter(l => l.level !== "debug" && l.message.includes("not reachable"));
        assert.equal(lines.length, 1);
    });

    it("becomes reachable again when the Appliance answers again", async () => {
        await startManager();
        await fake.stop();
        await runScheduledPoll();
        await fake.start();
        await runScheduledPoll();
        assert.equal(t.state(`${DEVICE}.info.reachable`)?.val, true);
        assert.equal(t.state(`${DEVICE}.info.unreachable`)?.val, false);
        assert.equal(t.state(`${DEVICE}.info.unreachable`)?.ack, true);
        assert.equal(t.state("info.connection")?.val, true);
    });

    describe("when a state write of a scheduled poll fails", () => {
        const rejections: unknown[] = [];
        const onRejection = (e: unknown): void => {
            rejections.push(e);
        };
        let listeners: NodeJS.UnhandledRejectionListener[] = [];

        beforeEach(() => {
            // replace the listener of mocha.setup.js, which throws, so an unhandled rejection fails the assertion
            rejections.length = 0;
            listeners = process.listeners("unhandledRejection");
            process.removeAllListeners("unhandledRejection");
            process.on("unhandledRejection", onRejection);
        });

        afterEach(() => {
            process.off("unhandledRejection", onRejection);
            for (const listener of listeners) {
                process.on("unhandledRejection", listener);
            }
        });

        /** Lets Node.js report unhandled rejections. */
        async function settle(): Promise<void> {
            await new Promise(resolve => setImmediate(resolve));
            await new Promise(resolve => setTimeout(resolve, 10));
        }

        it("logs the error once and still schedules the next poll", async () => {
            await startManager();
            t.port.setStateChangedAsync = () => Promise.reject(new Error("states DB not available"));
            await fake.stop();
            await runScheduledPoll();
            await runScheduledPoll();
            await settle();
            assert.deepEqual(rejections, []);
            assert.deepEqual(t.pendingTimers(), [INTERVALS.unreachableMs]);
            const errors = t.logs.filter(l => l.level === "error" && l.message.includes("states DB not available"));
            assert.equal(errors.length, 1);
        });

        it("logs no error while the adapter is stopping", async () => {
            const m = await startManager();
            let written = false;
            t.port.setStateChangedAsync = () => {
                written = true;
                m.stop();
                return Promise.reject(new Error("states DB not available"));
            };
            await fake.stop();
            t.fireTimers();
            await waitFor(() => written, "the poll writes info.reachable");
            await settle();
            assert.deepEqual(rejections, []);
            assert.deepEqual(t.pendingTimers(), []);
            assert.ok(!t.logs.some(l => l.level === "error"));
        });
    });

    it("corrects the role of status.remaining created by an earlier version", async () => {
        await t.port.setObjectNotExistsAsync(`${DEVICE}.status.remaining`, {
            type: "state",
            common: { name: "Remaining", type: "number", role: "value.timer", unit: "min", read: true, write: false },
            native: {},
        });
        await startManager();
        assert.equal(t.object(`${DEVICE}.status.remaining`)?.common.role, "value.interval");
        assert.equal(t.object(`${DEVICE}.status.remaining`)?.common.unit, "min");
    });

    it("adds the connected flag to a device created by an earlier version", async () => {
        await t.port.setObjectNotExistsAsync(DEVICE, {
            type: "device",
            common: { name: "AdoraWash V4000" },
            native: { host: fake.host },
        });
        await startManager();
        const common = t.object(DEVICE)?.common as ioBroker.DeviceCommon | undefined;
        assert.equal(common?.statusStates?.onlineId, `${t.port.namespace}.${DEVICE}.info.reachable`);
    });

    it("creates the device when an Appliance that was unreachable at start answers", async () => {
        await fake.stop();
        await startManager();
        assert.equal(t.object(DEVICE), undefined);
        assert.equal(t.state("info.connection")?.val, false);
        await fake.start();
        await runScheduledPoll();
        assert.equal(t.object(DEVICE)?.common.name, "AdoraWash V4000");
        assert.equal(t.state("info.connection")?.val, true);
    });

    it("polls with the running, idle and unreachable intervals", async () => {
        await startManager();
        assert.deepEqual(t.pendingTimers(), [INTERVALS.runningMs]);
        fake.setScenario("finished");
        await runScheduledPoll();
        assert.deepEqual(t.pendingTimers(), [INTERVALS.runningMs]);
        fake.setScenario("idle");
        await runScheduledPoll();
        assert.deepEqual(t.pendingTimers(), [INTERVALS.idleMs]);
        await fake.stop();
        await runScheduledPoll();
        assert.deepEqual(t.pendingTimers(), [INTERVALS.unreachableMs]);
    });

    it("refreshes when the refresh button is pressed and acks the button", async () => {
        const m = await startManager();
        fake.setScenario("idle");
        const { id, state } = await t.userWrites(`${DEVICE}.info.refresh`, true);
        await m.handleStateChange(id, state);
        assert.equal(t.state(`${DEVICE}.status.state`)?.val, "idle");
        assert.equal(t.state(`${DEVICE}.info.refresh`)?.ack, true);
        assert.deepEqual(t.pendingTimers(), [INTERVALS.idleMs], "the poll restarts the schedule");
    });

    it("never runs two polls at the same time", async () => {
        const m = await startManager();
        fake.delayMs = 20;
        fake.clearRequests();
        const presses: Promise<void>[] = [];
        for (let i = 0; i < 3; i++) {
            const { id, state } = await t.userWrites(`${DEVICE}.info.refresh`, true);
            presses.push(m.handleStateChange(id, state));
        }
        t.fireTimers();
        await Promise.all(presses);
        await waitFor(() => t.pendingTimers().length === 1, "the next poll is scheduled");
        assert.equal(fake.maxConcurrentRequests, 1);
        assert.deepEqual(t.pendingTimers(), [INTERVALS.runningMs]);
    });

    it("ignores state changes with ack", async () => {
        const m = await startManager();
        fake.clearRequests();
        await m.handleStateChange(`vzug.0.${DEVICE}.info.refresh`, {
            val: true,
            ack: true,
            ts: Date.now(),
            lc: Date.now(),
            from: "system.adapter.vzug.0",
        });
        assert.equal(fake.requests.length, 0);
    });

    it("stops all timers and requests on stop", async () => {
        const m = await startManager();
        fake.delayMs = 200;
        const { id, state } = await t.userWrites(`${DEVICE}.info.refresh`, true);
        const refreshing = m.handleStateChange(id, state);
        await waitFor(() => fake.requests.some(r => r.command === "getDeviceStatus"), "a poll is running");
        const stoppedAt = Date.now();
        m.stop();
        await refreshing;
        assert.ok(Date.now() - stoppedAt < 150, "the running request was aborted");
        assert.deepEqual(t.pendingTimers(), []);
    });
});

describe("ApplianceManager without Appliances", () => {
    it("starts, warns and keeps info.connection false", async () => {
        const t = createTestAdapter();
        const manager = new ApplianceManager(t.port, { appliances: [{ host: " " }], intervals: INTERVALS });
        await manager.start();
        assert.equal(t.state("info.connection")?.val, false);
        assert.ok(t.logs.some(l => l.level === "warn"));
        manager.stop();
    });
});
