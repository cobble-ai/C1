import { createServer, type Server } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { onFreePort } from "./free-port";

const open: Server[] = [];
const listen = (port: number) => new Promise<number>((resolve, reject) => {
  const server = createServer();
  open.push(server);
  server.once("error", reject);
  server.listen(port, "127.0.0.1", () => resolve((server.address() as { port: number }).port));
});
afterEach(() => { for (const server of open.splice(0)) server.close(); });

describe("yesterday's bridge is still running", () => {
  it("starts on the next free port", async () => {
    const taken = await listen(0), free = await listen(0);
    await new Promise((done) => open.pop()!.close(done));
    expect(await onFreePort([taken, free], listen)).toBe(free);
  });
  it("says so when every port is taken, and stops at any other failure", async () => {
    const taken = await listen(0);
    await expect(onFreePort([taken], listen)).rejects.toMatchObject({ code: "EADDRINUSE" });
    const tried: number[] = [];
    await expect(onFreePort([1, 2], async (port) => { tried.push(port); throw new Error("no"); })).rejects.toThrow("no");
    expect(tried).toEqual([1]);
  });
});
