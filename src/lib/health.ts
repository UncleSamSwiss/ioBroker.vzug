/**
 * System health (message `getHealth`): turns what the adapter already knows about each Appliance into the
 * findings that admin shows on its page "System health". A finding is a condition: it is reported as long as
 * it is true. "Unreachable" is no finding of its own: admin reports it itself from the device's `statusStates`
 * (`info.reachable`); `info.unreachable` (role `indicator.maintenance.unreach`) is its inverse for the type detector.
 */
import type { AdapterPort } from "./adapter-port.ts";
import type { Translated } from "./texts.ts";

/** What the adapter knows about one Appliance, read from its sync and its states. */
export interface ApplianceHealth {
    /** Host from the Appliance table. */
    host: string;
    /** Device ID (relative to the namespace), if the Appliance was reached once. */
    deviceId?: string;
    /** Model name, e.g. `AdoraWash V4000`. */
    model?: string;
    /** The Appliance rejected the login (or requires one) at the last poll. */
    loginRejected: boolean;
    /** `info.vzugHomeMode`: 0 off, 1 display only, 2 operate and display. */
    vzugHomeMode?: number;
    /** `info.errors`: the errors shown on the display, comma separated; empty when there are none. */
    displayErrors?: string;
    /** `firmware.updateAvailable`. */
    firmwareUpdateAvailable?: boolean;
}

/** The sync of one Appliance, as far as the health needs it. */
export interface HealthSource {
    /** Host from the Appliance table. */
    host: string;
    /** Device ID of the Appliance, or of the device known from an earlier run. */
    currentDeviceId: string | undefined;
    /** The Appliance rejected the login (or requires one) at the last poll. */
    loginRejected: boolean;
}

/** Placeholders of the texts. */
interface Params {
    /** The Appliance for people: model and host. */
    appliance: string;
    /** The errors on the display, comma separated. */
    errors: string;
    /** Full ID of the button that installs the firmware update. */
    installButton: string;
}

/** `info.vzugHomeMode` that allows ioBroker to operate the Appliance. */
const VZUG_HOME_OPERATE = 2;

type Template = Record<keyof Translated, (p: Params) => string>;

const LOGIN_REJECTED = {
    title: {
        en: "Appliances that reject the login",
        de: "Geräte, die die Anmeldung ablehnen",
        ru: "Приборы, отклоняющие вход",
        pt: "Aparelhos que recusam o início de sessão",
        nl: "Apparaten die de aanmelding weigeren",
        fr: "Appareils qui refusent la connexion",
        it: "Apparecchi che rifiutano l'accesso",
        es: "Aparatos que rechazan el inicio de sesión",
        pl: "Urządzenia odrzucające logowanie",
        uk: "Прилади, що відхиляють вхід",
        "zh-cn": "拒绝登录的设备",
    },
    message: {
        en: p =>
            `${p.appliance} rejects the login or requires one, so the adapter can't read it. Enter the username ` +
            "and password of the Appliance (as set on the Appliance) in its row of the adapter settings.",
        de: p =>
            `${p.appliance} lehnt die Anmeldung ab oder verlangt eine, daher kann der Adapter es nicht lesen. ` +
            "Geben Sie Benutzername und Passwort des Geräts (wie am Gerät eingestellt) in seiner Zeile " +
            "der Adapter-Einstellungen ein.",
        ru: p =>
            `${p.appliance} отклоняет вход или требует его, поэтому адаптер не может его прочитать. Введите имя ` +
            "пользователя и пароль прибора (как задано на приборе) в его строке настроек адаптера.",
        pt: p =>
            `${p.appliance} recusa o início de sessão ou exige um, por isso o adaptador não o consegue ler. ` +
            "Introduza o nome de utilizador e a palavra-passe do aparelho (tal como definidos no aparelho) " +
            "na sua linha das definições do adaptador.",
        nl: p =>
            `${p.appliance} weigert de aanmelding of vereist er een, daarom kan de adapter het niet lezen. ` +
            "Voer de gebruikersnaam en het wachtwoord van het apparaat (zoals ingesteld op het apparaat) " +
            "in de rij ervan in de adapterinstellingen in.",
        fr: p =>
            `${p.appliance} refuse la connexion ou en exige une, l'adaptateur ne peut donc pas le lire. ` +
            "Saisissez le nom d'utilisateur et le mot de passe de l'appareil (tels que définis sur l'appareil) " +
            "dans sa ligne des paramètres de l'adaptateur.",
        it: p =>
            `${p.appliance} rifiuta l'accesso o ne richiede uno, quindi l'adattatore non può leggerlo. ` +
            "Inserite nome utente e password dell'apparecchio (come impostati sull'apparecchio) " +
            "nella sua riga delle impostazioni dell'adattatore.",
        es: p =>
            `${p.appliance} rechaza el inicio de sesión o requiere uno, por eso el adaptador no puede leerlo. ` +
            "Introduzca el nombre de usuario y la contraseña del aparato (tal como están en el aparato) " +
            "en su fila de los ajustes del adaptador.",
        pl: p =>
            `${p.appliance} odrzuca logowanie lub go wymaga, więc adapter nie może go odczytać. Wpisz nazwę ` +
            "użytkownika i hasło urządzenia (ustawione na urządzeniu) w jego wierszu ustawień adaptera.",
        uk: p =>
            `${p.appliance} відхиляє вхід або вимагає його, тому адаптер не може його прочитати. Введіть ім'я ` +
            "користувача та пароль приладу (як задано на приладі) в його рядку налаштувань адаптера.",
        "zh-cn": p =>
            `${p.appliance} 拒绝登录或需要登录，因此适配器无法读取它。请在适配器设置中该设备所在的行中` +
            "输入设备的用户名和密码（与设备上设置的一致）。",
    } satisfies Template,
};

const DISPLAY_ERRORS = {
    title: {
        en: "Appliances with errors on the display",
        de: "Geräte mit Fehlern auf dem Display",
        ru: "Приборы с ошибками на дисплее",
        pt: "Aparelhos com erros no visor",
        nl: "Apparaten met fouten op het display",
        fr: "Appareils avec des erreurs à l'écran",
        it: "Apparecchi con errori sul display",
        es: "Aparatos con errores en la pantalla",
        pl: "Urządzenia z błędami na wyświetlaczu",
        uk: "Прилади з помилками на дисплеї",
        "zh-cn": "显示屏上有错误的设备",
    },
    message: {
        en: p =>
            `${p.appliance} shows errors on its display: ${p.errors}. Look them up in the operating instructions ` +
            "and fix the cause, or contact the V-ZUG service.",
        de: p =>
            `${p.appliance} zeigt Fehler auf dem Display: ${p.errors}. Schlagen Sie sie in der Bedienungsanleitung ` +
            "nach und beheben Sie die Ursache, oder wenden Sie sich an den V-ZUG-Service.",
        ru: p =>
            `${p.appliance} показывает ошибки на дисплее: ${p.errors}. Найдите их в инструкции по эксплуатации ` +
            "и устраните причину или обратитесь в сервисную службу V-ZUG.",
        pt: p =>
            `${p.appliance} mostra erros no visor: ${p.errors}. Consulte-os no manual de instruções ` +
            "e elimine a causa, ou contacte o serviço da V-ZUG.",
        nl: p =>
            `${p.appliance} toont fouten op het display: ${p.errors}. Zoek ze op in de gebruiksaanwijzing ` +
            "en verhelp de oorzaak, of neem contact op met de V-ZUG-service.",
        fr: p =>
            `${p.appliance} affiche des erreurs à l'écran : ${p.errors}. Consultez le mode d'emploi ` +
            "et éliminez la cause, ou contactez le service V-ZUG.",
        it: p =>
            `${p.appliance} mostra errori sul display: ${p.errors}. Consultate le istruzioni per l'uso ` +
            "ed eliminate la causa, oppure contattate il servizio V-ZUG.",
        es: p =>
            `${p.appliance} muestra errores en la pantalla: ${p.errors}. Consúltelos en las instrucciones de uso ` +
            "y elimine la causa, o póngase en contacto con el servicio de V-ZUG.",
        pl: p =>
            `${p.appliance} pokazuje błędy na wyświetlaczu: ${p.errors}. Sprawdź je w instrukcji obsługi ` +
            "i usuń przyczynę lub skontaktuj się z serwisem V-ZUG.",
        uk: p =>
            `${p.appliance} показує помилки на дисплеї: ${p.errors}. Знайдіть їх в інструкції з експлуатації ` +
            "та усуньте причину або зверніться до сервісної служби V-ZUG.",
        "zh-cn": p =>
            `${p.appliance} 的显示屏上显示错误：${p.errors}。请在使用说明书中查找并排除原因，或联系 V-ZUG 售后服务。`,
    } satisfies Template,
};

const FIRMWARE_UPDATE = {
    title: {
        en: "Appliances with a firmware update",
        de: "Geräte mit einem Firmware-Update",
        ru: "Приборы с обновлением прошивки",
        pt: "Aparelhos com uma atualização de firmware",
        nl: "Apparaten met een firmware-update",
        fr: "Appareils avec une mise à jour du micrologiciel",
        it: "Apparecchi con un aggiornamento firmware",
        es: "Aparatos con una actualización de firmware",
        pl: "Urządzenia z aktualizacją oprogramowania",
        uk: "Прилади з оновленням прошивки",
        "zh-cn": "有固件更新的设备",
    },
    message: {
        en: p =>
            `A firmware update is available for ${p.appliance}. Install it with the button ${p.installButton} ` +
            "(when no program runs) or on the Appliance.",
        de: p =>
            `Für ${p.appliance} ist ein Firmware-Update verfügbar. Installieren Sie es mit dem Button ` +
            `${p.installButton} oder am Gerät.`,
        ru: p =>
            `Для ${p.appliance} доступно обновление прошивки. Установите его кнопкой ${p.installButton} ` +
            "или на самом приборе.",
        pt: p =>
            `Está disponível uma atualização de firmware para ${p.appliance}. Instale-a com o botão ` +
            `${p.installButton} ou no aparelho.`,
        nl: p =>
            `Er is een firmware-update beschikbaar voor ${p.appliance}. Installeer deze met de knop ` +
            `${p.installButton} of op het apparaat.`,
        fr: p =>
            `Une mise à jour du micrologiciel est disponible pour ${p.appliance}. Installez-la avec le bouton ` +
            `${p.installButton} ou sur l'appareil.`,
        it: p =>
            `È disponibile un aggiornamento firmware per ${p.appliance}. Installatelo con il pulsante ` +
            `${p.installButton} o sull'apparecchio.`,
        es: p =>
            `Hay una actualización de firmware disponible para ${p.appliance}. Instálela con el botón ` +
            `${p.installButton} o en el aparato.`,
        pl: p =>
            `Dostępna jest aktualizacja oprogramowania dla ${p.appliance}. Zainstaluj ją przyciskiem ` +
            `${p.installButton} lub na urządzeniu.`,
        uk: p =>
            `Для ${p.appliance} доступне оновлення прошивки. Встановіть його кнопкою ${p.installButton} ` +
            "або на самому приладі.",
        "zh-cn": p => `${p.appliance} 有可用的固件更新。请使用按钮 ${p.installButton} 安装，或在设备上安装。`,
    } satisfies Template,
};

const VZUG_HOME_MODE = {
    title: {
        en: "Appliances that refuse commands (V-ZUG-Home mode)",
        de: "Geräte, die Befehle ablehnen (V-ZUG-Home-Modus)",
        ru: "Приборы, отклоняющие команды (режим V-ZUG-Home)",
        pt: "Aparelhos que recusam comandos (modo V-ZUG-Home)",
        nl: "Apparaten die opdrachten weigeren (V-ZUG-Home-modus)",
        fr: "Appareils qui refusent les commandes (mode V-ZUG-Home)",
        it: "Apparecchi che rifiutano i comandi (modalità V-ZUG-Home)",
        es: "Aparatos que rechazan órdenes (modo V-ZUG-Home)",
        pl: "Urządzenia odrzucające polecenia (tryb V-ZUG-Home)",
        uk: "Прилади, що відхиляють команди (режим V-ZUG-Home)",
        "zh-cn": "拒绝命令的设备（V-ZUG-Home 模式）",
    },
    message: {
        en: p =>
            `The V-ZUG-Home mode of ${p.appliance} is not "Operate and display": the Appliance refuses ` +
            'commands and changed settings from ioBroker. Set it to "Operate and display" in the settings ' +
            "on the Appliance's display.",
        de: p =>
            `Der V-ZUG-Home-Modus von ${p.appliance} ist nicht „Bedienen und anzeigen“: Das Gerät lehnt ` +
            "Befehle und geänderte Einstellungen von ioBroker ab. Stellen Sie ihn in den Einstellungen " +
            "auf dem Display des Geräts auf „Bedienen und anzeigen“.",
        ru: p =>
            `Режим V-ZUG-Home прибора ${p.appliance} не «Управление и отображение»: прибор отклоняет ` +
            "команды и изменённые настройки из ioBroker. Установите «Управление и отображение» " +
            "в настройках на дисплее прибора.",
        pt: p =>
            `O modo V-ZUG-Home de ${p.appliance} não é "Operar e mostrar": o aparelho recusa comandos ` +
            'e definições alteradas do ioBroker. Defina-o como "Operar e mostrar" nas definições ' +
            "no visor do aparelho.",
        nl: p =>
            `De V-ZUG-Home-modus van ${p.appliance} is niet "Bedienen en weergeven": het apparaat weigert ` +
            'opdrachten en gewijzigde instellingen van ioBroker. Zet hem op "Bedienen en weergeven" ' +
            "in de instellingen op het display van het apparaat.",
        fr: p =>
            `Le mode V-ZUG-Home de ${p.appliance} n'est pas « Commander et afficher » : l'appareil refuse ` +
            "les commandes et les réglages modifiés depuis ioBroker. Réglez-le sur « Commander et afficher » " +
            "dans les réglages sur l'écran de l'appareil.",
        it: p =>
            `La modalità V-ZUG-Home di ${p.appliance} non è "Comandare e visualizzare": l'apparecchio ` +
            "rifiuta i comandi e le impostazioni modificate da ioBroker. Impostatela su " +
            '"Comandare e visualizzare" nelle impostazioni sul display dell\'apparecchio.',
        es: p =>
            `El modo V-ZUG-Home de ${p.appliance} no es "Manejar y mostrar": el aparato rechaza órdenes ` +
            'y ajustes modificados desde ioBroker. Póngalo en "Manejar y mostrar" en los ajustes ' +
            "de la pantalla del aparato.",
        pl: p =>
            `Tryb V-ZUG-Home urządzenia ${p.appliance} nie jest ustawiony na „Obsługa i wyświetlanie”: ` +
            "urządzenie odrzuca polecenia i zmienione ustawienia z ioBroker. Ustaw „Obsługa i wyświetlanie” " +
            "w ustawieniach na wyświetlaczu urządzenia.",
        uk: p =>
            `Режим V-ZUG-Home приладу ${p.appliance} не «Керування та відображення»: прилад відхиляє ` +
            "команди та змінені налаштування з ioBroker. Встановіть «Керування та відображення» " +
            "у налаштуваннях на дисплеї приладу.",
        "zh-cn": p =>
            `${p.appliance} 的 V-ZUG-Home 模式不是“操作和显示”：设备拒绝来自 ioBroker 的命令和设置更改。` +
            "请在设备显示屏的设置中将其设为“操作和显示”。",
    } satisfies Template,
};

function fill(template: Template, params: Params): Translated {
    const entries = Object.entries(template).map(([lang, text]) => [lang, text(params)]);
    return Object.fromEntries(entries) as Translated;
}

/**
 * Reads what the adapter knows about the Appliance of a sync from its states (no request to the Appliance).
 *
 * @param port - The adapter
 * @param source - The sync of the Appliance
 */
export async function readApplianceHealth(port: AdapterPort, source: HealthSource): Promise<ApplianceHealth> {
    const health: ApplianceHealth = { host: source.host, loginRejected: source.loginRejected };
    const deviceId = source.currentDeviceId;
    if (!deviceId) {
        return health;
    }
    health.deviceId = deviceId;
    const value = async (id: string): Promise<ioBroker.StateValue | undefined> =>
        (await port.getStateAsync(`${deviceId}.${id}`))?.val ?? undefined;
    const model = await value("info.model");
    if (typeof model === "string" && model !== "") {
        health.model = model;
    }
    const errors = await value("info.errors");
    if (typeof errors === "string") {
        health.displayErrors = errors;
    }
    const mode = await value("info.vzugHomeMode");
    if (typeof mode === "number") {
        health.vzugHomeMode = mode;
    }
    health.firmwareUpdateAvailable = (await value("firmware.updateAvailable")) === true;
    return health;
}

/**
 * The findings of the system health for the given Appliances; an empty list when everything is fine.
 *
 * @param namespace - `vzug.0`
 * @param appliances - What the adapter knows about each Appliance
 */
export function healthFindings(namespace: string, appliances: ApplianceHealth[]): ioBroker.HealthFinding[] {
    const findings: ioBroker.HealthFinding[] = [];
    for (const a of appliances) {
        const subject = a.deviceId ? `${namespace}.${a.deviceId}` : a.host;
        const params: Params = {
            appliance: a.model ? `${a.model} (${a.host})` : a.host,
            errors: a.displayErrors ?? "",
            installButton: `${subject}.firmware.install`,
        };
        if (a.loginRejected) {
            findings.push({
                check: "loginRejected",
                severity: "error",
                lens: "running",
                subject,
                title: LOGIN_REJECTED.title,
                message: fill(LOGIN_REJECTED.message, params),
            });
        }
        if (a.vzugHomeMode !== undefined && a.vzugHomeMode !== VZUG_HOME_OPERATE) {
            findings.push({
                check: "vzugHomeMode",
                severity: "warning",
                lens: "devices",
                subject,
                title: VZUG_HOME_MODE.title,
                message: fill(VZUG_HOME_MODE.message, params),
            });
        }
        if (a.displayErrors) {
            findings.push({
                check: "displayErrors",
                severity: "warning",
                lens: "devices",
                subject,
                title: DISPLAY_ERRORS.title,
                message: fill(DISPLAY_ERRORS.message, params),
            });
        }
        if (a.firmwareUpdateAvailable) {
            findings.push({
                check: "firmwareUpdate",
                severity: "info",
                lens: "devices",
                subject,
                title: FIRMWARE_UPDATE.title,
                message: fill(FIRMWARE_UPDATE.message, params),
            });
        }
    }
    return findings;
}
