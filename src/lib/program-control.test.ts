import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { createTestAdapter, type TestAdapter } from "../../test/lib/test-adapter.ts";
import { ApplianceManager } from "./appliance-manager.ts";

const DISH = join(__dirname, "../../test/fixtures/hass-vzug/adoradish-v6000");
const DEVICE = "46126_182263";
const PROGRAM = `${DEVICE}.program`;

const INTERVALS = { runningMs: 30_000, idleMs: 60_000, unreachableMs: 300_000 };

describe("Program control on an AdoraDish V6000", () => {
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

    function common(id: string): Partial<ioBroker.StateCommon> {
        const obj = t.object(id);
        assert.ok(obj, `object ${id} exists`);
        return obj.common as Partial<ioBroker.StateCommon>;
    }

    beforeEach(async () => {
        fake = new FakeAppliance(DISH, "idle");
        await fake.start();
        t = createTestAdapter();
    });

    afterEach(async () => {
        manager?.stop();
        manager = undefined;
        await fake.stop();
    });

    it("creates one folder per program, named in all languages", async () => {
        await startManager();
        assert.equal(t.object(PROGRAM)?.type, "channel");
        const folders = t.objectIds().filter(id => t.object(id)?.type === "folder" && id.startsWith(`${PROGRAM}.`));
        assert.equal(folders.length, 21);
        const eco = t.object(`${PROGRAM}.50`);
        assert.equal(eco?.type, "folder");
        const name = eco.common.name as Record<string, string>;
        assert.equal(name.en, "Eco");
        assert.equal((t.object(`${PROGRAM}.52`)?.common.name as Record<string, string>).de, "Alltag Kurz");
        assert.equal((t.object(`${PROGRAM}.52`)?.common.name as Record<string, string>).en, "Daily Quick");
        assert.equal(Object.keys(t.object(`${PROGRAM}.60`)?.common.name as object).length, 11);
    });

    it("gives each Program draft the parameters the Appliance reports, prefilled with its defaults", async () => {
        await startManager();
        const eco = `${PROGRAM}.50`;
        assert.deepEqual(
            { ...common(`${eco}.starttime`), name: undefined },
            {
                name: undefined,
                type: "number",
                role: "level.timer",
                unit: "s",
                min: 0,
                max: 86400,
                step: 600,
                read: true,
                write: true,
            },
        );
        assert.equal(t.state(`${eco}.starttime`)?.val, 0);
        assert.equal(common(`${eco}.steamfinish`).type, "boolean");
        assert.equal(common(`${eco}.steamfinish`).role, "switch");
        assert.equal(common(`${eco}.steamfinish`).write, true);
        assert.equal(t.state(`${eco}.steamfinish`)?.val, true);
        assert.equal(t.state(`${eco}.rinsePlus`)?.val, false);
        assert.equal(t.state(`${eco}.rinsePlus`)?.ack, true);
        // values the Appliance doesn't let you change are not part of the draft
        assert.equal(t.object(`${eco}.duration`), undefined);
        assert.equal(t.object(`${eco}.optiStart`), undefined);
        assert.equal(t.object(`${eco}.stepIds`), undefined);
        assert.equal(common(`${eco}.send`).role, "button");
        assert.equal(common(`${eco}.reset`).role, "button");
        assert.equal(common(`${PROGRAM}.stop`).write, true);
        assert.equal(common(`${PROGRAM}.command`).type, "string");
    });

    it("sends exactly the Program with its draft values and shows it as the Selected program", async () => {
        const m = await startManager();
        assert.equal(t.state(`${DEVICE}.status.selectedProgram`)?.val, null);
        let change = await t.userWrites(`${PROGRAM}.50.dryPlus`, true);
        await m.handleStateChange(change.id, change.state);
        change = await t.userWrites(`${PROGRAM}.50.starttime`, 7300);
        await m.handleStateChange(change.id, change.state);
        assert.equal(t.state(`${PROGRAM}.50.starttime`)?.val, 7200, "rounded to the step");
        assert.equal(t.state(`${PROGRAM}.50.starttime`)?.ack, true);
        fake.clearRequests();
        fake.setScenario("selected");
        change = await t.userWrites(`${PROGRAM}.50.send`, true);
        await m.handleStateChange(change.id, change.state);
        assert.deepEqual(
            fake.writes.map(w => [w.command, JSON.parse(w.value ?? "")]),
            [
                [
                    "setProgram",
                    {
                        id: 50,
                        starttime: 7200,
                        energySaving: false,
                        steamfinish: true,
                        partialload: false,
                        rinsePlus: false,
                        dryPlus: true,
                    },
                ],
            ],
        );
        assert.equal(t.state(`${PROGRAM}.50.send`)?.ack, true);
        assert.equal(t.state(`${DEVICE}.status.selectedProgram`)?.val, 50);
        assert.equal((common(`${DEVICE}.status.selectedProgram`).states as Record<string, string>)["50"], "Eco");
    });

    it("keeps draft edits across a refresh and a restart, and reset restores the defaults", async () => {
        let m = await startManager();
        let change = await t.userWrites(`${PROGRAM}.50.steamfinish`, false);
        await m.handleStateChange(change.id, change.state);
        change = await t.userWrites(`${PROGRAM}.50.starttime`, 3000);
        await m.handleStateChange(change.id, change.state);
        await pressRefresh(m);
        assert.equal(t.state(`${PROGRAM}.50.steamfinish`)?.val, false);
        assert.equal(t.state(`${PROGRAM}.50.starttime`)?.val, 3000);

        m.stop();
        m = await startManager();
        assert.equal(t.state(`${PROGRAM}.50.steamfinish`)?.val, false);
        assert.equal(t.state(`${PROGRAM}.50.starttime`)?.val, 3000);

        change = await t.userWrites(`${PROGRAM}.50.reset`, true);
        await m.handleStateChange(change.id, change.state);
        assert.equal(t.state(`${PROGRAM}.50.steamfinish`)?.val, true);
        assert.equal(t.state(`${PROGRAM}.50.starttime`)?.val, 0);
        assert.equal(t.state(`${PROGRAM}.50.reset`)?.ack, true);
    });

    it("refreshes min and max and clamps draft values outside the new range", async () => {
        const m = await startManager();
        const change = await t.userWrites(`${PROGRAM}.50.starttime`, 7200);
        await m.handleStateChange(change.id, change.state);
        fake.setScenario("shorter-delay");
        await pressRefresh(m);
        assert.equal(common(`${PROGRAM}.50.starttime`).max, 3600);
        assert.equal(t.state(`${PROGRAM}.50.starttime`)?.val, 3600);
        assert.equal(t.state(`${PROGRAM}.50.starttime`)?.ack, true);
    });

    it("refuses to send while a program runs", async () => {
        fake.setScenario("running");
        const m = await startManager();
        fake.clearRequests();
        const change = await t.userWrites(`${PROGRAM}.52.send`, true);
        await m.handleStateChange(change.id, change.state);
        assert.deepEqual(fake.writes, []);
        assert.ok(t.logs.some(l => l.level === "warn" && l.message.includes("running")));
        assert.equal(t.state(`${PROGRAM}.52.send`)?.ack, true);
    });

    it("stops the Running or Selected program", async () => {
        fake.setScenario("selected");
        const m = await startManager();
        assert.equal(t.state(`${DEVICE}.status.selectedProgram`)?.val, 50);
        fake.clearRequests();
        fake.setScenario("idle");
        const change = await t.userWrites(`${PROGRAM}.stop`, true);
        await m.handleStateChange(change.id, change.state);
        assert.deepEqual(
            fake.writes.map(w => [w.command, w.value]),
            [["setProgram", '{"status":"idle"}']],
        );
        assert.equal(t.state(`${PROGRAM}.stop`)?.ack, true);
        assert.equal(t.state(`${DEVICE}.status.selectedProgram`)?.val, null);
    });

    it("passes a JSON command to setProgram unchanged and acks it with the answer", async () => {
        const m = await startManager();
        fake.clearRequests();
        const command = '{"id":52,"rinsePlus":true,"something":{"new":[1,2]}}';
        const change = await t.userWrites(`${PROGRAM}.command`, command);
        await m.handleStateChange(change.id, change.state);
        assert.deepEqual(
            fake.writes.map(w => [w.command, w.value]),
            [["setProgram", command]],
        );
        assert.equal(t.state(`${PROGRAM}.command`)?.ack, true);
        assert.equal(t.state(`${PROGRAM}.command`)?.val, command);
    });

    it("rejects a JSON command that is not valid JSON", async () => {
        const m = await startManager();
        fake.clearRequests();
        const change = await t.userWrites(`${PROGRAM}.command`, "{id:52");
        await m.handleStateChange(change.id, change.state);
        assert.deepEqual(fake.writes, []);
        assert.ok(t.logs.some(l => l.level === "warn" && l.message.includes("JSON")));
        assert.equal(t.state(`${PROGRAM}.command`)?.ack, true);
    });

    /**
     * Presses the refresh button like a user and waits until the poll it triggers is done.
     *
     * @param m - The manager under test
     */
    async function pressRefresh(m: ApplianceManager): Promise<void> {
        const { id, state } = await t.userWrites(`${DEVICE}.info.refresh`, true);
        await m.handleStateChange(id, state);
    }
});

describe("Program control on a washer", () => {
    it("doesn't exist", async () => {
        const fake = new FakeAppliance(join(__dirname, "../../test/fixtures/adorawash-v4000"), "idle");
        await fake.start();
        const t = createTestAdapter();
        const manager = new ApplianceManager(t.port, {
            appliances: [{ host: fake.host }],
            intervals: INTERVALS,
            retryDelayMs: 0,
        });
        try {
            await manager.start();
            assert.equal(t.object("12345_678901.status")?.type, "channel");
            assert.deepEqual(
                t.objectIds().filter(id => id.startsWith("12345_678901.program") || id.endsWith("selectedProgram")),
                [],
            );
            assert.ok(!fake.requests.some(r => r.command === "getAllProgramIds"));
        } finally {
            manager.stop();
            await fake.stop();
        }
    });
});
