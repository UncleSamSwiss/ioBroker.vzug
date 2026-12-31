/**
 * A fake V-ZUG Appliance for the network search: a UDP socket on 127.0.0.1 that answers
 * `DISCOVERY_LAN_INTERFACE_REQUEST` with `DISCOVERY_LAN_INTERFACE_RESPONSE`, like an Appliance does.
 * Only imports `node:` modules.
 */

import { createSocket, type Socket } from "node:dgram";

export class FakeUdpResponder {
    /** Requests received, as text. */
    public readonly requests: string[] = [];
    /** What the responder answers; `undefined` answers nothing. */
    public answer: string | undefined = "DISCOVERY_LAN_INTERFACE_RESPONSE";
    private socket: Socket | undefined;

    /** The port the responder listens on (after `start()`). */
    public get port(): number {
        if (!this.socket) {
            throw new Error("The responder is not started");
        }
        return this.socket.address().port;
    }

    public async start(): Promise<void> {
        const socket = createSocket("udp4");
        this.socket = socket;
        socket.on("message", (message, sender) => {
            this.requests.push(message.toString());
            if (this.answer !== undefined && message.toString() === "DISCOVERY_LAN_INTERFACE_REQUEST") {
                socket.send(this.answer, sender.port, sender.address);
            }
        });
        await new Promise<void>(resolve => socket.bind(0, "127.0.0.1", resolve));
    }

    public async stop(): Promise<void> {
        const socket = this.socket;
        this.socket = undefined;
        if (socket) {
            await new Promise<void>(resolve => socket.close(() => resolve()));
        }
    }
}
