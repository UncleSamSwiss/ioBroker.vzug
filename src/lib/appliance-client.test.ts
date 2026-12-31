import assert from "node:assert/strict";
import { join } from "node:path";
import { FakeAppliance } from "../../test/lib/fake-appliance.ts";
import { realTimer } from "../../test/lib/test-adapter.ts";
import { ApplianceClient, ApplianceError } from "./appliance-client.ts";

const V4000 = join(__dirname, "../../test/fixtures/adoradish-v4000");

describe("ApplianceClient", () => {
    let fake: FakeAppliance;
    let client: ApplianceClient;

    beforeEach(async () => {
        fake = new FakeAppliance(V4000, "idle");
        await fake.start();
        client = new ApplianceClient({ host: fake.host, retryDelayMs: 0, setTimer: realTimer });
    });

    afterEach(async () => {
        client.close();
        await fake.stop();
    });

    /**
     * Number of requests of one command.
     *
     * @param command - The command
     */
    function sent(command: string): number {
        return fake.requests.filter(r => r.command === command).length;
    }

    it("retries a read that fails once", async () => {
        fake.failNext("ai", "getDeviceStatus");
        const status = await client.getAiDeviceStatus();
        assert.equal(status.Serial, "00000 000000");
        assert.equal(sent("getDeviceStatus"), 2);
    });

    for (const [component, command, value] of [
        ["hh", "setDSP_BUTTON_SOUND", "LAUT"],
        ["hh", "doECO_MGMT_RESET_AVG", undefined],
        ["hh", "setProgram", '{"id":50}'],
        ["hh", "setcmdPartyCooling", "true"],
        ["ai", "checkUpdate", undefined],
        ["ai", "doHHGUpdate", undefined],
    ] as const) {
        it(`sends ${command} only once when the Appliance answers it with an error`, async () => {
            fake.failNext(component, command);
            await assert.rejects(
                client.commandText(component, command, value === undefined ? {} : { value }),
                (e: unknown) => e instanceof ApplianceError && e.kind === "invalidAnswer",
            );
            assert.equal(sent(command), 1);
        });
    }

    it("treats HTTP 403 as refused and sends the write only once", async () => {
        // recorded: an AdoraDish V4000 answers setProgram while its display is off with this
        fake.failNext("hh", "setProgram", { status: 403, body: '{"error":{"code":403.02}}' });
        await assert.rejects(
            client.commandText("hh", "setProgram", { value: '{"id":50}' }),
            (e: unknown) => e instanceof ApplianceError && e.kind === "refused" && e.code === 403.02,
        );
        assert.equal(sent("setProgram"), 1);
    });
});
