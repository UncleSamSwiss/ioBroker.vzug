import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { createTestAdapter, type TestAdapter } from "../../test/lib/test-adapter.ts";
import { ApplianceManager } from "./appliance-manager.ts";
import { healthFindings } from "./health.ts";

const V4000 = join(__dirname, "../../test/fixtures/adorawash-v4000");
const DEVICE = "12345_678901";
const SUBJECT = `vzug.0.${DEVICE}`;
const INTERVALS = { runningMs: 30_000, idleMs: 60_000, unreachableMs: 300_000 };

describe("getHealth of the ApplianceManager", () => {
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

    async function pressRefresh(m: ApplianceManager): Promise<void> {
        const { id, state } = await t.userWrites(`${DEVICE}.info.refresh`, true);
        await m.handleStateChange(id, state);
    }

    function english(text: ioBroker.StringOrTranslated): string {
        return typeof text === "string" ? text : text.en;
    }

    beforeEach(async () => {
        fake = new FakeAppliance(V4000, "idle");
        await fake.start();
        t = createTestAdapter();
    });

    afterEach(async () => {
        manager?.stop();
        manager = undefined;
        await fake.stop();
    });

    it("reports no findings when everything is fine", async () => {
        const m = await startManager();
        assert.deepEqual(await m.getHealth(), []);
    });

    it("reports the errors on the display until they are gone", async () => {
        const m = await startManager();
        fake.setScenario("display-errors");
        await pressRefresh(m);
        const findings = await m.getHealth();
        assert.equal(findings.length, 1);
        const [finding] = findings;
        assert.equal(finding.check, "displayErrors");
        assert.equal(finding.severity, "warning");
        assert.equal(finding.lens, "devices");
        assert.equal(finding.subject, SUBJECT);
        assert.match(english(finding.message), /AdoraWash V4000/);
        assert.match(english(finding.message), /E12, E36/);

        fake.setScenario("idle");
        await pressRefresh(m);
        assert.deepEqual(await m.getHealth(), []);
    });

    it("reports an available firmware update until it is installed", async () => {
        fake.setScenario("update-available");
        const m = await startManager();
        const findings = await m.getHealth();
        assert.equal(findings.length, 1);
        const [finding] = findings;
        assert.equal(finding.check, "firmwareUpdate");
        assert.equal(finding.severity, "info");
        assert.equal(finding.lens, "devices");
        assert.equal(finding.subject, SUBJECT);
        assert.match(english(finding.message), /AdoraWash V4000/);
        assert.match(english(finding.message), /firmware\.install/);

        fake.setScenario("idle");
        await pressRefresh(m);
        assert.deepEqual(await m.getHealth(), []);
    });

    it("reports a V-ZUG-Home mode that doesn't allow to operate until it does", async () => {
        const m = await startManager();
        fake.setScenario("display-only");
        await pressRefresh(m);
        assert.equal(t.state(`${DEVICE}.info.vzugHomeMode`)?.val, 1);
        const findings = await m.getHealth();
        assert.equal(findings.length, 1);
        const [finding] = findings;
        assert.equal(finding.check, "vzugHomeMode");
        assert.equal(finding.severity, "warning");
        assert.equal(finding.lens, "devices");
        assert.equal(finding.subject, SUBJECT);
        assert.match(english(finding.message), /AdoraWash V4000/);
        assert.match(english(finding.message), /Operate and display/);

        fake.setScenario("idle");
        await pressRefresh(m);
        assert.deepEqual(await m.getHealth(), []);
    });

    describe("with an Appliance that requires a login", () => {
        const USERNAME = "fake-user";
        const PASSWORD = "fake-secret-pw";

        beforeEach(() => {
            fake.requireLogin(USERNAME, PASSWORD);
        });

        it("reports a rejected login of an Appliance that was never reached by its host", async () => {
            const m = await startManager({ username: USERNAME, password: "wrong" });
            const findings = await m.getHealth();
            assert.equal(findings.length, 1);
            const [finding] = findings;
            assert.equal(finding.check, "loginRejected");
            assert.equal(finding.severity, "error");
            assert.equal(finding.lens, "running");
            assert.equal(finding.subject, fake.host);
            assert.match(english(finding.message), new RegExp(fake.host.replace(/\./g, "\\.")));
            for (const text of [finding.title, finding.message]) {
                assert.doesNotMatch(JSON.stringify(text), /wrong|fake-user/);
            }
        });

        it("reports a login rejected later for the device until it is accepted again", async () => {
            const m = await startManager({ username: USERNAME, password: PASSWORD });
            assert.deepEqual(await m.getHealth(), []);
            fake.requireLogin(USERNAME, "changed-at-the-appliance");
            await pressRefresh(m);
            const findings = await m.getHealth();
            assert.deepEqual(
                findings.map(f => [f.check, f.subject]),
                [["loginRejected", SUBJECT]],
            );
            assert.match(english(findings[0].message), /AdoraWash V4000/);

            fake.requireLogin(USERNAME, PASSWORD);
            await pressRefresh(m);
            assert.deepEqual(await m.getHealth(), []);
        });
    });
});

describe("healthFindings", () => {
    const LANGUAGES = ["en", "de", "ru", "pt", "nl", "fr", "it", "es", "pl", "uk", "zh-cn"];
    const everythingWrong = {
        host: "192.168.1.50",
        deviceId: "12345_678901",
        model: "AdoraWash V4000",
        loginRejected: true,
        vzugHomeMode: 0,
        displayErrors: "E12, E36",
        firmwareUpdateAvailable: true,
    };

    it("reports one finding per kind, each with its own check", () => {
        const findings = healthFindings("vzug.0", [everythingWrong]);
        assert.deepEqual(findings.map(f => f.check).sort(), [
            "displayErrors",
            "firmwareUpdate",
            "loginRejected",
            "vzugHomeMode",
        ]);
        for (const f of findings) {
            assert.match(f.check, /^[A-Za-z0-9_-]{1,64}$/);
            assert.equal(f.subject, "vzug.0.12345_678901");
        }
    });

    it("gives title and message in all languages, short enough for admin", () => {
        for (const f of healthFindings("vzug.0", [everythingWrong])) {
            for (const [text, max] of [
                [f.title, 120],
                [f.message, 500],
            ] as const) {
                assert.ok(typeof text === "object", `${f.check} is translated`);
                assert.deepEqual(Object.keys(text).sort(), [...LANGUAGES].sort(), f.check);
                for (const lang of LANGUAGES) {
                    const s = (text as Record<string, string>)[lang];
                    assert.ok(s.length > 0 && s.length <= max, `${f.check} ${lang}: ${s.length}`);
                }
            }
            assert.match((f.message as Record<string, string>).de, /AdoraWash V4000 \(192\.168\.1\.50\)/);
        }
    });

    it("keeps the findings of two Appliances apart by their subject", () => {
        const second = { ...everythingWrong, deviceId: "12345_678902", host: "192.168.1.51" };
        const findings = healthFindings("vzug.0", [everythingWrong, second]).filter(f => f.check === "displayErrors");
        assert.deepEqual(
            findings.map(f => f.subject),
            ["vzug.0.12345_678901", "vzug.0.12345_678902"],
        );
    });
});
