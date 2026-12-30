import assert from "node:assert/strict";
import { versionAtLeast } from "./api-version.ts";

describe("versionAtLeast", () => {
    it("compares the parts as numbers", () => {
        assert.equal(versionAtLeast("1.12.0", [1, 5], "old"), true);
        assert.equal(versionAtLeast("1.5.0", [1, 5], "old"), true);
        assert.equal(versionAtLeast("1.4.9", [1, 5], "old"), false);
        assert.equal(versionAtLeast("2", [1, 5, 0], "old"), true);
        assert.equal(versionAtLeast("1.5", [1, 5, 1], "old"), false);
    });

    it("treats an unknown version as the given policy says", () => {
        assert.equal(versionAtLeast(undefined, [1, 5], "old"), false);
        assert.equal(versionAtLeast("", [1, 5], "old"), false);
        assert.equal(versionAtLeast(undefined, [1, 5], "new"), true);
        assert.equal(versionAtLeast("", [1, 5], "new"), true);
    });
});
