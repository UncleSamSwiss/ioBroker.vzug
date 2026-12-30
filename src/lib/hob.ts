/**
 * Hobs: each cooking Zone (numbered `1`, `2`, … by the Appliance, shown as A, B, …) shows its power level and
 * whether a pan stands on it. Everything is read-only: like in the V-ZUG app, a hob can only be operated at the
 * hob, so it gets no program controls, no Remote start and no stop.
 */
import type { ProgramEntry } from "./appliance-client.ts";
import type { DynamicChannel } from "./dynamic-objects.ts";
import type { Translated } from "./texts.ts";
import { numbered } from "./zone-texts.ts";
import { num, param, type ZoneHandler } from "./zones.ts";

/** The Appliance type (`getDeviceInfo.type`) of hobs. */
export const HOB_TYPE = "GK";

/**
 * Whether an Appliance type may get program controls (`program` channel, send, start, stop). Hobs never do.
 *
 * @param applianceType - `type` of `hh getDeviceInfo`, e.g. `GK`
 */
export function programControlAllowed(applianceType: string): boolean {
    return applianceType !== HOB_TYPE;
}

export const HOB_TEXTS = {
    cookingZone: {
        en: "Cooking zone",
        de: "Kochzone",
        ru: "Конфорка",
        pt: "Zona de cozedura",
        nl: "Kookzone",
        fr: "Zone de cuisson",
        it: "Zona di cottura",
        es: "Zona de cocción",
        pl: "Pole grzewcze",
        uk: "Конфорка",
        "zh-cn": "烹饪区",
    },
    level: {
        en: "Power level",
        de: "Leistungsstufe",
        ru: "Уровень мощности",
        pt: "Nível de potência",
        nl: "Vermogensniveau",
        fr: "Niveau de puissance",
        it: "Livello di potenza",
        es: "Nivel de potencia",
        pl: "Poziom mocy",
        uk: "Рівень потужності",
        "zh-cn": "功率档位",
    },
    panDetected: {
        en: "Pan detected",
        de: "Topf erkannt",
        ru: "Посуда обнаружена",
        pt: "Recipiente detetado",
        nl: "Pan gedetecteerd",
        fr: "Récipient détecté",
        it: "Pentola rilevata",
        es: "Recipiente detectado",
        pl: "Wykryto naczynie",
        uk: "Посуд виявлено",
        "zh-cn": "检测到锅具",
    },
} satisfies Record<string, Translated>;

/**
 * The letter the hob shows for a Zone: `1` → `A`, `2` → `B`; other names stay as they are.
 *
 * @param zone - Zone name
 */
export function hobZoneLetter(zone: string): string {
    const n = /^\d+$/.test(zone) ? Number(zone) : 0;
    return n > 0 && n < 27 ? String.fromCharCode(64 + n) : zone;
}

/**
 * Whether a pan stands on the Zone: the hob then reports its position (`xc`, `yc`).
 *
 * @param entry - The Zone's entry
 */
export function panDetected(entry: ProgramEntry): boolean {
    return entry.xc !== undefined && entry.xc !== null && entry.yc !== undefined && entry.yc !== null;
}

/**
 * The cooking Zone `zones.<zone>`: power level (steps of 0.5) and pan detection, read-only.
 *
 * @param zone - Zone name, e.g. `1`
 * @param entry - The Zone's entry
 */
const hobZone: ZoneHandler = (zone: string, entry: ProgramEntry): DynamicChannel => {
    const level = param(entry, "level");
    return {
        name: numbered(HOB_TEXTS.cookingZone, hobZoneLetter(zone)),
        states: {
            level: {
                common: {
                    name: HOB_TEXTS.level,
                    type: "number",
                    role: "value",
                    min: 0,
                    step: 0.5,
                    read: true,
                    write: false,
                },
                value: num(level?.act) ?? num(level?.set) ?? null,
            },
            panDetected: {
                common: {
                    name: HOB_TEXTS.panDetected,
                    type: "boolean",
                    role: "indicator",
                    read: true,
                    write: false,
                },
                value: panDetected(entry),
            },
        },
    };
};

/** Zone handlers of hobs. */
export const HOB_ZONES: Partial<Record<"hob", ZoneHandler>> = { hob: hobZone };
