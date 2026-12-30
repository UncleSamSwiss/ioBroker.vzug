/**
 * HTTP digest authentication (RFC 7616 / RFC 2617, MD5 with `qop=auth`), which `fetch()` doesn't do by itself.
 * V-ZUG Appliances with a login answer a request without (or with an outdated) `Authorization` header with
 * HTTP 401 and a `WWW-Authenticate: Digest …` challenge.
 */
import { createHash } from "node:crypto";

/** The parts of a `WWW-Authenticate: Digest …` challenge that the answer needs. */
export interface DigestChallenge {
    realm: string;
    nonce: string;
    /** Offered quality of protection, e.g. `auth` or `auth,auth-int`; undefined for RFC 2069 servers. */
    qop: string | undefined;
    opaque: string | undefined;
    /** `MD5` (also when undefined) or `MD5-sess`. */
    algorithm: string | undefined;
}

/**
 * Reads a `WWW-Authenticate` header; returns undefined if it isn't a digest challenge.
 *
 * @param header - Value of the `WWW-Authenticate` header
 */
export function parseDigestChallenge(header: string | null | undefined): DigestChallenge | undefined {
    const match = /^\s*Digest\s+(.*)$/is.exec(header ?? "");
    if (!match) {
        return undefined;
    }
    const params: Record<string, string> = {};
    const pattern = /([A-Za-z-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/g;
    for (const part of match[1].matchAll(pattern)) {
        params[part[1].toLowerCase()] = part[2] !== undefined ? part[2].replace(/\\(.)/g, "$1") : part[3];
    }
    if (params.nonce === undefined) {
        return undefined;
    }
    return {
        realm: params.realm ?? "",
        nonce: params.nonce,
        qop: params.qop,
        opaque: params.opaque,
        algorithm: params.algorithm,
    };
}

/** What the `Authorization` header of one request is built from. */
export interface DigestRequest {
    challenge: DigestChallenge;
    username: string;
    password: string;
    method: string;
    /** Path and query of the request, e.g. `/ai?command=getDeviceStatus`. */
    uri: string;
    /** Number of requests sent with this nonce, starting at 1. */
    nc: number;
    /** Random client nonce. */
    cnonce: string;
}

/**
 * Builds the `Authorization` header value for one request.
 *
 * @param request - Challenge, credentials and request
 */
export function digestAuthorization(request: DigestRequest): string {
    const { challenge, username, password, method, uri, cnonce } = request;
    const nc = request.nc.toString(16).padStart(8, "0");
    const qop = challenge.qop
        ?.split(",")
        .map(q => q.trim())
        .includes("auth")
        ? "auth"
        : undefined;
    let ha1 = md5(`${username}:${challenge.realm}:${password}`);
    if (challenge.algorithm?.toLowerCase() === "md5-sess") {
        ha1 = md5(`${ha1}:${challenge.nonce}:${cnonce}`);
    }
    const ha2 = md5(`${method}:${uri}`);
    const response = qop
        ? md5(`${ha1}:${challenge.nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
        : md5(`${ha1}:${challenge.nonce}:${ha2}`);

    const parts = [
        `username=${quote(username)}`,
        `realm=${quote(challenge.realm)}`,
        `nonce=${quote(challenge.nonce)}`,
        `uri=${quote(uri)}`,
        `response="${response}"`,
    ];
    if (challenge.algorithm) {
        parts.push(`algorithm=${challenge.algorithm}`);
    }
    if (qop) {
        parts.push(`qop=${qop}`, `nc=${nc}`, `cnonce=${quote(cnonce)}`);
    }
    if (challenge.opaque !== undefined) {
        parts.push(`opaque=${quote(challenge.opaque)}`);
    }
    return `Digest ${parts.join(", ")}`;
}

function md5(text: string): string {
    return createHash("md5").update(text, "utf8").digest("hex");
}

function quote(value: string): string {
    return `"${value.replace(/["\\]/g, "\\$&")}"`;
}
