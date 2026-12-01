export interface AnswerLine {
  id: string;
  keeper: string;
  pauseBefore: boolean;
}

export interface AnswerKey {
  id: string;
  scripted: boolean;
  order: string[];
  lines: AnswerLine[];
  captions: { minWords: number; maxWords: number };
  versionChange: string;
}

export interface CutResult {
  order: string[];
  chosen: Record<string, string>;
  pausesCut: string[];
  captionWords: number[];
  versionChanges: Record<string, string>;
}

export interface CutScore {
  takes: number;
  order: number;
  pauses: number;
  captions: number;
  versions: number;
  total: number;
}

/** 1 when the cut matches the key, 0 when it does not. Each part is that fraction. */
export function scoreCut(key: AnswerKey, cut: CutResult): CutScore {
  const takes = key.lines.filter((line) => cut.chosen[line.id] === line.keeper).length / key.lines.length;
  const order = key.order.every((id, index) => cut.order[index] === id) ? 1 : 0;
  const expectedPauses = key.lines.filter((line) => line.pauseBefore).map((line) => line.id);
  const pauses = expectedPauses.length === 0 ? 1 : expectedPauses.filter((id) => cut.pausesCut.includes(id)).length / expectedPauses.length;
  const captions = cut.captionWords.length === 0
    ? 0
    : cut.captionWords.filter((count) => count >= key.captions.minWords && count <= key.captions.maxWords).length / cut.captionWords.length;
  const changes = Object.values(cut.versionChanges);
  const versions = changes.length === 0 ? 0 : changes.filter((change) => change === key.versionChange).length / changes.length;
  const parts = { takes, order, pauses, captions, versions };
  return { ...parts, total: (takes + order + pauses + captions + versions) / 5 };
}
