/**
 * Names of Programs by their ID, from the bundled table (see `program-table.ts`).
 */
import { PROGRAM_KEYS, PROGRAM_NAMES } from "./program-table.ts";
import { PROGRAM_TEXTS } from "./program-texts.ts";
import type { Translated } from "./texts.ts";

/**
 * Returns the name of a Program: from the table in all languages, else the name the Appliance reports,
 * else "Program <id>" in all languages.
 *
 * @param id - Program ID
 * @param reportedName - The name the Appliance reports for it, if any
 */
export function programName(id: number, reportedName?: string): ioBroker.StringOrTranslated {
    const key = PROGRAM_KEYS[id];
    const known = key === undefined ? undefined : PROGRAM_NAMES[key];
    if (known) {
        return { ...known };
    }
    if (reportedName?.trim()) {
        return reportedName.trim();
    }
    const fallback = {} as Translated;
    for (const [lang, word] of Object.entries(PROGRAM_TEXTS.program)) {
        fallback[lang as keyof Translated] = `${word} ${id}`;
    }
    return fallback;
}
