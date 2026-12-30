import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { createTestAdapter } from "../../test/lib/test-adapter.ts";
import { ApplianceManager, type ApplianceOptions } from "./appliance-manager.ts";

const V4000 = join(__dirname, "../../test/fixtures/adorawash-v4000");
const INTERVALS = { runningMs: 30_000, idleMs: 60_000, unreachableMs: 300_000 };

interface Report {
    answers: Record<string, unknown>;
}

/**
 * Reads a fixture file the way the Appliance sends it: JSON if it parses, else the text.
 *
 * @param scenario - Scenario folder
 * @param file - File name
 */
async function fixture(scenario: string, file: string): Promise<unknown> {
    const text = await readFile(join(V4000, scenario, file), "utf8");
    try {
        return JSON.parse(text);
    } catch {
        return text.trim();
    }
}

describe("Diagnostics of an AdoraWash V4000", () => {
    let fake: FakeAppliance;
    let manager: ApplianceManager;

    async function diagnostics(row: ApplianceOptions = { host: fake.host }): Promise<{ text: string; report: Report }> {
        manager = new ApplianceManager(createTestAdapter().port, {
            appliances: [row],
            intervals: INTERVALS,
            retryDelayMs: 0,
        });
        const text = await manager.diagnostics(row.host);
        return { text, report: JSON.parse(text) as Report };
    }

    beforeEach(async () => {
        fake = new FakeAppliance(V4000, "running");
        await fake.start();
    });

    afterEach(async () => {
        manager?.stop();
        await fake.stop();
    });

    it("contains the answer of every read command, named like a fixture file", async () => {
        const { report } = await diagnostics();
        const files = (await readdir(join(V4000, "running"))).filter(f => f !== "scenario.json");
        for (const file of files) {
            assert.ok(file in report.answers, `${file} is in the diagnostics`);
        }
        assert.deepEqual(report.answers["hh_getEcoInfo.json"], await fixture("running", "hh_getEcoInfo.json"));
        assert.deepEqual(
            report.answers["hh_getCommand_spinningXat_.json"],
            await fixture("running", "hh_getCommand_spinningXat_.json"),
        );
        assert.equal(report.answers["ai_getModelDescription.json"], "AdoraWash V4000");
        assert.deepEqual(report.answers["hh_getUserSettings___id___DETERGENT_A___.json"], { error: { code: 404 } });
    });

    it("sends only read commands", async () => {
        await diagnostics();
        assert.deepEqual(fake.writes, []);
        for (const request of fake.requests) {
            assert.match(request.command, /^get/, `${request.command} is a read`);
        }
    });

    it("replaces serial number, MAC address and device UUID with fake values", async () => {
        const { text, report } = await diagnostics();
        for (const real of [
            "12345 678901",
            "12345678901",
            "12345_678901",
            "FC:1B:FF:00:00:01",
            "fc:1b:ff:00:00:01",
            "FC1BFF000001",
            "1000001",
        ]) {
            assert.ok(!text.toLowerCase().includes(real.toLowerCase()), `${real} is not in the diagnostics`);
        }
        const deviceInfo = report.answers["hh_getDeviceInfo.json"] as Record<string, unknown>;
        assert.equal(deviceInfo.serialNumber, "00000 000000");
        assert.equal(deviceInfo.articleNumber, "1104200001");
        assert.equal((report.answers["hh_getFWVersion.json"] as Record<string, unknown>).fn, "00000 000000");
        const aiStatus = report.answers["ai_getDeviceStatus.json"] as Record<string, unknown>;
        assert.equal(aiStatus.Serial, "00000 000000");
        assert.equal(aiStatus.deviceUuid, "0000000");
        assert.equal(report.answers["ai_getMacAddress.json"], "00:00:00:00:00:00");
    });

    it("also replaces them inside texts", async () => {
        fake.failNext("ai", "getLastPUSHNotifications", {
            status: 200,
            body: '[{"date":"2026-12-30T16:28:57Z","message":"Appliance 12345 678901 (FC:1B:FF:00:00:01) is ready"}]',
        });
        const { report } = await diagnostics();
        assert.deepEqual(report.answers["ai_getLastPUSHNotifications.json"], [
            { date: "2026-12-30T16:28:57Z", message: "Appliance 00000 000000 (00:00:00:00:00:00) is ready" },
        ]);
    });

    it("never contains the address or the credentials of the Appliance", async () => {
        const row = { host: fake.host, username: "diag-user", password: "diag-s3cret" };
        fake.failNext("ai", "getLastPUSHNotifications", {
            status: 200,
            body: `[{"date":"2026-12-30T16:28:57Z","message":"diag-user diag-s3cret ${fake.host}"}]`,
        });
        const { text } = await diagnostics(row);
        for (const secret of ["diag-user", "diag-s3cret", fake.host]) {
            assert.ok(!text.includes(secret), `${secret} is not in the diagnostics`);
        }
    });

    it("fails with a clear error when the Appliance doesn't answer", async () => {
        const host = fake.host;
        await fake.stop();
        manager = new ApplianceManager(createTestAdapter().port, {
            appliances: [{ host }],
            intervals: INTERVALS,
            retryDelayMs: 0,
        });
        await assert.rejects(manager.diagnostics(host), /did not answer/);
    });
});
