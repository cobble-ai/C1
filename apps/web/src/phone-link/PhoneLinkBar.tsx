import { useEffect, useState } from "react";
import { acceptChunk, decodeChunk } from "@openreel/phone-link/wire";
import { useProjectStore } from "../stores/project-store";
import { useT } from "@openreel/i18n/react";

/** The phone link's port: 47322, or `?phonePort=` (tests use a free port). */
function phonePort(): number {
  const requested = Number(new URLSearchParams(window.location.search).get("phonePort"));
  return Number.isInteger(requested) && requested > 0 && requested < 65536 ? requested : 47322;
}

interface SessionCard {
  url: string;
  qr: string;
}

interface Incoming {
  id: string;
  name: string;
  size: number;
  mime: string;
  received: number;
  parts: Uint8Array[];
}

/**
 * QR for a phone on the same network. The page it opens sends the original
 * file over WebRTC. This computer only exchanges the connection details.
 */
const PHONE_LINK_COMMAND = "COBBLE_PHONE_LINK=1 pnpm --filter @openreel/phone-link start";

export function PhoneLinkBar() {
  const t = useT();
  const PORT = phonePort();
  const [card, setCard] = useState<SessionCard | null>(null);
  /** Files that arrived and wait for the person to add them. Nothing is imported without a click (AUDIT.md H1). */
  const [waiting, setWaiting] = useState<File[]>([]);
  const [progress, setProgress] = useState("");
  const [received, setReceived] = useState({ name: "", bytes: 0 });

  useEffect(() => {
    if (typeof RTCPeerConnection === "undefined") return;
    let closed = false;
    const pc = new RTCPeerConnection({ iceServers: [] });
    const files = new Map<string, Incoming>();
    let remoteSet = false;
    const ice: RTCIceCandidateInit[] = [];

    const sendSignal = async (body: unknown) => {
      const ready = await fetchSessionToken();
      if (!ready) return;
      await fetch(`http://127.0.0.1:${PORT}/signal/${ready}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ from: "desk", body }),
      });
    };

    let token = "";
    async function fetchSessionToken(): Promise<string> {
      if (token) return token;
      const response = await fetch(`http://127.0.0.1:${PORT}/session`).catch(() => null);
      if (!response?.ok) return "";
      const json = (await response.json()) as SessionCard & { token?: string };
      token = json.token ?? tokenFromUrl(json.url);
      if (!closed) setCard({ url: json.url, qr: json.qr });
      return token;
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) void sendSignal({ kind: "ice", candidate: event.candidate.toJSON() });
    };
    pc.ondatachannel = (event) => {
      const channel = event.channel;
      channel.binaryType = "arraybuffer";
      channel.onmessage = (message) => {
        if (typeof message.data === "string") {
          const body = JSON.parse(message.data) as { type?: string; id?: string; name?: string; size?: number; mime?: string };
          if (body.type !== "file" || !body.id || !body.name || body.size === undefined) return;
          const existing = files.get(body.id);
          const incoming: Incoming = existing ?? { id: body.id, name: body.name, size: body.size, mime: body.mime || "application/octet-stream", received: 0, parts: [] };
          files.set(body.id, incoming);
          channel.send(JSON.stringify({ type: "ack", id: body.id, offset: incoming.received }));
          return;
        }
        const chunk = decodeChunk(message.data as ArrayBuffer);
        if (!chunk) return;
        const incoming = files.get(chunk.id);
        if (!incoming) return;
        const next = acceptChunk(incoming.received, chunk.offset, chunk.bytes);
        if (next.ok && next.fresh.byteLength) {
          incoming.parts.push(next.fresh);
          incoming.received = next.received;
        }
        channel.send(JSON.stringify({ type: "ack", id: chunk.id, offset: incoming.received }));
        setProgress(`${incoming.name} ${incoming.size ? Math.round((100 * incoming.received) / incoming.size) : 0}%`);
        if (incoming.received === incoming.size) {
          const blob = new Blob(incoming.parts.map((part) => Uint8Array.from(part)), { type: incoming.mime });
          incoming.parts = [];
          setReceived({ name: incoming.name, bytes: incoming.size });
          const file = new File([blob], incoming.name, { type: incoming.mime });
          setWaiting((list) => [...list, file]);
        }
      };
    };

    const timer = window.setTimeout(() => void (async () => {
      const ready = await fetchSessionToken();
      if (!ready || closed) return;
      let after = 0;
      while (!closed) {
        const response = await fetch(`http://127.0.0.1:${PORT}/signal/${ready}?role=desk&after=${after}`).catch(() => null);
        const message = await response?.json().catch(() => null) as { n?: number; body?: { kind?: string; sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit } } | null;
        if (!message?.body || closed) continue;
        if (typeof message.n === "number") after = message.n;
        if (message.body.kind === "offer" && message.body.sdp) {
          await pc.setRemoteDescription(message.body.sdp);
          remoteSet = true;
          for (const candidate of ice) await pc.addIceCandidate(candidate).catch(() => undefined);
          ice.length = 0;
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await fetch(`http://127.0.0.1:${PORT}/signal/${ready}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ from: "desk", body: { kind: "answer", sdp: pc.localDescription } }),
          });
        }
        if (message.body.kind === "ice" && message.body.candidate) {
          if (!remoteSet) ice.push(message.body.candidate);
          else await pc.addIceCandidate(message.body.candidate).catch(() => undefined);
        }
      }
    })(), 0);

    return () => {
      closed = true;
      window.clearTimeout(timer);
      pc.close();
    };
  }, []);

  return (
    <div data-testid="phone-link" className="flex items-center gap-2 border-t border-border bg-bg px-2 py-1 text-[11px] text-fg-2">
      <span className="font-medium text-fg">{t("From phone")}</span>
      {card ? (
        <>
          {/* An image cannot run script, whatever answered on the port (AUDIT.md H2). */}
          <img className="h-12 w-12 shrink-0 bg-bg-1" data-testid="phone-link-qr" alt={t("QR code for the phone")} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(card.qr)}`} />
          <span className="min-w-0 flex-1 truncate" data-testid="phone-link-url">{card.url}</span>
        </>
      ) : (
        <span>{t("Start the phone link, then this code appears.")} <code>{PHONE_LINK_COMMAND}</code></span>
      )}
      <span data-testid="phone-link-received" data-bytes={received.bytes} data-name={received.name}>{progress}</span>
      {waiting.map((file, index) => (
        <span key={`${file.name}-${index}`} className="flex items-center gap-1" data-testid="phone-link-waiting">
          <span className="truncate">{file.name}</span>
          <button
            type="button"
            className="text-fg hover:text-accent"
            onClick={() => {
              setWaiting((list) => list.filter((item) => item !== file));
              void useProjectStore.getState().importMedia(file).catch(() => undefined);
            }}
          >
            {t("Add to project")}
          </button>
          <button type="button" className="text-fg-2 hover:text-fg" onClick={() => setWaiting((list) => list.filter((item) => item !== file))}>
            {t("Discard")}
          </button>
        </span>
      ))}
    </div>
  );
}

function tokenFromUrl(url: string): string {
  const parts = url.split("/");
  return parts[parts.length - 1] ?? "";
}
