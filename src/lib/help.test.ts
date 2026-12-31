import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COMMANDS, HELP } from "./help.ts";

/** The commands of the switch in `answerMessage` of src/main.ts. */
function commandsOfMain(): string[] {
    const source = readFileSync(join(__dirname, "../main.ts"), "utf8");
    const start = source.indexOf("private async answerMessage(");
    assert.ok(start >= 0, "answerMessage exists");
    const end = source.indexOf("\n    }", start);
    return [...source.slice(start, end).matchAll(/case "([^"]+)":/g)].map(m => m[1]);
}

describe("help", () => {
    it("lists exactly the commands answerMessage answers", () => {
        assert.deepEqual(COMMANDS.map(c => c.command).sort(), commandsOfMain().sort());
    });

    it("lists every command once", () => {
        const names = COMMANDS.map(c => c.command);
        assert.equal(new Set(names).size, names.length);
    });

    it("marks all commands as read-only: none of them changes anything", () => {
        assert.deepEqual(
            COMMANDS.filter(c => c.write).map(c => c.command),
            [],
        );
    });

    it("names every command", () => {
        for (const { command } of COMMANDS) {
            assert.ok(HELP.includes(command), command);
        }
    });

    it("keeps the lines short", () => {
        for (const line of HELP.split("\n")) {
            assert.ok(line.length <= 120, line);
        }
    });

    it("has the sections of the ioBroker help documentation in their order", () => {
        const sections = ["Commands (sendTo vzug.0):", "States (vzug.0.*):", "How to talk to the user:"];
        const positions = sections.map(s => HELP.indexOf(s));
        assert.ok(
            positions.every(p => p > 0),
            String(positions),
        );
        assert.deepEqual(
            [...positions].sort((a, b) => a - b),
            positions,
        );
        assert.match(HELP, /searchAppliances.*for the settings, not for agents/);
    });

    it("names the main states", () => {
        for (const id of [
            "info.reachable",
            "info.refresh",
            "info.vzugHomeMode",
            "status.state",
            "status.endTime",
            "settings.",
            "firmware.install",
            "zones.",
            "program.",
        ]) {
            assert.ok(HELP.includes(id), id);
        }
    });

    it("tells agents to start an appliance remotely only on the user's explicit request", () => {
        const howTo = HELP.slice(HELP.indexOf("How to talk to the user:"));
        assert.match(howTo, /Never start an appliance remotely \(program\.<id>\.start\) without the user's explicit/);
    });
});
