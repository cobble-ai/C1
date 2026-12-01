import { useCallback } from "react";

type EventProperties = Record<string, string | number | boolean | null>;

/**
 * Cobble Desktop sends no telemetry. Call sites stay in place and do nothing,
 * even when a PostHog key is present in the environment.
 */
export function useAnalytics() {
  const track = useCallback((_event: string, _properties?: EventProperties) => {}, []);
  const identify = useCallback((_userId: string, _properties?: EventProperties) => {}, []);
  return { track, identify, isEnabled: false as const };
}

export const AnalyticsEvents = {
  PROJECT_CREATED: "project_created",
  PROJECT_OPENED: "project_opened",
  PROJECT_EXPORTED: "project_exported",
  CLIP_ADDED: "clip_added",
  TEXT_ADDED: "text_added",
  EFFECT_APPLIED: "effect_applied",
  PARTICLE_EFFECT_ADDED: "particle_effect_added",
  TEMPLATE_USED: "template_used",
} as const;
