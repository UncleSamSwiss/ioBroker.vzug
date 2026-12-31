const path = require("node:path");
const assert = require("node:assert/strict");
const { tests } = require("@iobroker/testing");
const { FakeAppliance } = require("./lib/fake-appliance.ts");

const V4000 = path.join(__dirname, "fixtures/adorawash-v4000");
const DISH = path.join(__dirname, "fixtures/hass-vzug/adoradish-v6000");
const STEAMER = path.join(__dirname, "fixtures/hass-vzug/combairsteamer-v6000");

// Run integration tests - See https://github.com/ioBroker/testing for a detailed explanation and further options
tests.integration(path.join(__dirname, ".."), {
    defineAdditionalTests({ suite }) {
        suite("With a fake AdoraWash V4000", getHarness => {
            /** @type {import("@iobroker/testing/build/tests/integration/lib/harness").TestHarness} */
            let harness;
            /** @type {FakeAppliance} */
            let fake;

            before(async () => {
                harness = getHarness();
                fake = new FakeAppliance(V4000, "running");
                await fake.start();
            });

            after(async () => {
                await fake.stop();
            });

            it("creates the device and sets info.connection", async function () {
                this.timeout(60_000);
                // changeAdapterConfig() merges arrays into index-keyed objects, so write the table directly
                const instance = await harness.objects.getObjectAsync("system.adapter.vzug.0");
                assert.ok(instance);
                instance.native.appliances = [{ host: fake.host }];
                await harness.objects.setObjectAsync("system.adapter.vzug.0", instance);
                await harness.startAdapterAndWait(true);

                const connection = await harness.states.getStateAsync("vzug.0.info.connection");
                assert.equal(connection?.val, true);
                assert.equal(connection?.ack, true);

                const device = await harness.objects.getObjectAsync("vzug.0.12345_678901");
                assert.equal(device?.type, "device");
                assert.equal(device?.common.name, "AdoraWash V4000");
                assert.deepEqual(device?.common.statusStates, { onlineId: "vzug.0.12345_678901.info.reachable" });

                const state = await harness.states.getStateAsync("vzug.0.12345_678901.status.state");
                assert.equal(state?.val, "running");
                assert.equal(state?.ack, true);

                const waterTotal = await harness.states.getStateAsync("vzug.0.12345_678901.eco.waterTotal");
                assert.equal(waterTotal?.val, 3880.4);
                const waterTotalObject = await harness.objects.getObjectAsync("vzug.0.12345_678901.eco.waterTotal");
                assert.equal(waterTotalObject?.common.unit, "l");

                // admin shows value.time* roles (also value.timer) as a date
                const remaining = await harness.objects.getObjectAsync("vzug.0.12345_678901.status.remaining");
                assert.equal(remaining?.common.role, "value.interval");

                const firmware = await harness.states.getStateAsync("vzug.0.12345_678901.firmware.aiVersion");
                assert.equal(firmware?.val, "1052633-R20");
            });

            it("shows the User settings", async () => {
                const setting = await harness.objects.getObjectAsync(
                    "vzug.0.12345_678901.settings.settings.spinningXat",
                );
                assert.equal(setting?.common.name, "Schleudern");
                assert.equal(setting?.common.write, true);
                const state = await harness.states.getStateAsync("vzug.0.12345_678901.settings.settings.spinningXat");
                assert.equal(state?.val, "1600");
                assert.equal(state?.ack, true);
            });

            it("answers the network search of the settings page", async function () {
                this.timeout(30_000);
                // the adapter still runs from the test above; the search goes into the real networks of this host
                const start = Date.now();
                const answer = await new Promise(resolve =>
                    harness.sendTo("vzug.0", "searchAppliances", { appliances: [{ host: fake.host }] }, resolve),
                );

                assert.ok(Date.now() - start < 15_000, "the search answers within its time limit");
                assert.ok(
                    ["searchFound", "searchFoundConfigured", "searchNothingFound"].includes(answer.result),
                    `unexpected answer ${JSON.stringify(answer)}`,
                );
            });

            it("answers the diagnostics message of the settings with the anonymized answers", async function () {
                this.timeout(60_000);
                await harness.enableSendTo();
                const answer = await new Promise(resolve =>
                    harness.sendTo("vzug.0", "diagnostics", { host: fake.host }, resolve),
                );
                assert.ok(answer?.copyDialog, `copy dialog in ${JSON.stringify(answer)}`);
                assert.equal(answer.copyDialog.type, "json");
                const text = answer.copyDialog.text;
                const report = JSON.parse(text);
                assert.equal(report.answers["ai_getModelDescription.json"], "AdoraWash V4000");
                for (const real of ["12345 678901", "FC:1B:FF:00:00:01", "1000001", fake.host]) {
                    assert.ok(!text.includes(real), `${real} is not in the diagnostics`);
                }
            });

            it("answers the help message for AI agents", async function () {
                this.timeout(10_000);
                await harness.enableSendTo();
                const answer = await new Promise(resolve => harness.sendTo("vzug.0", "help", {}, resolve));
                assert.equal(typeof answer?.help, "string");
                assert.deepEqual(answer.commands.map(c => c.command).sort(), [
                    "diagnostics",
                    "getHealth",
                    "help",
                    "searchAppliances",
                ]);
            });

            it("answers getHealth without findings while everything is fine", async function () {
                this.timeout(10_000);
                await harness.enableSendTo();
                const answer = await new Promise(resolve =>
                    harness.sendTo("vzug.0", "getHealth", { lang: "en" }, resolve),
                );
                assert.deepEqual(answer, []);
            });
        });

        suite("With two fake AdoraWash V4000 and a removed Appliance", getHarness => {
            /** @type {import("@iobroker/testing/build/tests/integration/lib/harness").TestHarness} */
            let harness;
            /** @type {FakeAppliance[]} */
            let fakes;

            before(async () => {
                harness = getHarness();
                fakes = [new FakeAppliance(V4000, "running"), new FakeAppliance(V4000, "second-idle")];
                await Promise.all(fakes.map(fake => fake.start()));
            });

            after(async () => {
                await Promise.all(fakes.map(fake => fake.stop()));
            });

            it("creates both devices and deletes the device of the removed Appliance", async function () {
                this.timeout(60_000);
                await harness.objects.setObjectAsync("vzug.0.99999_999999", {
                    type: "device",
                    common: { name: "Removed Appliance" },
                    native: { host: "192.0.2.1" },
                });
                await harness.objects.setObjectAsync("vzug.0.99999_999999.info.model", {
                    type: "state",
                    common: { name: "Model", type: "string", role: "info.model", read: true, write: false },
                    native: {},
                });
                const instance = await harness.objects.getObjectAsync("system.adapter.vzug.0");
                assert.ok(instance);
                instance.native.appliances = fakes.map(fake => ({ host: fake.host }));
                await harness.objects.setObjectAsync("system.adapter.vzug.0", instance);
                await harness.startAdapterAndWait(true);

                const connection = await harness.states.getStateAsync("vzug.0.info.connection");
                assert.equal(connection?.val, true);
                const first = await harness.states.getStateAsync("vzug.0.12345_678901.status.state");
                assert.equal(first?.val, "running");
                const second = await harness.states.getStateAsync("vzug.0.12345_678902.status.state");
                assert.equal(second?.val, "idle");
                // the cleanup runs right after the first polls
                for (let i = 0; i < 50 && (await harness.objects.getObjectAsync("vzug.0.99999_999999")); i++) {
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
                assert.equal(await harness.objects.getObjectAsync("vzug.0.99999_999999"), null);
                assert.equal(await harness.objects.getObjectAsync("vzug.0.99999_999999.info.model"), null);
            });
        });

        suite("With a fake AdoraWash V4000 that requires a login", getHarness => {
            /** @type {import("@iobroker/testing/build/tests/integration/lib/harness").TestHarness} */
            let harness;
            /** @type {FakeAppliance} */
            let fake;

            before(async () => {
                harness = getHarness();
                fake = new FakeAppliance(V4000, "running");
                fake.requireLogin("fake-user", "fake-secret-pw");
                await fake.start();
            });

            after(async () => {
                await fake.stop();
            });

            it("logs in with the password that admin stored encrypted", async function () {
                this.timeout(60_000);
                const instance = await harness.objects.getObjectAsync("system.adapter.vzug.0");
                assert.ok(instance);
                const password = await harness.encryptValue("fake-secret-pw");
                assert.notEqual(password, "fake-secret-pw");
                instance.native.appliances = [{ host: fake.host, username: "fake-user", password }];
                await harness.objects.setObjectAsync("system.adapter.vzug.0", instance);
                await harness.startAdapterAndWait(true);

                const connection = await harness.states.getStateAsync("vzug.0.info.connection");
                assert.equal(connection?.val, true);
                const reachable = await harness.states.getStateAsync("vzug.0.12345_678901.info.reachable");
                assert.equal(reachable?.val, true);
            });
        });
        suite("With a fake AdoraDish V6000", getHarness => {
            /** @type {import("@iobroker/testing/build/tests/integration/lib/harness").TestHarness} */
            let harness;
            /** @type {FakeAppliance} */
            let fake;

            before(async () => {
                harness = getHarness();
                fake = new FakeAppliance(DISH, "idle");
                await fake.start();
            });

            after(async () => {
                await fake.stop();
            });

            it("creates the program folders and sends a program", async function () {
                this.timeout(60_000);
                const instance = await harness.objects.getObjectAsync("system.adapter.vzug.0");
                assert.ok(instance);
                instance.native.appliances = [{ host: fake.host }];
                await harness.objects.setObjectAsync("system.adapter.vzug.0", instance);
                await harness.startAdapterAndWait(true);

                const eco = await harness.objects.getObjectAsync("vzug.0.46126_182263.program.50");
                assert.equal(eco?.type, "folder");
                assert.equal(eco?.common.name.de, "Eco");
                const dryPlus = await harness.states.getStateAsync("vzug.0.46126_182263.program.50.dryPlus");
                assert.equal(dryPlus?.val, false);

                await harness.states.setStateAsync("vzug.0.46126_182263.program.50.send", { val: true, ack: false });
                for (let i = 0; i < 50 && fake.writes.length === 0; i++) {
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
                assert.equal(fake.writes[0]?.command, "setProgram");
                assert.equal(JSON.parse(fake.writes[0]?.value ?? "{}").id, 50);
                const start = await harness.objects.getObjectAsync("vzug.0.46126_182263.program.50.start");
                assert.equal(start, null, "no start button without Remote start");
            });
        });

        suite("With a fake AdoraDish V6000 and Remote start allowed", getHarness => {
            /** @type {import("@iobroker/testing/build/tests/integration/lib/harness").TestHarness} */
            let harness;
            /** @type {FakeAppliance} */
            let fake;

            before(async () => {
                harness = getHarness();
                fake = new FakeAppliance(DISH, "idle");
                await fake.start();
            });

            after(async () => {
                await fake.stop();
            });

            it("sends and starts a program", async function () {
                this.timeout(60_000);
                const instance = await harness.objects.getObjectAsync("system.adapter.vzug.0");
                assert.ok(instance);
                instance.native.appliances = [{ host: fake.host, remoteStart: true }];
                await harness.objects.setObjectAsync("system.adapter.vzug.0", instance);
                await harness.startAdapterAndWait(true);

                const start = await harness.objects.getObjectAsync("vzug.0.46126_182263.program.50.start");
                assert.equal(start?.common.role, "button.start");
                fake.clearRequests();
                await harness.states.setStateAsync("vzug.0.46126_182263.program.50.start", { val: true, ack: false });
                for (let i = 0; i < 50 && fake.writes.length < 2; i++) {
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
                assert.deepEqual(
                    fake.writes.map(w => JSON.parse(w.value ?? "{}")).map(v => v.id ?? v.status),
                    [50, "active"],
                );
            });
        });

        suite("With a fake CombairSteamer V6000 (oven)", getHarness => {
            /** @type {import("@iobroker/testing/build/tests/integration/lib/harness").TestHarness} */
            let harness;
            /** @type {FakeAppliance} */
            let fake;

            before(async () => {
                harness = getHarness();
                fake = new FakeAppliance(STEAMER, "idle");
                await fake.start();
            });

            after(async () => {
                await fake.stop();
            });

            it("creates the Zones and switches the oven light", async function () {
                this.timeout(60_000);
                const instance = await harness.objects.getObjectAsync("system.adapter.vzug.0");
                assert.ok(instance);
                instance.native.appliances = [{ host: fake.host }];
                await harness.objects.setObjectAsync("system.adapter.vzug.0", instance);
                await harness.startAdapterAndWait(true);

                const device = "vzug.0.40695_200742";
                for (const zone of ["cookingChamber1", "countdown1", "warmingDrawer1"]) {
                    const channel = await harness.objects.getObjectAsync(`${device}.zones.${zone}`);
                    assert.equal(channel?.type, "channel", zone);
                }
                const drawer = await harness.states.getStateAsync(`${device}.zones.warmingDrawer1.duration`);
                assert.equal(drawer?.val, 120);

                await harness.states.setStateAsync(`${device}.zones.cookingChamber1.light`, { val: true, ack: false });
                for (let i = 0; i < 50 && fake.writes.length === 0; i++) {
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
                assert.equal(fake.writes[0]?.command, "setProgram");
                assert.deepEqual(JSON.parse(fake.writes[0]?.value ?? "{}"), { zone: "cookingChamber1", light: true });
            });
        });
    },
});
