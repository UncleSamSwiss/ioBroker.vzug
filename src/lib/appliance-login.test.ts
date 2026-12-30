import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { createTestAdapter, waitFor, type TestAdapter } from "../../test/lib/test-adapter.ts";
import { ApplianceManager } from "./appliance-manager.ts";

const V4000 = join(__dirname, "../../test/fixtures/adorawash-v4000");
const DEVICE = "12345_678901";
const INTERVALS = { runningMs: 30_000, idleMs: 60_000, unreachableMs: 300_000 };

const USERNAME = "fake-user";
const PASSWORD = "fake-secret-pw";

describe("ApplianceManager with an Appliance that requires a login", () => {
    let fake: FakeAppliance;
    let t: TestAdapter;
    let manager: ApplianceManager | undefined;

    async function startManager(login: { username?: string; password?: string } = {}): Promise<ApplianceManager> {
        manager = new ApplianceManager(t.port, {
            appliances: [{ host: fake.host, ...login }],
            intervals: INTERVALS,
            retryDelayMs: 0,
        });
        await manager.start();
        return manager;
    }

    async function runScheduledPoll(): Promise<void> {
        assert.equal(t.pendingTimers().length, 1, "one poll is scheduled");
        t.fireTimers();
        await waitFor(() => t.pendingTimers().length === 1, "the next poll is scheduled");
    }

    function loginErrors(): string[] {
        return t.logs
            .filter(l => l.level !== "debug" && l.message.includes("check username and password"))
            .map(l => l.message);
    }

    beforeEach(async () => {
        fake = new FakeAppliance(V4000, "running");
        fake.requireLogin(USERNAME, PASSWORD);
        await fake.start();
        t = createTestAdapter();
    });

    afterEach(async () => {
        manager?.stop();
        manager = undefined;
        await fake.stop();
    });

    it("works as before with the correct username and password", async () => {
        const m = await startManager({ username: USERNAME, password: PASSWORD });
        assert.equal(t.object(DEVICE)?.common.name, "AdoraWash V4000");
        assert.equal(t.state(`${DEVICE}.status.state`)?.val, "running");
        assert.equal(t.state(`${DEVICE}.info.reachable`)?.val, true);
        assert.equal(t.state("info.connection")?.val, true);
        assert.deepEqual(m.loginRejectedHosts(), []);
    });

    it("logs in only once, not again for every request", async () => {
        await startManager({ username: USERNAME, password: PASSWORD });
        await runScheduledPoll();
        await runScheduledPoll();
        assert.ok(fake.requests.length > 5);
        assert.equal(fake.rejectedLogins, 1, "only the first request is challenged");
    });

    it("logs a rejected login once and does not create the device", async () => {
        const m = await startManager({ username: USERNAME, password: "wrong" });
        await runScheduledPoll();
        await runScheduledPoll();
        assert.equal(loginErrors().length, 1);
        assert.equal(t.logs.find(l => l.message.includes("check username and password"))?.level, "error");
        assert.equal(t.object(DEVICE), undefined);
        assert.equal(t.state("info.connection")?.val, false);
        assert.deepEqual(m.loginRejectedHosts(), [fake.host]);
        assert.deepEqual(t.pendingTimers(), [INTERVALS.unreachableMs]);
    });

    it("shows the Appliance as not reachable when the login is rejected later", async () => {
        const m = await startManager({ username: USERNAME, password: PASSWORD });
        fake.requireLogin(USERNAME, "changed-at-the-appliance");
        await runScheduledPoll();
        await runScheduledPoll();
        assert.equal(t.state(`${DEVICE}.info.reachable`)?.val, false);
        assert.equal(t.state(`${DEVICE}.info.reachable`)?.ack, true);
        assert.equal(t.state("info.connection")?.val, false);
        assert.equal(loginErrors().length, 1);
        assert.deepEqual(m.loginRejectedHosts(), [fake.host]);
    });

    it("becomes reachable again when the login is accepted again", async () => {
        const m = await startManager({ username: USERNAME, password: PASSWORD });
        fake.requireLogin(USERNAME, "changed-at-the-appliance");
        await runScheduledPoll();
        fake.requireLogin(USERNAME, PASSWORD);
        await runScheduledPoll();
        assert.equal(t.state(`${DEVICE}.info.reachable`)?.val, true);
        assert.equal(t.state("info.connection")?.val, true);
        assert.deepEqual(m.loginRejectedHosts(), []);
    });

    it("asks for username and password when none are configured", async () => {
        const m = await startManager();
        assert.equal(loginErrors().length, 1);
        assert.deepEqual(m.loginRejectedHosts(), [fake.host]);
    });

    it("never logs the credentials, not even at debug level", async () => {
        await startManager({ username: USERNAME, password: "wrong-fake-pw" });
        await runScheduledPoll();
        fake.requireLogin(USERNAME, "wrong-fake-pw");
        await runScheduledPoll();
        await fake.stop();
        await runScheduledPoll();
        assert.ok(t.logs.length > 0);
        for (const line of t.logs) {
            assert.doesNotMatch(line.message, /wrong-fake-pw|fake-user/, line.message);
        }
    });
});

describe("ApplianceManager with credentials for an Appliance without login", () => {
    it("keeps working", async () => {
        const fake = new FakeAppliance(V4000, "running");
        await fake.start();
        const t = createTestAdapter();
        const manager = new ApplianceManager(t.port, {
            appliances: [{ host: fake.host, username: USERNAME, password: PASSWORD }],
            intervals: INTERVALS,
            retryDelayMs: 0,
        });
        try {
            await manager.start();
            assert.equal(t.state(`${DEVICE}.status.state`)?.val, "running");
            assert.equal(t.state("info.connection")?.val, true);
        } finally {
            manager.stop();
            await fake.stop();
        }
    });
});
