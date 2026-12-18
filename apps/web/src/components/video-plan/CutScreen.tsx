/** Making the cut (#/project/<id>/cut): see cut/MakingTheCut.tsx. */
import React from "react";
import { MakingTheCut } from "./cut/MakingTheCut";

export const CutScreen: React.FC<{ projectId?: string }> = () => <MakingTheCut />;
