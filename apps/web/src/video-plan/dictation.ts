/**
 * The Script screen's mic (prompt 17): record the person, then transcribe the recording on the same path their clips
 * use (Cobble's whisper.cpp on this computer when it runs, otherwise Whisper in this browser). Nothing leaves the
 * computer. There is no mic where the browser cannot record.
 */
import { useCallback, useEffect, useRef, useState } from "react";

export type DictationState = "idle" | "recording" | "transcribing";

export function dictationSupported(): boolean {
  return typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== "undefined";
}

/** The words of a transcription, as one line of text. */
export function wordsOfCues(cues: ReadonlyArray<{ text?: string }>): string {
  return cues.map((cue) => (cue.text ?? "").trim()).filter(Boolean).join(" ").replace(/\s+([,.!?;:])/g, "$1").replace(/\s{2,}/g, " ").trim();
}

export function useDictation(onText: (text: string) => void) {
  const [state, setState] = useState<DictationState>("idle");
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const textRef = useRef(onText);
  textRef.current = onText;

  const release = () => {
    window.clearInterval(timer.current);
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
  };
  useEffect(() => () => { recorder.current?.state === "recording" && recorder.current.stop(); release(); }, []);

  const start = useCallback(async () => {
    setError("");
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = media;
      const chunks: Blob[] = [];
      const rec = new MediaRecorder(media);
      recorder.current = rec;
      rec.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      rec.onstop = async () => {
        release();
        const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
        if (!blob.size) { setState("idle"); setError("Nothing was recorded. Try again, or type it."); return; }
        setState("transcribing");
        try {
          const { transcribeAudioBlob } = await import("../services/source-transcripts/transcribe");
          const outcome = await transcribeAudioBlob(blob, { name: "your idea", id: `dictation-${Date.now().toString(36)}` });
          const text = wordsOfCues(outcome.cues);
          if (text) textRef.current(text);
          else setError("No words were heard. Try again, or type it.");
        } catch (e) {
          setError(e instanceof Error && e.message ? e.message : "The words could not be worked out. Type it instead.");
        } finally {
          setState("idle");
        }
      };
      rec.start();
      setSeconds(0);
      const began = Date.now();
      timer.current = window.setInterval(() => setSeconds(Math.floor((Date.now() - began) / 1000)), 500);
      setState("recording");
    } catch (e) {
      release();
      setState("idle");
      setError(e instanceof DOMException && e.name === "NotAllowedError" ? "The microphone is not allowed. Type it instead, or allow it and try again." : "The microphone could not start. Type it instead.");
    }
  }, []);

  const stop = useCallback(() => {
    if (recorder.current?.state === "recording") recorder.current.stop();
  }, []);

  const toggle = useCallback(() => { if (state === "recording") stop(); else if (state === "idle") void start(); }, [state, start, stop]);
  return { state, error, seconds, toggle, supported: dictationSupported() };
}
