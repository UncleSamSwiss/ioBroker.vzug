import assert from "node:assert/strict";
import { digestAuthorization, parseDigestChallenge } from "./digest-auth.ts";

// The worked example of RFC 2617, section 3.5
const RFC_CHALLENGE =
    'Digest realm="testrealm@host.com", qop="auth,auth-int", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", ' +
    'opaque="5ccc069c403ebaf9f0171e9517f40e41"';

describe("digest auth", () => {
    it("reads the challenge of a WWW-Authenticate header", () => {
        assert.deepEqual(parseDigestChallenge(RFC_CHALLENGE), {
            realm: "testrealm@host.com",
            nonce: "dcd98b7102dd2f0e8b11d0f600bfb0c093",
            qop: "auth,auth-int",
            opaque: "5ccc069c403ebaf9f0171e9517f40e41",
            algorithm: undefined,
        });
    });

    it("ignores headers that are not a digest challenge", () => {
        assert.equal(parseDigestChallenge('Basic realm="x"'), undefined);
        assert.equal(parseDigestChallenge(null), undefined);
        assert.equal(parseDigestChallenge("Digest qop=auth"), undefined, "no nonce");
    });

    it("computes the response of the RFC 2617 example", () => {
        const challenge = parseDigestChallenge(RFC_CHALLENGE);
        assert.ok(challenge);
        const header = digestAuthorization({
            challenge,
            username: "Mufasa",
            password: "Circle Of Life",
            method: "GET",
            uri: "/dir/index.html",
            nc: 1,
            cnonce: "0a4f113b",
        });
        assert.match(header, /^Digest /);
        assert.match(header, /response="6629fae49393a05397450978507c4ef1"/);
        assert.match(header, /username="Mufasa"/);
        assert.match(header, /uri="\/dir\/index.html"/);
        assert.match(header, /qop=auth,/);
        assert.match(header, /nc=00000001/);
        assert.match(header, /cnonce="0a4f113b"/);
        assert.match(header, /opaque="5ccc069c403ebaf9f0171e9517f40e41"/);
    });

    it("computes the response without qop (RFC 2069)", () => {
        // HA1 = md5("u:r:p"), HA2 = md5("GET:/x"), response = md5(HA1:n:HA2), computed independently with md5sum
        const header = digestAuthorization({
            challenge: { realm: "r", nonce: "n", qop: undefined, opaque: undefined, algorithm: undefined },
            username: "u",
            password: "p",
            method: "GET",
            uri: "/x",
            nc: 1,
            cnonce: "c",
        });
        assert.match(header, /response="3042aef13752cb1d63f6787a080ffdfc"/);
        assert.doesNotMatch(header, /qop=/);
    });
});
