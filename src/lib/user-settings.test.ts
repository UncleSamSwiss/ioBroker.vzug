import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { createTestAdapter, waitFor, type TestAdapter } from "../../test/lib/test-adapter.ts";
import { ApplianceManager, type ManagerOptions } from "./appliance-manager.ts";

const V4000 = join(__dirname, "../../test/fixtures/adorawash-v4000");
const DEVICE = "12345_678901";
const SETTINGS = `${DEVICE}.settings`;

const INTERVALS = { runningMs: 30_000, idleMs: 60_000, unreachableMs: 300_000 };

describe("User settings of an AdoraWash V4000", () => {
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
     * Writes a state with `ack: false` like a user and lets the manager handle it.
     *
     * @param m - The manager under test
     * @param id - Relative state ID
     * @param val - Value
     */
    async function userWrites(m: ApplianceManager, id: string, val: ioBroker.StateValue): Promise<void> {
        const { id: fullId, state } = await t.userWrites(id, val);
        await m.handleStateChange(fullId, state);
    }

    async function pressRefresh(m: ApplianceManager): Promise<void> {
        await userWrites(m, `${DEVICE}.info.refresh`, true);
    }

    /** Runs the scheduled poll and waits until it is done. */
    async function runScheduledPoll(): Promise<void> {
        assert.equal(t.pendingTimers().length, 1, "one poll is scheduled");
        t.fireTimers();
        await waitFor(() => t.pendingTimers().length === 1, "the next poll is scheduled");
    }

    function common(id: string): Partial<ioBroker.StateCommon> {
        const obj = t.object(id);
        assert.ok(obj, `object ${id} exists`);
        return obj.common as Partial<ioBroker.StateCommon>;
    }

    function settingsRead(): boolean {
        return fake.requests.some(r => r.command === "getCategories");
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

    describe("object tree", () => {
        beforeEach(async () => {
            await startManager();
        });

        it("creates one channel per category, named by the Appliance", () => {
            assert.equal(t.object(SETTINGS)?.type, "folder");
            assert.equal(t.object(`${SETTINGS}.settings`)?.type, "channel");
            assert.equal(t.object(`${SETTINGS}.settings`)?.common.name, "Einstellungen");
            assert.equal(t.object(`${SETTINGS}.ecoManagement`)?.type, "channel");
            assert.equal(t.object(`${SETTINGS}.ecoManagement`)?.common.name, "EcoManagement");
        });

        it("creates all 19 settings with their raw command keys", () => {
            const ids = t.objectIds().filter(id => id.startsWith(`${SETTINGS}.`) && t.object(id)?.type === "state");
            assert.deepEqual(ids.map(id => id.slice(SETTINGS.length + 1)).sort(), [
                "ecoManagement.ecom",
                "ecoManagement.ecomXstatXavarage",
                "ecoManagement.ecomXstatXavarageXclear",
                "ecoManagement.ecomXstatXtotal",
                "ecoManagement.ecomXstatXtotalXclear",
                "settings.aquaplus",
                "settings.autoXdoorXopener",
                "settings.backgroundXimage",
                "settings.brightness",
                "settings.buttonXtone",
                "settings.childproofXlock",
                "settings.hygieneXinformation",
                "settings.loosenXup",
                "settings.multiXcompXdetergent",
                "settings.softXwater",
                "settings.soiling",
                "settings.spinningXat",
                "settings.startXdelay",
                "settings.trommellicht",
            ]);
        });

        it("shows a boolean setting as a switch", () => {
            assert.deepEqual(common(`${SETTINGS}.settings.buttonXtone`), {
                name: "Tastenton",
                type: "boolean",
                role: "switch",
                read: true,
                write: true,
            });
            assert.equal(t.state(`${SETTINGS}.settings.buttonXtone`)?.val, true);
            assert.equal(t.state(`${SETTINGS}.settings.childproofXlock`)?.val, false);
            assert.equal(t.state(`${SETTINGS}.settings.childproofXlock`)?.ack, true);
        });

        it("shows a selection setting as a dropdown of the Appliance's options", () => {
            assert.deepEqual(common(`${SETTINGS}.settings.spinningXat`), {
                name: "Schleudern",
                type: "string",
                role: "level.setting",
                read: true,
                write: true,
                states: {
                    1600: "1600",
                    1400: "1400",
                    1200: "1200",
                    1000: "1000",
                    800: "800",
                    600: "600",
                    400: "400",
                },
            });
            assert.equal(t.state(`${SETTINGS}.settings.spinningXat`)?.val, "1600");
            assert.equal(t.state(`${SETTINGS}.settings.loosenXup`)?.val, "30 Sekunden");
        });

        it("shows a range setting as a number with min and max", () => {
            assert.deepEqual(common(`${SETTINGS}.settings.brightness`), {
                name: "Helligkeit",
                type: "number",
                role: "level",
                read: true,
                write: true,
                min: 1,
                max: 4,
                step: 1,
            });
            assert.equal(t.state(`${SETTINGS}.settings.brightness`)?.val, 3);
        });

        it("shows a status setting as read-only text without extra spaces", () => {
            assert.deepEqual(common(`${SETTINGS}.ecoManagement.ecomXstatXtotal`), {
                name: "Gesamtverbrauch",
                type: "string",
                role: "text",
                read: true,
                write: false,
            });
            assert.equal(t.state(`${SETTINGS}.ecoManagement.ecomXstatXtotal`)?.val, "48 kWh, 3880ℓ");
        });

        it("shows an action setting as a button, named from its key when the Appliance has no name", () => {
            assert.deepEqual(common(`${SETTINGS}.ecoManagement.ecomXstatXtotalXclear`), {
                name: "Ecom stat total clear",
                type: "boolean",
                role: "button",
                read: false,
                write: true,
            });
        });

        it("writes every value with ack", () => {
            const ids = t.objectIds().filter(id => id.startsWith(`${SETTINGS}.`) && t.state(id));
            assert.equal(ids.length, 17, "all settings except the 2 buttons have a value");
            for (const id of ids) {
                assert.equal(t.state(id)?.ack, true, id);
            }
        });
    });

    describe("changes", () => {
        it("sends a changed selection and acks the value the Appliance then reports", async () => {
            const m = await startManager();
            await userWrites(m, `${SETTINGS}.settings.spinningXat`, "1200");
            assert.deepEqual(
                fake.writes.map(w => [w.command, w.value]),
                [["setspinningXat", "1200"]],
            );
            assert.equal(t.state(`${SETTINGS}.settings.spinningXat`)?.val, "1200");
            assert.equal(t.state(`${SETTINGS}.settings.spinningXat`)?.ack, true);
        });

        it("sends a switch as true/false and a range as a whole number", async () => {
            const m = await startManager();
            await userWrites(m, `${SETTINGS}.settings.buttonXtone`, false);
            await userWrites(m, `${SETTINGS}.settings.brightness`, 2);
            assert.deepEqual(
                fake.writes.map(w => [w.command, w.value]),
                [
                    ["setbuttonXtone", "false"],
                    ["setbrightness", "2"],
                ],
            );
            assert.equal(t.state(`${SETTINGS}.settings.buttonXtone`)?.val, false);
            assert.equal(t.state(`${SETTINGS}.settings.brightness`)?.val, 2);
            assert.equal(t.state(`${SETTINGS}.settings.brightness`)?.ack, true);
        });

        it("acks the Appliance's value when it keeps another one than was sent", async () => {
            fake.setScenario("ignores-writes");
            const m = await startManager();
            await userWrites(m, `${SETTINGS}.settings.spinningXat`, "800");
            assert.equal(fake.writes.length, 1);
            assert.equal(t.state(`${SETTINGS}.settings.spinningXat`)?.val, "1600");
            assert.equal(t.state(`${SETTINGS}.settings.spinningXat`)?.ack, true);
        });

        it("doesn't send a value the setting can't take and acks the old value", async () => {
            const m = await startManager();
            await userWrites(m, `${SETTINGS}.settings.spinningXat`, "1700");
            await userWrites(m, `${SETTINGS}.settings.brightness`, 9);
            assert.equal(fake.writes.length, 0);
            assert.equal(t.state(`${SETTINGS}.settings.spinningXat`)?.val, "1600");
            assert.equal(t.state(`${SETTINGS}.settings.spinningXat`)?.ack, true);
            assert.equal(t.state(`${SETTINGS}.settings.brightness`)?.val, 3);
            assert.equal(t.logs.filter(l => l.level === "warn").length, 2);
        });

        it("in Standby acks the old value and logs a single warning to switch the Appliance on", async () => {
            fake.setScenario("standby");
            const m = await startManager();
            t.logs.length = 0;
            await userWrites(m, `${SETTINGS}.settings.buttonXtone`, false);
            assert.deepEqual(
                fake.writes.map(w => [w.command, w.value]),
                [["setbuttonXtone", "false"]],
            );
            assert.equal(t.state(`${SETTINGS}.settings.buttonXtone`)?.val, true);
            assert.equal(t.state(`${SETTINGS}.settings.buttonXtone`)?.ack, true);
            const warnings = t.logs.filter(l => l.level !== "debug");
            assert.equal(warnings.length, 1);
            assert.equal(warnings[0].level, "warn");
            assert.match(warnings[0].message, /Tastenton/);
            assert.match(warnings[0].message, /switch the appliance on and try again/);
            assert.doesNotMatch(warnings[0].message, /V-ZUG-Home/);
        });

        it("mentions the V-ZUG-Home mode in the warning when it doesn't allow control", async () => {
            fake.setScenario("display-only");
            const m = await startManager();
            await userWrites(m, `${SETTINGS}.settings.buttonXtone`, false);
            assert.equal(t.state(`${SETTINGS}.settings.buttonXtone`)?.val, true);
            assert.equal(t.state(`${SETTINGS}.settings.buttonXtone`)?.ack, true);
            const warnings = t.logs.filter(l => l.level === "warn");
            assert.equal(warnings.length, 1);
            assert.match(warnings[0].message, /V-ZUG-Home mode/);
        });

        it("doesn't queue a refused change", async () => {
            fake.setScenario("standby");
            const m = await startManager();
            await userWrites(m, `${SETTINGS}.settings.buttonXtone`, false);
            fake.setScenario("idle");
            fake.clearRequests();
            await pressRefresh(m);
            assert.deepEqual(fake.writes, []);
            assert.equal(t.state(`${SETTINGS}.settings.buttonXtone`)?.val, true);
        });

        it("sends the command of an action setting and acks the button", async () => {
            const m = await startManager();
            fake.clearRequests();
            await userWrites(m, `${SETTINGS}.ecoManagement.ecomXstatXtotalXclear`, true);
            assert.deepEqual(
                fake.writes.map(w => [w.command, w.value]),
                [["doecomXstatXtotalXclear", undefined]],
            );
            assert.equal(t.state(`${SETTINGS}.ecoManagement.ecomXstatXtotalXclear`)?.ack, true);
            assert.ok(
                fake.requests.some(r => r.command === "getCommand" && r.value === "ecomXstatXtotal"),
                "the other settings of the category are read again",
            );
        });

        it("doesn't send a change of a read-only setting", async () => {
            const m = await startManager();
            await userWrites(m, `${SETTINGS}.ecoManagement.ecomXstatXtotal`, "0 kWh");
            assert.deepEqual(fake.writes, []);
            assert.equal(t.state(`${SETTINGS}.ecoManagement.ecomXstatXtotal`)?.val, "48 kWh, 3880ℓ");
            assert.equal(t.state(`${SETTINGS}.ecoManagement.ecomXstatXtotal`)?.ack, true);
        });
    });

    describe("refresh", () => {
        it("deletes settings and categories that disappeared and creates new ones", async () => {
            const m = await startManager();
            fake.setScenario("settings-changed");
            await pressRefresh(m);
            assert.equal(t.object(`${SETTINGS}.settings.trommellicht`), undefined);
            assert.equal(t.state(`${SETTINGS}.settings.trommellicht`), undefined);
            assert.equal(t.object(`${SETTINGS}.ecoManagement`), undefined);
            assert.equal(t.object(`${SETTINGS}.ecoManagement.ecom`), undefined);
            assert.equal(common(`${SETTINGS}.settings.nightXmode`).type, "boolean");
            assert.equal(t.state(`${SETTINGS}.settings.nightXmode`)?.val, true);
            assert.equal(common(`${SETTINGS}.settings.buttonXtone`).name, "Tastenton");
        });

        it("replaces a changed option list without leftover options", async () => {
            const m = await startManager();
            fake.setScenario("settings-changed");
            await pressRefresh(m);
            assert.deepEqual(common(`${SETTINGS}.settings.spinningXat`).states, {
                1200: "1200",
                1000: "1000",
                800: "800",
            });
            assert.equal(t.state(`${SETTINGS}.settings.spinningXat`)?.val, "1200");
            assert.deepEqual(common(`${SETTINGS}.settings.brightness`).max, 5);
        });

        it("deletes settings that disappeared while the adapter was stopped", async () => {
            await t.port.setObjectNotExistsAsync(`${SETTINGS}.settings.oldXsetting`, {
                type: "state",
                common: { name: "Old", type: "boolean", role: "switch", read: true, write: true },
                native: {},
            });
            await startManager();
            assert.equal(t.object(`${SETTINGS}.settings.oldXsetting`), undefined);
        });

        it("keeps a setting that the Appliance lists but can't read now", async () => {
            const m = await startManager();
            fake.failNext("hh", "getCommand", { times: 100 });
            await pressRefresh(m);
            assert.equal(t.state(`${SETTINGS}.settings.spinningXat`)?.val, "1600");
            assert.equal(t.state(`${DEVICE}.info.reachable`)?.val, true);
        });

        it("doesn't read the settings on every poll", async () => {
            await startManager({ settingsMs: 3_600_000 });
            fake.clearRequests();
            await runScheduledPoll();
            assert.equal(settingsRead(), false);
        });

        it("reads the settings again when the User settings interval has passed", async () => {
            await startManager({ settingsMs: 0 });
            fake.clearRequests();
            await runScheduledPoll();
            assert.equal(settingsRead(), true);
        });

        it("reads the settings when a program ends or starts", async () => {
            await startManager();
            fake.setScenario("idle");
            fake.clearRequests();
            await runScheduledPoll();
            assert.equal(settingsRead(), true, "read when the program ended");
            fake.clearRequests();
            await runScheduledPoll();
            assert.equal(settingsRead(), false, "not read while nothing changes");
            fake.setScenario("running");
            await runScheduledPoll();
            assert.equal(settingsRead(), true, "read when a program started");
        });
    });
});
