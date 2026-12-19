/** Making the cut (#/project/<id>/cut): see cut/MakingTheCut.tsx. The path bar's Cut step. */
import React from "react";
import { MakingTheCut } from "./cut/MakingTheCut";
import { PathBar } from "./PathBar";
import { TourMark } from "./TourMark";

export const CutScreen: React.FC<{ projectId?: string }> = () => (
  <div className="flex h-full w-full flex-col overflow-y-auto bg-bg">
    <PathBar current="cut" />
    <TourMark mark="cut" />
    <MakingTheCut />
  </div>
);
