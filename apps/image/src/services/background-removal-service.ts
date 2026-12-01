export type BackgroundMode = "transparent" | "color" | "blur";

export interface BackgroundRemovalOptions {
  mode: BackgroundMode;
  backgroundColor?: string;
  blurAmount?: number;
}

export const DEFAULT_OPTIONS: BackgroundRemovalOptions = {
  mode: "transparent",
  backgroundColor: "#ffffff",
  blurAmount: 15,
};

const REFUSED =
  "Cobble Desktop does not include background removal. The upstream image app used @imgly/background-removal, which is AGPL-3.0.";

export class BackgroundRemovalService {
  async removeBackground(
    _imageSource: HTMLImageElement | ImageBitmap | string,
    _options: Partial<BackgroundRemovalOptions> = {},
    _onProgress?: (progress: number) => void,
  ): Promise<string> {
    throw new Error(REFUSED);
  }
}

let serviceInstance: BackgroundRemovalService | null = null;

export function getBackgroundRemovalService(): BackgroundRemovalService {
  if (!serviceInstance) {
    serviceInstance = new BackgroundRemovalService();
  }
  return serviceInstance;
}
