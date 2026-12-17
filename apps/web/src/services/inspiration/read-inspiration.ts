/**
 * Read a reference video on this device (speech with the editor's own transcriber, frames with its own decoder)
 * and put its card on the board. Nothing leaves the device and the file is not kept.
 */
import { readVideo, type AnalysisOptions } from "../style/style-analysis";
import { cardFromReading } from "./inspiration";
import { useInspirationStore } from "../../stores/inspiration-store";

export async function addInspirationVideo(
  file: File,
  options: AnalysisOptions & { onStep?: (step: string, fraction: number) => void } = {},
): Promise<string> {
  const item = useInspirationStore.getState().addVideo(file.name);
  try {
    const reading = await readVideo(file, options, (step, fraction) => options.onStep?.(step, fraction));
    useInspirationStore.getState().setReading(item.id, cardFromReading(reading), reading.notes);
  } catch (error) {
    useInspirationStore.getState().setFailed(item.id, `${file.name} could not be read: ${error instanceof Error ? error.message : "unknown error"}.`);
  }
  return item.id;
}
