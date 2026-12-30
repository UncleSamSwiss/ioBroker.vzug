import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { realTimer } from "../../test/lib/test-adapter.ts";
import { searchAppliances, tableOf } from "./appliance-search.ts";

const V4000 = join(__dirname, "../../test/fixtures/adorawash-v4000");

describe("searchAppliances", () => {
    let first: FakeAppliance;
    let second: FakeAppliance;

    beforeEach(async () => {
        first = new FakeAppliance(V4000, "running");
        second = new FakeAppliance(V4000, "second-idle");
        await first.start();
        await second.start();
    });

    afterEach(async () => {
        await first.stop();
        await second.stop();
    });

    it("adds found Appliances to the table with model and serial number", async () => {
        const answer = await searchAppliances([], {
            setTimer: realTimer,
            discover: () => Promise.resolve([first.host]),
        });

        assert.deepEqual(answer, {
            native: {
                appliances: [{ host: first.host, username: "", password: "", name: "AdoraWash V4000 (12345 678901)" }],
            },
            result: "searchFound",
            args: ["1", "1"],
        });
    });

    it("keeps the rows of the table and marks found Appliances that are already in it", async () => {
        const configured = { host: first.host, username: "user", password: "secret" };
        const other = { host: "192.0.2.50", username: "", password: "" };

        const answer = await searchAppliances([configured, other], {
            setTimer: realTimer,
            discover: () => Promise.resolve([second.host, first.host]),
        });

        assert.deepEqual(answer, {
            native: {
                appliances: [
                    { ...configured, name: "AdoraWash V4000 (12345 678901)" },
                    other,
                    { host: second.host, username: "", password: "", name: "AdoraWash V4000 (12345 678902)" },
                ],
            },
            result: "searchFoundConfigured",
            args: ["2", "1", first.host],
        });
    });

    it("lists every found Appliance that is already in the table", async () => {
        const rows = [{ host: first.host }, { host: `http://${second.host}/` }];

        const answer = await searchAppliances(rows, {
            setTimer: realTimer,
            discover: () => Promise.resolve([first.host, second.host]),
        });

        assert.equal(answer.result, "searchFoundConfigured");
        assert.deepEqual(answer.args, ["2", "0", `${first.host}, http://${second.host}/`]);
    });

    it("adds an Appliance that doesn't tell its model with its address only", async () => {
        first.requireLogin("user", "secret");

        const answer = await searchAppliances([], {
            setTimer: realTimer,
            discover: () => Promise.resolve([first.host]),
        });

        assert.deepEqual(answer.native, {
            appliances: [{ host: first.host, username: "", password: "", name: "" }],
        });
    });

    it("leaves the table alone when no Appliance answers", async () => {
        const answer = await searchAppliances([{ host: first.host }], {
            setTimer: realTimer,
            discover: () => Promise.resolve([]),
        });

        assert.deepEqual(answer, { result: "searchNothingFound" });
    });

    it("answers within the time limit when an Appliance doesn't answer its HTTP requests", async () => {
        first.delayMs = 5_000;
        const start = Date.now();

        const answer = await searchAppliances([], {
            setTimer: realTimer,
            discover: () => Promise.resolve([first.host]),
            identifyTimeoutMs: 300,
        });

        assert.ok(Date.now() - start < 1_000, "the search ends after the time limit");
        assert.deepEqual(answer.native, {
            appliances: [{ host: first.host, username: "", password: "", name: "" }],
        });
    });
});

describe("tableOf", () => {
    it("reads the Appliance table from the message of the settings page", () => {
        const rows = [{ host: "192.0.2.10", username: "", password: "" }];

        assert.deepEqual(tableOf({ appliances: rows }), rows);
    });

    it("treats a missing or broken table as empty and skips rows without a host", () => {
        assert.deepEqual(tableOf(undefined), []);
        assert.deepEqual(tableOf({ appliances: "nonsense" }), []);
        assert.deepEqual(tableOf({ appliances: [null, { host: 5 }, { host: "192.0.2.10" }] }), [
            { host: "192.0.2.10" },
        ]);
    });
});
