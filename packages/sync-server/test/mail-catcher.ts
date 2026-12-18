import { SMTPServer } from "smtp-server";
import type { AddressInfo } from "node:net";

/** An in-process SMTP server that keeps every message it is sent. */
export async function mailCatcher() {
  const messages: Array<{ to: string; text: string }> = [];
  const waiters: Array<() => void> = [];
  const smtp = new SMTPServer({
    authOptional: true,
    disabledCommands: ["STARTTLS"],
    onData(stream, session, done) {
      let raw = "";
      stream.on("data", (chunk: Buffer) => (raw += chunk.toString("utf8")));
      stream.on("end", () => {
        messages.push({ to: session.envelope.rcptTo.map((r) => r.address).join(","), text: raw });
        waiters.splice(0).forEach((wake) => wake());
        done();
      });
    },
  });
  await new Promise<void>((resolve) => smtp.listen(0, "127.0.0.1", resolve));
  const port = (smtp.server.address() as AddressInfo).port;
  return {
    url: `smtp://127.0.0.1:${port}`,
    messages,
    /** The newest code sent to this address. */
    async codeFor(email: string, after = 0): Promise<string> {
      const deadline = Date.now() + 5000;
      for (;;) {
        const found = messages.slice(after).filter((m) => m.to === email).pop();
        const code = found?.text.match(/code is (\d{6})/)?.[1];
        if (code) return code;
        if (Date.now() > deadline) throw new Error(`no code for ${email}`);
        await new Promise<void>((resolve) => {
          waiters.push(resolve);
          setTimeout(resolve, 200);
        });
      }
    },
    close: () => new Promise<void>((resolve) => smtp.close(() => resolve())),
  };
}
