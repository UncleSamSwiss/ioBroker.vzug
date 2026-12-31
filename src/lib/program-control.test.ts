import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { createTestAdapter, type TestAdapter } from "../../test/lib/test-adapter.ts";
import { ApplianceManager } from "./appliance-manager.ts";
import { ProgramControl } from "./program-control.ts";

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

    it("doesn't clear the option lists again when the Programs are read again unchanged", async () => {
        const m = await startManager();
        const cleared: string[] = [];
        const extend = t.port.extendObjectAsync;
        t.port.extendObjectAsync = (id, obj) => {
            if (obj.common && "states" in obj.common && obj.common.states === null) {
                cleared.push(id);
            }
            return extend(id, obj);
        };
        const { id, state } = await t.userWrites(`${DEVICE}.info.refresh`, true);
        await m.handleStateChange(id, state);
        assert.deepEqual(cleared, []);
        assert.equal(Object.keys(common(`${DEVICE}.status.selectedProgram`).states ?? {}).length, 21);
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

describe("Remote start on an AdoraDish V6000", () => {
    let fake: FakeAppliance;
    let t: TestAdapter;
    let manager: ApplianceManager | undefined;

    async function startManager(remoteStart?: boolean): Promise<ApplianceManager> {
        manager?.stop();
        manager = new ApplianceManager(t.port, {
            appliances: [{ host: fake.host, remoteStart }],
            intervals: INTERVALS,
            retryDelayMs: 0,
        });
        await manager.start();
        return manager;
    }

    function startButtons(): string[] {
        return t.objectIds().filter(id => id.startsWith(`${PROGRAM}.`) && id.endsWith(".start"));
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

    it("has no start buttons by default", async () => {
        await startManager();
        assert.ok(t.object(`${PROGRAM}.50.send`), "the program folders exist");
        assert.deepEqual(startButtons(), []);
    });

    it("sends the draft and starts it when Remote start is allowed", async () => {
        const m = await startManager(true);
        assert.equal(startButtons().length, 21);
        const start = t.object(`${PROGRAM}.50.start`)?.common as ioBroker.StateCommon;
        assert.deepEqual(
            { type: start.type, role: start.role, read: start.read, write: start.write },
            { type: "boolean", role: "button.start", read: false, write: true },
        );
        assert.equal((start.name as Record<string, string>).de, "Programm starten");
        let change = await t.userWrites(`${PROGRAM}.50.rinsePlus`, true);
        await m.handleStateChange(change.id, change.state);
        fake.clearRequests();
        change = await t.userWrites(`${PROGRAM}.50.start`, true);
        await m.handleStateChange(change.id, change.state);
        assert.deepEqual(
            fake.writes.map(w => [w.command, JSON.parse(w.value ?? "")]),
            [
                [
                    "setProgram",
                    {
                        id: 50,
                        energySaving: false,
                        steamfinish: true,
                        partialload: false,
                        rinsePlus: true,
                        dryPlus: false,
                    },
                ],
                ["setProgram", { status: "active" }],
            ],
        );
        assert.equal(t.state(`${PROGRAM}.50.start`)?.ack, true);
        assert.ok(
            fake.requests.some(r => r.command === "getProgram" && r.value === undefined),
            "status is read again",
        );
    });

    it("logs and acks a start the Appliance refuses", async () => {
        const m = await startManager(true);
        fake.clearRequests();
        fake.setScenario("refuses-writes");
        const change = await t.userWrites(`${PROGRAM}.50.start`, true);
        await m.handleStateChange(change.id, change.state);
        assert.deepEqual(
            fake.writes.map(w => w.command),
            ["setProgram"],
            "nothing is started when the Appliance refuses the program",
        );
        assert.ok(t.logs.some(l => l.level === "warn" && l.message.includes("refused")));
        assert.equal(t.state(`${PROGRAM}.50.start`)?.ack, true);
    });

    it("logs and acks when the Appliance takes the program but refuses to start it", async () => {
        const m = await startManager(true);
        fake.clearRequests();
        fake.setScenario("refuses-start");
        const change = await t.userWrites(`${PROGRAM}.50.start`, true);
        await m.handleStateChange(change.id, change.state);
        assert.deepEqual(
            // a refused request is tried a second time
            [...new Set(fake.writes.map(w => w.value))],
            [
                '{"id":50,"energySaving":false,"steamfinish":true,"partialload":false,"rinsePlus":false,"dryPlus":false}',
                '{"status":"active"}',
            ],
        );
        assert.ok(t.logs.some(l => l.level === "warn" && l.message.includes("Starting program 50")));
        assert.equal(t.state(`${PROGRAM}.50.start`)?.ack, true);
    });

    it("refuses to start while a program runs", async () => {
        fake.setScenario("running");
        const m = await startManager(true);
        fake.clearRequests();
        const change = await t.userWrites(`${PROGRAM}.52.start`, true);
        await m.handleStateChange(change.id, change.state);
        assert.deepEqual(fake.writes, []);
        assert.ok(t.logs.some(l => l.level === "warn" && l.message.includes("running")));
        assert.equal(t.state(`${PROGRAM}.52.start`)?.ack, true);
    });

    it("removes the start buttons when Remote start is turned off", async () => {
        await startManager(true);
        assert.equal(startButtons().length, 21);
        await startManager(false);
        assert.deepEqual(startButtons(), []);
        assert.ok(t.object(`${PROGRAM}.50.send`), "the rest of the folder stays");
    });
});

describe("Program control on an AdoraDish V4000 (recorded)", () => {
    const V4000_DEVICE = "00000_000000";
    let fake: FakeAppliance;
    let t: TestAdapter;
    let manager: ApplianceManager;

    beforeEach(async () => {
        fake = new FakeAppliance(join(__dirname, "../../test/fixtures/adoradish-v4000"), "idle");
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

    it("creates a folder for each of its 8 programs, named from the table", () => {
        const program = `${V4000_DEVICE}.program`;
        const folders = t.objectIds().filter(id => t.object(id)?.type === "folder" && id.startsWith(`${program}.`));
        assert.deepEqual(folders.map(id => id.slice(program.length + 1)).sort(), [
            "50",
            "51",
            "54",
            "57",
            "58",
            "59",
            "61",
            "86",
        ]);
        const quick = t.object(`${program}.86`)?.common.name as Record<string, string>;
        assert.equal(quick.en, "Quick");
        assert.equal(quick.de, "Kurz");
    });

    it("offers the options without a default as switches that are off", () => {
        const eco = `${V4000_DEVICE}.program.50`;
        for (const key of ["energySaving", "optiStart", "partialload", "rinsePlus", "dryPlus"]) {
            assert.equal(t.object(`${eco}.${key}`)?.common.type, "boolean", key);
            assert.equal(t.state(`${eco}.${key}`)?.val, false, key);
        }
        assert.equal(t.object(`${V4000_DEVICE}.program.59.energySaving`), undefined);
        assert.equal(t.object(`${eco}.starttime`)?.common.max, 86400);
    });

    it("sends a program with its draft values", async () => {
        const change = await t.userWrites(`${V4000_DEVICE}.program.86.rinsePlus`, true);
        await manager.handleStateChange(change.id, change.state);
        fake.clearRequests();
        const send = await t.userWrites(`${V4000_DEVICE}.program.86.send`, true);
        await manager.handleStateChange(send.id, send.state);
        assert.deepEqual(
            fake.writes.map(w => JSON.parse(w.value ?? "")),
            // no optiStart without a start delay: the real Appliance refuses it with HTTP 403 (403.02)
            [{ id: 86, energySaving: false, partialload: false, rinsePlus: true, dryPlus: false }],
        );
    });

    it("sends OptiStart together with a start delay", async () => {
        for (const [key, val] of [
            ["starttime", 3600],
            ["optiStart", true],
        ] as const) {
            const change = await t.userWrites(`${V4000_DEVICE}.program.50.${key}`, val);
            await manager.handleStateChange(change.id, change.state);
        }
        fake.clearRequests();
        const send = await t.userWrites(`${V4000_DEVICE}.program.50.send`, true);
        await manager.handleStateChange(send.id, send.state);
        const command = JSON.parse(fake.writes[0]?.value ?? "");
        assert.equal(command.starttime, 3600);
        assert.equal(command.optiStart, true);
    });

    it("shows a sent program that waits to be started as selected, not as running", async () => {
        fake.setScenario("selected");
        const send = await t.userWrites(`${V4000_DEVICE}.program.50.send`, true);
        await manager.handleStateChange(send.id, send.state);
        assert.equal(t.state(`${V4000_DEVICE}.status.selectedProgram`)?.val, 50);
        assert.equal(t.state(`${V4000_DEVICE}.status.state`)?.val, "idle");
        assert.ok(!t.logs.some(l => l.level === "warn"), "no warning");
        // another program can be sent while one is selected
        fake.clearRequests();
        const other = await t.userWrites(`${V4000_DEVICE}.program.51.send`, true);
        await manager.handleStateChange(other.id, other.state);
        assert.equal(JSON.parse(fake.writes[0]?.value ?? "").id, 51);
    });

    it("explains a program the Appliance refuses with HTTP 403 (display off)", async () => {
        fake.failNext("hh", "setProgram", { status: 403, body: '{"error":{"code":403.02}}' });
        const send = await t.userWrites(`${V4000_DEVICE}.program.50.send`, true);
        await manager.handleStateChange(send.id, send.state);
        assert.ok(t.logs.some(l => l.level === "warn" && l.message.includes("display is on")));
        assert.equal(t.state(`${V4000_DEVICE}.program.50.send`)?.ack, true);
    });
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

describe("Which Appliance types get program control", () => {
    it("is dishwashers, ovens, steamers and fridges, never washers, hobs or unknown types", () => {
        for (const type of ["GS", "BO", "ST", "KS"]) {
            assert.equal(ProgramControl.accepts(type), true, type);
        }
        for (const type of ["WA", "GK", ""]) {
            assert.equal(ProgramControl.accepts(type), false, type);
        }
    });
});
