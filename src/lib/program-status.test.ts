import assert from "node:assert/strict";
import { deriveProgramStatus, parseRemainingMinutes } from "./program-status.ts";

describe("parseRemainingMinutes", () => {
    it("reads hours and minutes", () => {
        assert.equal(parseRemainingMinutes("0h02"), 2);
        assert.equal(parseRemainingMinutes("2h05"), 125);
        assert.equal(parseRemainingMinutes("0h00"), 0);
    });

    it("returns null when there is no end time", () => {
        assert.equal(parseRemainingMinutes(""), null);
        assert.equal(parseRemainingMinutes("--"), null);
    });
});

describe("deriveProgramStatus", () => {
    // recorded from an AdoraDish V4000 with Eco sent and waiting to be started
    const device = {
        DeviceName: "",
        Serial: "00000 000000",
        Inactive: "false",
        Program: "",
        Status: "",
        ProgramEnd: { End: "", EndType: "0" },
        deviceUuid: "0000000",
    };

    it("shows a selected program that waits to be started as idle", () => {
        const status = deriveProgramStatus(device, [{ id: 50, status: "selected", duration: { set: 21300 } }]);
        assert.equal(status.state, "idle");
        assert.equal(status.remainingMinutes, null);
    });

    it("shows an active program as running", () => {
        const status = deriveProgramStatus(device, [{ id: 50, status: "active", duration: { act: 600 } }]);
        assert.equal(status.state, "running");
        assert.equal(status.remainingMinutes, 10);
    });
});
