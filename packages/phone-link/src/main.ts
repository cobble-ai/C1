import { PHONE_LINK_PORT, startPhoneLink } from "./server";

const link = await startPhoneLink({ port: PHONE_LINK_PORT });
console.log(`Cobble phone link ${link.url}`);
console.log("Signalling only. Video bytes are not stored here.");
