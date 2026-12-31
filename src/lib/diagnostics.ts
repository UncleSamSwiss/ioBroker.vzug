/**
 * Diagnostics: collects the raw answers of all read commands of one Appliance, so an owner of an unsupported
 * or misbehaving Appliance can paste them into a GitHub issue.
 *
 * Answers are named like the fixture files of the tests (`<component>_<command>[_<value>_].json`, see
 * DEVELOPMENT.md), so a report can become a fixture folder. Serial number, MAC address and device UUID are
 * replaced with fake values everywhere (also inside texts), the user's name of the Appliance and the given
 * secrets (address, credentials) with `**REDACTED**`. Only read commands are sent.
 */
import { ApplianceError, isRecord, type ApplianceClient, type Component } from "./appliance-client.ts";
import { ALL_MODES } from "./cooling.ts";
import type { Translated } from "./texts.ts";

/** One read command. */
export interface DiagnosticsRead {
    component: Component;
    command: string;
    /** The `value` parameter; objects are sent as compact JSON. */
    value?: string | Record<string, unknown>;
}

/** The answers collected so far, by fixture file name. */
export type DiagnosticsAnswers = ReadonlyMap<string, unknown>;

/**
 * One step of the collection: returns the reads to send, based on the answers of the earlier steps.
 * Add new read commands to `DIAGNOSTICS_STEPS` (fixed ones to the first step).
 */
export type DiagnosticsStep = (answers: DiagnosticsAnswers) => DiagnosticsRead[];

const ai = (command: string): DiagnosticsRead => ({ component: "ai", command });
const hh = (command: string, value?: DiagnosticsRead["value"]): DiagnosticsRead => ({
    component: "hh",
    command,
    value,
});

/** The read commands, in the order they are sent. Never put a write (`set*`, `do*`, `checkUpdate`) here. */
export const DIAGNOSTICS_STEPS: DiagnosticsStep[] = [
    (): DiagnosticsRead[] => [
        ai("getAPIVersion"),
        ai("getModelDescription"),
        ai("getMacAddress"),
        ai("getDeviceStatus"),
        ai("getFWVersion"),
        ai("getUpdateStatus"),
        ai("getCloudStatus"),
        ai("getLastPUSHNotifications"),
        hh("getAPIVersion"),
        hh("getDeviceInfo"),
        hh("getDeviceStatus"),
        hh("getFWVersion"),
        hh("getZHMode"),
        hh("getEcoInfo"),
        hh("getInstalledFeatures"),
        hh("getAllProgramIds"),
        hh("getProgram"),
        hh("getCategories"),
        // Modes of fridges and wine coolers (Zones and hob cooking Zones come with getProgram)
        ...ALL_MODES.map(mode => hh(`getcmd${mode}`)),
        // OptiDos from hh API 1.12 on
        ...["DETERGENT_A", "DETERGENT_B", "DOSAGE_A", "DOSAGE_B"].map(id => hh("getUserSettings", { id })),
        // OptiDos before hh API 1.12 (not listed in the categories)
        ...["detergentAneutral", "detergentBneutral", "dosageA", "dosageB"].map(key => hh("getCommand", key)),
    ],
    (answers: DiagnosticsAnswers): DiagnosticsRead[] =>
        stringsOf(answers.get(fileNameOf(hh("getCategories")))).flatMap(category => [
            hh("getCategory", category),
            hh("getCommands", category),
        ]),
    (answers: DiagnosticsAnswers): DiagnosticsRead[] => {
        const categories = stringsOf(answers.get(fileNameOf(hh("getCategories"))));
        const keys = categories.flatMap(category => stringsOf(answers.get(fileNameOf(hh("getCommands", category)))));
        return keys.map(key => hh("getCommand", key));
    },
    (answers: DiagnosticsAnswers): DiagnosticsRead[] => {
        const ids = answers.get(fileNameOf(hh("getAllProgramIds")));
        return Array.isArray(ids) ? ids.filter(id => typeof id === "number").map(id => hh("getProgram", { id })) : [];
    },
];

/** Fake values that replace the Appliance's identifiers. */
export const FAKE_SERIAL = "00000 000000";
export const FAKE_MAC = "00:00:00:00:00:00";
export const FAKE_UUID = "0000000";
const REDACTED = "**REDACTED**";

/** Keys whose (string) value is the serial number, the device UUID or the user's name of the Appliance. */
const SERIAL_KEYS = new Set(["Serial", "serialNumber", "fn"]);
const UUID_KEYS = new Set(["deviceUuid"]);
const NAME_KEYS = new Set(["DeviceName"]);

/**
 * The fixture file name of a read: `<component>_<command>[_<value, non-alphanumerics replaced by _>_].json`.
 *
 * @param read - The read command
 */
export function fileNameOf(read: DiagnosticsRead): string {
    if (read.value === undefined) {
        return `${read.component}_${read.command}.json`;
    }
    const value = typeof read.value === "string" ? read.value : JSON.stringify(read.value);
    return `${read.component}_${read.command}_${value.replace(/[^A-Za-z0-9]/g, "_")}_.json`;
}

/**
 * Collects the answers of all read commands and returns them anonymized as JSON text.
 *
 * @param client - Client of the Appliance (the caller closes it)
 * @param secrets - Texts that must not appear in the result (address, username, password)
 * @param steps - The read commands (default `DIAGNOSTICS_STEPS`)
 */
export async function collectDiagnostics(
    client: ApplianceClient,
    secrets: string[],
    steps: DiagnosticsStep[] = DIAGNOSTICS_STEPS,
): Promise<string> {
    const answers = new Map<string, unknown>();
    let answered = false;
    for (const step of steps) {
        for (const read of step(answers)) {
            const name = fileNameOf(read);
            if (answers.has(name)) {
                continue;
            }
            try {
                const text = await client.commandText(read.component, read.command, { value: read.value });
                answers.set(name, parseAnswer(text));
                answered = true;
            } catch (e) {
                // Without a single answer, the address or the login is wrong: stop instead of trying every read
                if (!answered && e instanceof ApplianceError && e.kind === "unreachable") {
                    throw new ApplianceError("unreachable", "The Appliance did not answer");
                }
                if (!answered && e instanceof ApplianceError && e.kind === "authFailed") {
                    throw e;
                }
                answers.set(name, errorAnswer(e));
            }
        }
    }
    const report = { answers: Object.fromEntries(answers) };
    return JSON.stringify(anonymize(report, secrets), null, 2);
}

/** Answer of the `diagnostics` message that the sendTo button of the settings understands. */
export type DiagnosticsAnswer = { copyDialog: { title: Translated; text: string; type: "json" } } | { error: string };

const TITLE: Translated = {
    en: "Diagnostics",
    de: "Diagnose",
    ru: "Диагностика",
    pt: "Diagnóstico",
    nl: "Diagnose",
    fr: "Diagnostic",
    it: "Diagnostica",
    es: "Diagnóstico",
    pl: "Diagnostyka",
    uk: "Діагностика",
    "zh-cn": "诊断",
};

/** Error texts of the message; they are keys of `admin/i18n`, so admin shows them translated. */
const NO_HOST = "Enter the IP address or host name of the appliance first";
const NO_ANSWER = "The appliance did not answer: check the IP address and save the settings";
const LOGIN_REJECTED = "The appliance rejected the login: check username and password and save the settings";

/**
 * Answers the message `diagnostics` (`{ host }`) of the settings page.
 *
 * @param message - The message payload
 * @param run - Collects the diagnostics of a host
 */
export async function answerDiagnosticsMessage(
    message: unknown,
    run: (host: string) => Promise<string>,
): Promise<DiagnosticsAnswer> {
    const host = isRecord(message) && typeof message.host === "string" ? message.host.trim() : "";
    if (host === "") {
        return { error: NO_HOST };
    }
    try {
        return { copyDialog: { title: TITLE, text: await run(host), type: "json" } };
    } catch (e) {
        if (e instanceof ApplianceError && e.kind === "unreachable") {
            return { error: NO_ANSWER };
        }
        if (e instanceof ApplianceError && e.kind === "authFailed") {
            return { error: LOGIN_REJECTED };
        }
        return { error: e instanceof Error ? e.message : String(e) };
    }
}

function parseAnswer(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return text.trim();
    }
}

/**
 * An error in the form the Appliance sends it (`{"error":{"code":404}}`), or the message of a failed request.
 *
 * @param e - The error of the request
 */
function errorAnswer(e: unknown): unknown {
    if (e instanceof ApplianceError && e.code !== undefined) {
        return { error: { code: e.code } };
    }
    return { error: { message: e instanceof Error ? e.message : String(e) } };
}

/**
 * Replaces the identifiers of the Appliance and the secrets everywhere in the report.
 *
 * @param report - The collected answers
 * @param secrets - Texts to redact
 */
function anonymize(report: unknown, secrets: string[]): unknown {
    const serials = new Set<string>();
    const uuids = new Set<string>();
    const macs = new Set<string>();
    const names = new Set<string>();
    collectIdentifiers(report, { serials, uuids, names });
    if (isRecord(report) && isRecord(report.answers)) {
        const mac = report.answers[fileNameOf(ai("getMacAddress"))];
        if (typeof mac === "string" && mac !== "") {
            macs.add(mac);
        }
    }

    const replacements: [RegExp, string][] = [];
    const add = (texts: Iterable<string>, replacement: string): void => {
        for (const text of texts) {
            if (text.trim() !== "") {
                replacements.push([wholeWord(text), replacement]);
            }
        }
    };
    add([...secrets, ...[...secrets].map(hostWithoutPort)], REDACTED);
    add([...names], REDACTED);
    add(
        [...serials].flatMap(s => [s, s.replace(/\s+/g, ""), s.replace(/\s+/g, "_")]),
        FAKE_SERIAL,
    );
    add(
        [...macs].flatMap(m => {
            const bare = m.replace(/[^0-9A-Fa-f]/g, "");
            return [m, m.replace(/:/g, "-"), bare];
        }),
        FAKE_MAC,
    );
    add([...uuids], FAKE_UUID);
    // longest first, so a serial without spaces doesn't break the replacement of the one with spaces
    replacements.sort((a, b) => b[0].source.length - a[0].source.length);

    return mapStrings(report, text => replacements.reduce((t, [pattern, fake]) => t.replace(pattern, fake), text));
}

function collectIdentifiers(
    value: unknown,
    found: { serials: Set<string>; uuids: Set<string>; names: Set<string> },
): void {
    if (Array.isArray(value)) {
        value.forEach(item => collectIdentifiers(item, found));
    } else if (isRecord(value)) {
        for (const [key, item] of Object.entries(value)) {
            if (typeof item === "string" && item !== "") {
                if (SERIAL_KEYS.has(key)) {
                    found.serials.add(item);
                } else if (UUID_KEYS.has(key)) {
                    found.uuids.add(item);
                } else if (NAME_KEYS.has(key)) {
                    found.names.add(item);
                }
            }
            collectIdentifiers(item, found);
        }
    }
}

function mapStrings(value: unknown, map: (text: string) => string): unknown {
    if (typeof value === "string") {
        return map(value);
    }
    if (Array.isArray(value)) {
        return value.map(item => mapStrings(item, map));
    }
    if (isRecord(value)) {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [map(key), mapStrings(item, map)]));
    }
    return value;
}

/**
 * A case-insensitive pattern for the text that doesn't match inside a longer word or number.
 *
 * @param text - The text to find
 */
function wholeWord(text: string): RegExp {
    const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, "gi");
}

function hostWithoutPort(host: string): string {
    return host.replace(/^https?:\/\//i, "").replace(/:\d+$/, "");
}

function stringsOf(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item !== "") : [];
}
