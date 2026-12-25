/** Starts on the first of these ports that nothing uses. Any other failure, or none free, is the caller's to say. */
export async function onFreePort<T>(ports: readonly number[], start: (port: number) => Promise<T>): Promise<T> {
  for (const [at, port] of ports.entries()) {
    try {
      return await start(port);
    } catch (error) {
      if ((error as { code?: string } | null)?.code !== "EADDRINUSE" || at === ports.length - 1) throw error;
    }
  }
  throw new Error("No port to start on.");
}
