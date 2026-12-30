import assert from "node:assert/strict";
import { parseRemainingMinutes } from "./program-status.ts";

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
