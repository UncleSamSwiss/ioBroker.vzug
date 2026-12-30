import assert from "node:assert/strict";
import { programName } from "./program-names.ts";
import { PROGRAM_NAMES } from "./program-table.ts";

const LANGUAGES = ["en", "de", "ru", "pt", "nl", "fr", "it", "es", "pl", "uk", "zh-cn"];

describe("Program names", () => {
    it("names known programs from the table in all languages", () => {
        const eco = programName(3021) as Record<string, string>;
        assert.equal(eco.en, "eco 40-60");
        assert.deepEqual(Object.keys(eco).sort(), [...LANGUAGES].sort());
        assert.equal((programName(4) as Record<string, string>).de, "Heissluft");
        assert.equal((programName(4, "Something else") as Record<string, string>).fr, "Air chaud");
    });

    it("uses the name the Appliance reports for unknown programs", () => {
        assert.equal(programName(123456, " Spezial "), "Spezial");
    });

    it('names unknown programs without a reported name "Program <id>"', () => {
        const name = programName(123456) as Record<string, string>;
        assert.equal(name.en, "Program 123456");
        assert.equal(name.de, "Programm 123456");
        assert.equal(Object.keys(name).length, 11);
    });

    it("has every name in all 11 languages", () => {
        for (const [key, names] of Object.entries(PROGRAM_NAMES)) {
            for (const lang of LANGUAGES) {
                assert.ok(names[lang as keyof typeof names]?.trim(), `${key} ${lang}`);
            }
        }
    });
});
