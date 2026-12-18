import { readConfig } from "./config";
import { createSyncServer } from "./server";

/** Start the sync server from the environment. `--migrate-only` creates the tables and exits. */
const config = readConfig();
const sync = createSyncServer(config);
if (process.argv.includes("--migrate-only")) {
  await sync.purge();
  await sync.close();
  console.log("Tables are ready.");
} else {
  const address = await sync.listen();
  const on = Object.entries({ "email code": config.email, Google: config.google, GitHub: config.github }).filter(([, value]) => value).map(([name]) => name);
  console.log(`Cobble sync is listening on ${address} (public address ${config.publicURL}).`);
  console.log(`Sign-in methods on: ${on.length ? on.join(", ") : "none — set SMTP_URL and MAIL_FROM, or Google or GitHub keys"}.`);
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => void sync.close().then(() => process.exit(0)));
}
