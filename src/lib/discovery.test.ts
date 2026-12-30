import assert from "node:assert/strict";
import { FakeUdpResponder } from "../../test/lib/fake-udp-responder.ts";
import { realTimer, waitFor } from "../../test/lib/test-adapter.ts";
import { discoverHosts, ipv4Networks } from "./discovery.ts";

/** Number of open UDP sockets of this process. */
function openUdpSockets(): number {
    return process.getActiveResourcesInfo().filter(name => name === "UDPWrap").length;
}

/**
 * Waits until the closed sockets are gone: Node.js frees a closed socket one turn of the event loop after
 * its `close` callback.
 *
 * @param count - The number of sockets that were open before the search
 */
async function assertSocketsBackTo(count: number): Promise<void> {
    await waitFor(() => openUdpSockets() === count, `${count} open UDP sockets`, 200);
}

describe("discoverHosts", () => {
    let responder: FakeUdpResponder;

    beforeEach(async () => {
        responder = new FakeUdpResponder();
        await responder.start();
    });

    afterEach(async () => {
        await responder.stop();
    });

    function options(timeoutMs = 200): Parameters<typeof discoverHosts>[0] {
        return {
            networks: [{ address: "127.0.0.1", broadcast: "127.0.0.1" }],
            port: responder.port,
            localPort: 0,
            timeoutMs,
            setTimer: realTimer,
        };
    }

    it("finds the address of an Appliance that answers", async () => {
        const hosts = await discoverHosts(options());

        assert.deepEqual(hosts, ["127.0.0.1"]);
        assert.deepEqual(responder.requests, ["DISCOVERY_LAN_INTERFACE_REQUEST"]);
    });

    it("finds nothing and leaves no socket open when no Appliance answers", async () => {
        responder.answer = undefined;
        const before = openUdpSockets();

        const hosts = await discoverHosts(options());

        assert.deepEqual(hosts, []);
        await assertSocketsBackTo(before);
    });

    it("leaves no socket open after a search with answers", async () => {
        const before = openUdpSockets();

        await discoverHosts(options());

        await assertSocketsBackTo(before);
    });

    it("ignores answers that are not the V-ZUG search answer", async () => {
        responder.answer = "SOMETHING_ELSE";

        assert.deepEqual(await discoverHosts(options()), []);
    });

    it("answers within the timeout and skips a network it can't search", async () => {
        const start = Date.now();

        const hosts = await discoverHosts({
            ...options(300),
            networks: [
                { address: "192.0.2.1", broadcast: "192.0.2.255" },
                { address: "127.0.0.1", broadcast: "127.0.0.1" },
            ],
        });

        assert.deepEqual(hosts, ["127.0.0.1"]);
        assert.ok(Date.now() - start < 1_000, "the search ends after the timeout");
    });
});

describe("ipv4Networks", () => {
    it("lists the external IPv4 networks with their broadcast addresses", () => {
        const networks = ipv4Networks({
            lo: [{ family: "IPv4", internal: true, address: "127.0.0.1", netmask: "255.0.0.0" }],
            eth0: [
                { family: "IPv4", internal: false, address: "192.168.1.20", netmask: "255.255.255.0" },
                { family: "IPv6", internal: false, address: "fe80::1", netmask: "ffff:ffff:ffff:ffff::" },
            ],
            wlan0: [{ family: 4, internal: false, address: "10.1.2.3", netmask: "255.255.240.0" }],
        });

        assert.deepEqual(networks, [
            { address: "192.168.1.20", broadcast: "192.168.1.255" },
            { address: "10.1.2.3", broadcast: "10.1.15.255" },
        ]);
    });
});
