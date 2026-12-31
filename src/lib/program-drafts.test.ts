import assert from "node:assert/strict";
import { draftParameters, programCommand, setProgramRequests, validDraftValue } from "./program-drafts.ts";

describe("Program drafts", () => {
    it("turns an oven temperature and duration range into numbers with units", () => {
        const [temp, duration] = draftParameters({
            id: 4,
            temp: { set: 180, min: 30, max: 250 },
            duration: { set: 3600, min: 60, max: 43200 },
        });
        assert.equal(temp.key, "temp");
        assert.equal(temp.common.role, "level.temperature");
        assert.equal(temp.common.unit, "°C");
        assert.equal(temp.defaultValue, 180);
        assert.equal(duration.common.unit, "s");
        assert.equal(duration.common.min, 60);
        assert.equal(duration.defaultValue, 3600);
    });

    it("offers options other than on/off as a list", () => {
        const [level] = draftParameters({ id: 1, level: { set: 2, options: [1, 2, 3] } });
        assert.equal(level.common.type, "number");
        assert.equal(level.common.role, "level");
        assert.deepEqual(level.common.states, { 1: "1", 2: "2", 3: "3" });
        assert.equal(level.defaultValue, 2);
        assert.equal(validDraftValue(level, 3), 3);
        assert.equal(validDraftValue(level, "1"), 1);
        assert.equal(validDraftValue(level, 7), 2);
    });

    it("offers text options as a writable text list", () => {
        const [mode] = draftParameters({ id: 1, mode: { set: "eco", options: ["eco", "intensive"] } });
        assert.equal(mode.common.type, "string");
        assert.equal(mode.common.role, "text");
        assert.equal(mode.common.write, true);
        assert.deepEqual(mode.common.states, { eco: "eco", intensive: "intensive" });
    });

    it("keeps numbers within min and max on the step, and falls back to the default for invalid values", () => {
        const [delay] = draftParameters({ id: 50, starttime: { min: 0, max: 86400, step: 600 } });
        assert.equal(delay.defaultValue, 0);
        assert.equal(validDraftValue(delay, 100_000), 86400);
        assert.equal(validDraftValue(delay, -5), 0);
        assert.equal(validDraftValue(delay, 899), 600);
        assert.equal(validDraftValue(delay, "1200"), 1200);
        assert.equal(validDraftValue(delay, true), 0);
    });

    it("leaves out a start delay of 0", () => {
        assert.deepEqual(programCommand(86, { starttime: 0, rinsePlus: false }), { id: 86, rinsePlus: false });
        assert.deepEqual(programCommand(86, { starttime: 7200 }), { id: 86, starttime: 7200 });
    });

    it("sends OptiStart only with a start delay", () => {
        assert.deepEqual(programCommand(50, { starttime: 0, optiStart: true, rinsePlus: false }), {
            id: 50,
            rinsePlus: false,
        });
        assert.deepEqual(programCommand(50, { optiStart: false }), { id: 50 });
        assert.deepEqual(programCommand(50, { starttime: 3600, optiStart: false }), {
            id: 50,
            starttime: 3600,
            optiStart: false,
        });
    });

    it("sends the whole object from hh API 1.5 on", () => {
        const command = { id: 4, temp: 180, duration: 3600, light: true };
        assert.deepEqual(setProgramRequests(command, "1.5.0"), [command]);
        assert.deepEqual(setProgramRequests(command, "1.11.0"), [command]);
    });

    it("sends one value per request in the V-ZUG app's order before hh API 1.5", () => {
        const command = { temp: 180, id: 4, light: true, duration: 3600, probetemp: 0 };
        assert.deepEqual(setProgramRequests(command, "1.4.2"), [{ id: 4 }, { duration: 3600 }, { temp: 180 }]);
        assert.deepEqual(setProgramRequests(command, undefined), [{ id: 4 }, { duration: 3600 }, { temp: 180 }]);
    });
});
