import { describe, expect, it } from "vitest";
import WebSocket from "ws";
import { startBridgeHttp } from "./http";
import { PairingGate } from "./pairing";
import { EditorRelay } from "./relay";

describe("closing the bridge", () => {
  it("ends with an editor socket still open (Ctrl+C while the tab is connected)", async () => {
    const gate = new PairingGate();
    gate.arm("close-test-token-0123456789");
    const http = await startBridgeHttp({ port: 0, gate, relay: new EditorRelay(gate), editorOrigins: ["https://cobble.example"] });
    const socket = new WebSocket(`ws://127.0.0.1:${http.port}/editor`, { origin: "https://cobble.example" });
    await new Promise<void>((resolve, reject) => { socket.once("open", () => resolve()); socket.once("error", reject); });
    const closed = new Promise<number>((resolve) => socket.once("close", (code) => resolve(code)));
    const started = Date.now();
    await http.close();
    expect(Date.now() - started).toBeLessThan(1_500);
    await closed;
  });
});
