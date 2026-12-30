/**
 * Firmware of one Appliance: installed versions, update status and progress (`firmware.*`), the check and
 * install commands, and how often the firmware is polled (faster while an update runs).
 *
 * The `ai` component reports the update status of both firmware components, `AI` (network interface) and `HHG`
 * (household appliance). Whether an update can be installed now (`isUpdatePossible`, true only while the
 * Appliance is idle) comes from `hh getDeviceStatus`.
 */
import type { AdapterPort } from "./adapter-port.ts";
import { ApplianceError, isRecord, type ApplianceClient } from "./appliance-client.ts";
import type { ChannelDefinition } from "./appliance-objects.ts";
import type { Translated } from "./texts.ts";

/** Poll interval while an update is downloaded or installed. */
export const FIRMWARE_ACTIVE_MS = 5_000;
/** Poll interval after update activity while an update is still pending (e.g. while the Appliance restarts). */
export const FIRMWARE_SETTLE_MS = 60_000;
/** How long after update activity the settle interval is used. */
const SETTLE_PERIOD_MS = 30 * 60_000;
/**
 * How long after the last report of a running update an Appliance that doesn't answer still counts as busy
 * updating (a real AdoraDish V4000 restarted for about 30 s after the installation).
 */
const UPDATE_OUTAGE_MS = 10 * 60_000;

/** One firmware component as reported by `ai getUpdateStatus`. */
export interface UpdateComponent {
    /** `AI` or `HHG`. */
    name: string;
    /** An update of this component can be installed. */
    available: boolean;
    /** The update of this component is being downloaded or installed. */
    running: boolean;
    /** Download progress in percent. */
    download: number;
    /** Installation progress in percent. */
    installation: number;
}

/** What the Appliance reports about its firmware. Fields the Appliance didn't answer are `undefined`. */
export interface FirmwareInfo {
    /** `ai getFWVersion.SW`. */
    aiVersion?: string;
    /** `hh getFWVersion.v`. */
    hhgVersion?: string;
    /** `ai getUpdateStatus.status`, e.g. `idle`. */
    updateStatus?: string;
    /** `ai getUpdateStatus.components`. */
    components?: UpdateComponent[];
    /**
     * `ai getUpdateStatus.progress`: progress of the running update (only while one runs), used when no component
     * reports itself as running.
     */
    progress?: { download: number; installation: number };
    /** `hh getDeviceStatus.isUpdatePossible`. */
    updatePossible?: boolean;
}

/** Commands that install the update of each component. */
const INSTALL_COMMANDS: Record<string, string> = { AI: "doAIUpdate", HHG: "doHHGUpdate" };

const t = (en: string, de: string, rest: Omit<Translated, "en" | "de">): Translated => ({ en, de, ...rest });

const TEXTS = {
    firmware: t("Firmware", "Firmware", {
        ru: "Прошивка",
        pt: "Firmware",
        nl: "Firmware",
        fr: "Micrologiciel",
        it: "Firmware",
        es: "Firmware",
        pl: "Oprogramowanie sprzętowe",
        uk: "Прошивка",
        "zh-cn": "固件",
    }),
    aiVersion: t("Firmware version of the network module (AI)", "Firmware-Version des Netzwerkmoduls (AI)", {
        ru: "Версия прошивки сетевого модуля (AI)",
        pt: "Versão do firmware do módulo de rede (AI)",
        nl: "Firmwareversie van de netwerkmodule (AI)",
        fr: "Version du micrologiciel du module réseau (AI)",
        it: "Versione firmware del modulo di rete (AI)",
        es: "Versión del firmware del módulo de red (AI)",
        pl: "Wersja oprogramowania modułu sieciowego (AI)",
        uk: "Версія прошивки мережевого модуля (AI)",
        "zh-cn": "网络模块固件版本 (AI)",
    }),
    hhgVersion: t("Firmware version of the appliance (HHG)", "Firmware-Version des Geräts (HHG)", {
        ru: "Версия прошивки прибора (HHG)",
        pt: "Versão do firmware do aparelho (HHG)",
        nl: "Firmwareversie van het apparaat (HHG)",
        fr: "Version du micrologiciel de l'appareil (HHG)",
        it: "Versione firmware dell'apparecchio (HHG)",
        es: "Versión del firmware del aparato (HHG)",
        pl: "Wersja oprogramowania urządzenia (HHG)",
        uk: "Версія прошивки приладу (HHG)",
        "zh-cn": "设备固件版本 (HHG)",
    }),
    updateAvailable: t("Firmware update available", "Firmware-Update verfügbar", {
        ru: "Доступно обновление прошивки",
        pt: "Atualização de firmware disponível",
        nl: "Firmware-update beschikbaar",
        fr: "Mise à jour du micrologiciel disponible",
        it: "Aggiornamento firmware disponibile",
        es: "Actualización de firmware disponible",
        pl: "Dostępna aktualizacja oprogramowania",
        uk: "Доступне оновлення прошивки",
        "zh-cn": "有可用的固件更新",
    }),
    aiUpdateAvailable: t("Update of the network module (AI) available", "Update des Netzwerkmoduls (AI) verfügbar", {
        ru: "Доступно обновление сетевого модуля (AI)",
        pt: "Atualização do módulo de rede (AI) disponível",
        nl: "Update van de netwerkmodule (AI) beschikbaar",
        fr: "Mise à jour du module réseau (AI) disponible",
        it: "Aggiornamento del modulo di rete (AI) disponibile",
        es: "Actualización del módulo de red (AI) disponible",
        pl: "Dostępna aktualizacja modułu sieciowego (AI)",
        uk: "Доступне оновлення мережевого модуля (AI)",
        "zh-cn": "网络模块 (AI) 有可用更新",
    }),
    hhgUpdateAvailable: t("Update of the appliance (HHG) available", "Update des Geräts (HHG) verfügbar", {
        ru: "Доступно обновление прибора (HHG)",
        pt: "Atualização do aparelho (HHG) disponível",
        nl: "Update van het apparaat (HHG) beschikbaar",
        fr: "Mise à jour de l'appareil (HHG) disponible",
        it: "Aggiornamento dell'apparecchio (HHG) disponibile",
        es: "Actualización del aparato (HHG) disponible",
        pl: "Dostępna aktualizacja urządzenia (HHG)",
        uk: "Доступне оновлення приладу (HHG)",
        "zh-cn": "设备 (HHG) 有可用更新",
    }),
    updatePossible: t("Update can be installed now", "Update kann jetzt installiert werden", {
        ru: "Обновление можно установить сейчас",
        pt: "A atualização pode ser instalada agora",
        nl: "Update kan nu worden geïnstalleerd",
        fr: "La mise à jour peut être installée maintenant",
        it: "L'aggiornamento può essere installato ora",
        es: "La actualización se puede instalar ahora",
        pl: "Aktualizację można teraz zainstalować",
        uk: "Оновлення можна встановити зараз",
        "zh-cn": "现在可以安装更新",
    }),
    updateRunning: t("Update running", "Update läuft", {
        ru: "Выполняется обновление",
        pt: "Atualização em curso",
        nl: "Update bezig",
        fr: "Mise à jour en cours",
        it: "Aggiornamento in corso",
        es: "Actualización en curso",
        pl: "Aktualizacja w toku",
        uk: "Триває оновлення",
        "zh-cn": "正在更新",
    }),
    updateStatus: t("Update status", "Update-Status", {
        ru: "Статус обновления",
        pt: "Estado da atualização",
        nl: "Updatestatus",
        fr: "État de la mise à jour",
        it: "Stato dell'aggiornamento",
        es: "Estado de la actualización",
        pl: "Stan aktualizacji",
        uk: "Стан оновлення",
        "zh-cn": "更新状态",
    }),
    downloadProgress: t("Download progress", "Download-Fortschritt", {
        ru: "Ход загрузки",
        pt: "Progresso da transferência",
        nl: "Downloadvoortgang",
        fr: "Progression du téléchargement",
        it: "Avanzamento del download",
        es: "Progreso de la descarga",
        pl: "Postęp pobierania",
        uk: "Хід завантаження",
        "zh-cn": "下载进度",
    }),
    installationProgress: t("Installation progress", "Installations-Fortschritt", {
        ru: "Ход установки",
        pt: "Progresso da instalação",
        nl: "Installatievoortgang",
        fr: "Progression de l'installation",
        it: "Avanzamento dell'installazione",
        es: "Progreso de la instalación",
        pl: "Postęp instalacji",
        uk: "Хід встановлення",
        "zh-cn": "安装进度",
    }),
    check: t("Check for updates", "Nach Updates suchen", {
        ru: "Проверить обновления",
        pt: "Procurar atualizações",
        nl: "Controleren op updates",
        fr: "Rechercher des mises à jour",
        it: "Cerca aggiornamenti",
        es: "Buscar actualizaciones",
        pl: "Sprawdź aktualizacje",
        uk: "Перевірити оновлення",
        "zh-cn": "检查更新",
    }),
    install: t("Install update", "Update installieren", {
        ru: "Установить обновление",
        pt: "Instalar atualização",
        nl: "Update installeren",
        fr: "Installer la mise à jour",
        it: "Installa aggiornamento",
        es: "Instalar actualización",
        pl: "Zainstaluj aktualizację",
        uk: "Встановити оновлення",
        "zh-cn": "安装更新",
    }),
};

const readOnly = { read: true, write: false };
const progress = (name: Translated): ChannelDefinition["states"][string] => ({
    name,
    type: "number",
    role: "value",
    unit: "%",
    min: 0,
    max: 100,
    ...readOnly,
});

/** `firmware.*`: installed versions, update status and the update commands. */
export const FIRMWARE_CHANNEL = {
    id: "firmware",
    name: TEXTS.firmware,
    states: {
        aiVersion: { name: TEXTS.aiVersion, type: "string", role: "info.firmware", ...readOnly },
        hhgVersion: { name: TEXTS.hhgVersion, type: "string", role: "info.firmware", ...readOnly },
        updateAvailable: { name: TEXTS.updateAvailable, type: "boolean", role: "indicator", ...readOnly },
        aiUpdateAvailable: { name: TEXTS.aiUpdateAvailable, type: "boolean", role: "indicator", ...readOnly },
        hhgUpdateAvailable: { name: TEXTS.hhgUpdateAvailable, type: "boolean", role: "indicator", ...readOnly },
        updatePossible: { name: TEXTS.updatePossible, type: "boolean", role: "indicator", ...readOnly },
        updateRunning: { name: TEXTS.updateRunning, type: "boolean", role: "indicator.working", ...readOnly },
        updateStatus: { name: TEXTS.updateStatus, type: "string", role: "text", ...readOnly },
        downloadProgress: progress(TEXTS.downloadProgress),
        installationProgress: progress(TEXTS.installationProgress),
        check: { name: TEXTS.check, type: "boolean", role: "button", read: false, write: true },
        install: { name: TEXTS.install, type: "boolean", role: "button", read: false, write: true },
    },
} satisfies ChannelDefinition;

/**
 * Whether an update is being downloaded or installed.
 *
 * @param info - Firmware info
 */
export function isUpdateRunning(info: FirmwareInfo): boolean {
    const status = info.updateStatus;
    return (status !== undefined && status !== "idle") || (info.components ?? []).some(c => c.running);
}

/**
 * The components with an update that can be installed.
 *
 * @param info - Firmware info
 */
export function availableComponents(info: FirmwareInfo): UpdateComponent[] {
    return (info.components ?? []).filter(c => c.available);
}

/**
 * Turns the firmware info into the values of `firmware.*` (only the ones the Appliance answered).
 *
 * @param info - Firmware info
 */
export function firmwareStateValues(info: FirmwareInfo): Record<string, ioBroker.StateValue> {
    const values: Record<string, ioBroker.StateValue> = {};
    if (info.aiVersion !== undefined) {
        values.aiVersion = info.aiVersion;
    }
    if (info.hhgVersion !== undefined) {
        values.hhgVersion = info.hhgVersion;
    }
    if (info.updatePossible !== undefined) {
        values.updatePossible = info.updatePossible;
    }
    if (info.components !== undefined) {
        const available = (name: string): boolean =>
            info.components?.some(c => c.name === name && c.available) ?? false;
        values.aiUpdateAvailable = available("AI");
        values.hhgUpdateAvailable = available("HHG");
        values.updateAvailable = availableComponents(info).length > 0;
        const active =
            info.components.find(c => c.running) ??
            (isUpdateRunning(info) ? info.progress : undefined) ??
            availableComponents(info)[0];
        values.downloadProgress = active?.download ?? 0;
        values.installationProgress = active?.installation ?? 0;
        values.updateRunning = isUpdateRunning(info);
    }
    if (info.updateStatus !== undefined) {
        values.updateStatus = info.updateStatus;
    }
    return values;
}

/**
 * Reads the firmware info. A command the Appliance refuses or answers badly leaves its fields `undefined`;
 * an Appliance that doesn't answer at all throws `ApplianceError` `unreachable`.
 *
 * @param client - The Appliance client
 */
export async function readFirmware(client: ApplianceClient): Promise<FirmwareInfo> {
    const info: FirmwareInfo = {};
    const ai = await optional(client.commandJson("ai", "getFWVersion"));
    if (isRecord(ai) && typeof ai.SW === "string") {
        info.aiVersion = ai.SW;
    }
    const hh = await optional(client.commandJson("hh", "getFWVersion"));
    if (isRecord(hh) && typeof hh.v === "string") {
        info.hhgVersion = hh.v;
    }
    const update = await optional(client.commandJson("ai", "getUpdateStatus"));
    if (isRecord(update)) {
        Object.assign(info, parseUpdateStatus(update));
    }
    const device = await optional(client.commandJson("hh", "getDeviceStatus"));
    if (isRecord(device) && typeof device.isUpdatePossible === "boolean") {
        info.updatePossible = device.isUpdatePossible;
    }
    return info;
}

/**
 * Parses `ai getUpdateStatus`. `isSynced` (true before, false right after a real HHG update; its meaning isn't
 * documented) is ignored.
 *
 * @param update - The answer
 */
export function parseUpdateStatus(
    update: Record<string, unknown>,
): Pick<FirmwareInfo, "updateStatus" | "components" | "progress"> {
    const components: UpdateComponent[] = (Array.isArray(update.components) ? update.components : [])
        .filter(isRecord)
        .filter(c => typeof c.name === "string")
        .map(c => {
            const p = isRecord(c.progress) ? c.progress : {};
            return {
                name: c.name as string,
                available: c.available === true,
                running: c.running === true,
                download: percent(p.download),
                installation: percent(p.installation),
            };
        });
    // Older answers may only have the flags
    for (const [name, flag] of [
        ["AI", update.isAIUpdateAvailable],
        ["HHG", update.isHHGUpdateAvailable],
    ] as const) {
        if (flag === true) {
            const component = components.find(c => c.name === name);
            if (component) {
                component.available = true;
            } else {
                components.push({ name, available: true, running: false, download: 0, installation: 0 });
            }
        }
    }
    // the top-level progress exists only while an update runs; without it, the last one is not kept
    const progress = isRecord(update.progress)
        ? { download: percent(update.progress.download), installation: percent(update.progress.installation) }
        : { download: 0, installation: 0 };
    return {
        updateStatus: typeof update.status === "string" ? update.status : undefined,
        components,
        progress,
    };
}

function percent(value: unknown): number {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : 0;
}

async function optional<T>(request: Promise<T>): Promise<T | undefined> {
    try {
        return await request;
    } catch (e) {
        // busy: `hh` answers 503 while the update is installed, `ai` still reports the progress
        if (e instanceof ApplianceError && (e.kind === "refused" || e.kind === "invalidAnswer" || e.kind === "busy")) {
            return undefined;
        }
        throw e;
    }
}

/** Firmware part of one Appliance sync: keeps `firmware.*` up to date and runs the update commands. */
export class FirmwareSync {
    private readonly port: AdapterPort;
    private readonly client: ApplianceClient;
    private readonly intervalMs: number;
    private info: FirmwareInfo = {};
    private lastActivityAt: number | undefined;
    private lastReadFailed = false;

    /**
     * @param port - The adapter port
     * @param client - The Appliance client
     * @param intervalMs - Regular firmware poll interval
     */
    public constructor(port: AdapterPort, client: ApplianceClient, intervalMs: number) {
        this.port = port;
        this.client = client;
        this.intervalMs = intervalMs;
    }

    /**
     * Reads the firmware and writes `firmware.*`. Failures are logged at debug level and keep the last values:
     * the firmware isn't essential, and the Appliance restarts during an update.
     *
     * @param deviceId - Device ID of the Appliance
     * @returns whether an update that was running has finished (the Appliance answers as idle again)
     */
    public async poll(deviceId: string): Promise<boolean> {
        let info: FirmwareInfo;
        try {
            info = await readFirmware(this.client);
            this.lastReadFailed = false;
        } catch (e) {
            this.lastReadFailed = true;
            this.port.log.debug(`Reading the firmware of ${deviceId} failed: ${String(e)}`);
            return false;
        }
        const wasRunning = isUpdateRunning(this.info);
        this.info = { ...this.info, ...stripUndefined(info) };
        const running = isUpdateRunning(this.info);
        if (running) {
            this.lastActivityAt = Date.now();
        }
        for (const [id, val] of Object.entries(firmwareStateValues(this.info))) {
            await this.port.setStateChangedAsync(`${deviceId}.firmware.${id}`, { val, ack: true });
        }
        if (wasRunning && !running) {
            this.port.log.info(`The firmware update of ${deviceId} has finished`);
            return true;
        }
        return false;
    }

    /**
     * Whether an update is being downloaded or installed (as last reported, up to `UPDATE_OUTAGE_MS` ago): the
     * Appliance doesn't answer `hh` requests during the installation and not at all while it restarts.
     */
    public get updating(): boolean {
        return (
            isUpdateRunning(this.info) &&
            this.lastActivityAt !== undefined &&
            Date.now() - this.lastActivityAt < UPDATE_OUTAGE_MS
        );
    }

    /** Milliseconds until the next firmware poll should run, measured from the end of the last one. */
    public nextDelayMs(): number {
        if (isUpdateRunning(this.info)) {
            return FIRMWARE_ACTIVE_MS;
        }
        const inWindow = this.lastActivityAt !== undefined && Date.now() - this.lastActivityAt < SETTLE_PERIOD_MS;
        if (inWindow && (this.lastReadFailed || availableComponents(this.info).length > 0)) {
            return FIRMWARE_SETTLE_MS;
        }
        return this.intervalMs;
    }

    /**
     * Sends `checkUpdate`; the caller polls the firmware afterwards.
     *
     * @param deviceId - Device ID of the Appliance
     */
    public async check(deviceId: string): Promise<void> {
        try {
            await this.client.commandText("ai", "checkUpdate");
        } catch (e) {
            this.port.log.warn(`Checking ${deviceId} for firmware updates failed: ${errorMessage(e)}`);
        }
    }

    /**
     * Installs the available updates, unless the Appliance can't install now. Call it after a fresh poll.
     *
     * @param deviceId - Device ID of the Appliance
     * @returns whether an update command was sent
     */
    public async install(deviceId: string): Promise<boolean> {
        if (this.info.updatePossible === false) {
            this.port.log.warn(
                `The firmware update of ${deviceId} can't be installed now: the Appliance installs updates only while it is idle. Wait until the program has ended and try again.`,
            );
            return false;
        }
        const components = availableComponents(this.info).filter(c => INSTALL_COMMANDS[c.name]);
        if (components.length === 0) {
            this.port.log.warn(`${deviceId} has no firmware update to install`);
            return false;
        }
        let sent = false;
        for (const component of components) {
            try {
                await this.client.commandText("ai", INSTALL_COMMANDS[component.name]);
                this.port.log.info(`Installing the firmware update of ${deviceId} (${component.name})`);
                sent = true;
            } catch (e) {
                this.port.log.warn(
                    `Installing the firmware update of ${deviceId} (${component.name}) failed: ${errorMessage(e)}`,
                );
            }
        }
        if (sent) {
            // The status may still read "idle" right after the request
            this.lastActivityAt = Date.now();
        }
        return sent;
    }
}

function stripUndefined(info: FirmwareInfo): FirmwareInfo {
    return Object.fromEntries(Object.entries(info).filter(([, v]) => v !== undefined));
}

function errorMessage(e: unknown): string {
    if (e instanceof ApplianceError && e.kind === "refused") {
        return "the Appliance refused it (switch it on and check that V-ZUG-Home allows control, then try again)";
    }
    return e instanceof Error ? e.message : String(e);
}
