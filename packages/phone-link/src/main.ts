import { PHONE_LINK_PORT, startPhoneLink } from "./server";

/**
 * Off unless asked for. Without COBBLE_PHONE_LINK=1 (or --enable) this exits
 * before any port is opened.
 */
const enabled = process.env.COBBLE_PHONE_LINK === "1" || process.argv.includes("--enable");
if (!enabled) {
  console.log("The phone link is off. Start it with COBBLE_PHONE_LINK=1 pnpm --filter @openreel/phone-link start");
  process.exit(0);
}
const editorOrigins = (process.env.COBBLE_EDITOR_ORIGIN ?? "").split(",").map((origin) => origin.trim()).filter(Boolean);
const link = await startPhoneLink({ port: PHONE_LINK_PORT, editorOrigins });
console.log(`Cobble phone link is on, port ${link.port}. Open Import from phone in the editor and scan the code.`);
console.log("Signalling only. Video bytes are not stored here.");
