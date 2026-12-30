/**
 * API versions of the Appliance (`ai getAPIVersion`, `hh getAPIVersion`), which decide which commands exist and
 * which request format they take.
 */

/**
 * How to treat an Appliance that doesn't report its API version:
 * - `new`: as new enough, so an optional read is tried (it is refused harmlessly if the command doesn't exist)
 * - `old`: as older, so a request format or a feature that needs the newer API isn't used
 */
export type UnknownVersion = "new" | "old";

/**
 * Checks whether an API version like `1.7.0` is at least `minimum`.
 *
 * @param version - Version reported by the Appliance (`undefined` or empty when unknown)
 * @param minimum - Minimum version, e.g. `[1, 5]`
 * @param unknown - Result for an unknown version
 */
export function versionAtLeast(version: string | undefined, minimum: number[], unknown: UnknownVersion): boolean {
    if (!version) {
        return unknown === "new";
    }
    const parts = version.split(".").map(p => parseInt(p, 10) || 0);
    for (let i = 0; i < minimum.length; i++) {
        const part = parts[i] ?? 0;
        if (part !== minimum[i]) {
            return part > minimum[i];
        }
    }
    return true;
}
