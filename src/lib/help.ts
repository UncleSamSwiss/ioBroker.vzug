/**
 * The answer of the message `help` for AI agents and script authors (see the ioBroker documentation
 * "The message help for AI agents"). `COMMANDS` must list exactly the `case`s of `answerMessage` in `main.ts`;
 * `help.test.ts` checks that.
 */

/** One command the adapter answers; `write` = it changes something. */
export interface HelpCommand {
    /** Name of the message. */
    command: string;
    /** Whether it changes something. */
    write: boolean;
    /** The shared command it follows, e.g. `camera.snapshot`. */
    standard?: string;
}

/** The commands `answerMessage` answers. */
export const COMMANDS: HelpCommand[] = [
    { command: "help", write: false },
    { command: "getHealth", write: false },
    { command: "diagnostics", write: false },
    { command: "searchAppliances", write: false },
];

const INTRO = `ioBroker.vzug: connects V-ZUG household appliances (washers, dryers, dishwashers, ovens, steamers, hobs,
fridges and wine coolers) on the local network. Each appliance is a device with its program status, information,
user settings and firmware. An agent reads the states to tell what an appliance does (e.g. when the washer is done),
writes states to change settings, and asks the messages below what needs the user's attention.`;

const COMMANDS_TEXT = `Commands (sendTo vzug.0):
- help {}: this text; answer {help, commands: [{command, write}]}
- getHealth {}: the problems that need the user (login rejected, V-ZUG-Home mode that refuses commands, errors on
  the display, firmware update available), from what the adapter already knows, no request to an appliance;
  answer [{check, severity: 'error' | 'warning' | 'info', lens, subject (device ID, or the host when the appliance
  was never reached), title, message}], title and message as {en, de, ...}; [] when everything is fine
- diagnostics {host}: reads everything the appliance at host (string, as in the settings) can tell, never changes
  anything, anonymized; answer {copyDialog: {title, text (JSON with the raw answers), type: 'json'}} or {error}
- searchAppliances: for the settings, not for agents`;

/**
 * The states an agent needs, one group per feature; IDs below `vzug.0.<device>.`. New features add their lines
 * here (each at most 120 characters, continuation lines indented by four spaces).
 */
export const STATE_LINES: string[] = [
    "Each appliance is a device vzug.0.<device>; <device> = serial number with spaces as _ (e.g. 12345_678901).",
    "Its name is the model; info.model too. Below the device:",
    "- info.reachable (boolean): whether the appliance answered the last poll; info.unreachable: its inverse",
    "- info.refresh (button): poll now",
    "- info.vzugHomeMode: 0 off, 1 display only, 2 operate and display; only 2 accepts commands from ioBroker",
    "- info.errors (string, comma separated), info.problem (boolean): errors on the display",
    "- status.state: idle, running or finished; status.program, status.statusText (texts of the appliance),",
    "    status.endTime (ms timestamp), status.remaining (minutes); null when idle",
    "- eco.* (water in l, energy in kWh): totals, averages, last program",
    "- settings.<category>.<command>: user settings of the appliance's menu (boolean, string with states, number",
    "    with min/max, buttons); writable ones are sent to the appliance",
    "- washers with OptiDos: optidos.detergentA/B (string with states), optidos.dosageA/B (number with min/max),",
    "    both writable; optidos.levelA/B: fill level of the tray (read-only text, e.g. reserve)",
    "- firmware.*: aiVersion, hhgVersion, updateAvailable, updatePossible, updateRunning, progress; buttons",
    "    firmware.check and firmware.install",
    "- fridges and wine coolers: zones.<zone>.temperature, zones.<zone>.targetTemperature (writable),",
    "    superCool/superFreeze (writable), functions.* (e.g. partyCooling, holidayMode), doors.<door>.*",
    "- hobs: zones.<zone>.level (power level, 0 = off), zones.<zone>.panDetected; read-only",
    "- ovens and steamers, cooking chamber zones.<chamber> (e.g. cookingChamber1): temperature, targetTemperature,",
    "    probeTemperature, probeTargetTemperature (°C), probeInserted, doorOpen, doorStatus, preheatStatus",
    "    (read-only), light (writable); status (idle, selected, active, …), remaining (minutes), stop (button,",
    "    this zone only)",
    "- kitchen timer zones.<timer> (e.g. countdown1): duration = minutes left, write minutes to start, 0 to stop;",
    "    ringing (boolean)",
    "- warming drawer zones.<drawer> (e.g. warmingDrawer1): duration (minutes for the next start, writable),",
    "    start and stop (buttons), status, remaining",
    "- programs (dishwashers, ovens, steamers): program.<id> (folder named by the program) holds the draft",
    "    parameters (writable) and the buttons send and reset; program.stop (button) ends the running program;",
    "    status.selectedProgram: ID of the program sent and waiting to be started at the appliance",
    "- program.<id>.start (button, only if the user allowed Remote start in the settings): sends the draft and",
    "    starts the program at once, with nobody at the appliance; the appliance may refuse it",
    "Write commands with ack false. The adapter sends them and then writes the value the appliance really has with",
    "ack true: if the value went back, the appliance refused it (standby or V-ZUG-Home mode not 2).",
];

const HOW_TO = `How to talk to the user:
- Name appliances by their model (device name), not by the serial number or the device ID.
- Change settings, temperatures or functions only when the user asks for it; say when the appliance refused it.
- Send or stop a program only on the user's explicit request; ask which program and options first.
- Never start an appliance remotely (program.<id>.start) without the user's explicit request for that start.
- Install a firmware update only on the user's explicit request, never while a program runs.
- Show times (status.endTime) as local time of the user.`;

/** The text of the answer: English plain text, lines of at most 120 characters. */
export const HELP = [INTRO, COMMANDS_TEXT, ["States (vzug.0.*):", ...STATE_LINES].join("\n"), HOW_TO].join("\n\n");

/** The answer of the message `help`. */
export function helpAnswer(): { help: string; commands: HelpCommand[] } {
    return { help: HELP, commands: COMMANDS };
}
