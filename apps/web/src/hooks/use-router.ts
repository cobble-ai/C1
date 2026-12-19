import { useState, useEffect, useCallback, useMemo } from "react";
import { MOTION_CREATOR_ENABLED } from "../config/features";

type AppRoute =
  | "home"
  | "editor"
  | "new"
  | "share"
  | "motion"
  // The video plan's screens (prompt 11): #/project/<id>/script, #/new-video, #/project/<id>/plan, #/project/<id>/cut
  | "script"
  | "new-video"
  | "plan"
  | "cut"
  // Prompt 13: Film (#/project/<id>/film) and the end screen (#/project/<id>/done)
  | "film"
  | "done";

/** Screens that belong to one project: #/project/<projectId>/<screen>. */
export const PROJECT_SCREENS: readonly AppRoute[] = ["script", "film", "plan", "cut", "done"];
/** Every video-plan screen (they render outside the editor). */
export const VIDEO_PLAN_ROUTES: readonly string[] = ["script", "film", "new-video", "plan", "cut", "done"];

export type { AppRoute };

/** Routes that used to be screens of their own (the welcome screen, templates, recent projects). They go home. */
const LEGACY_HOME_ROUTES: readonly string[] = ["", "welcome", "templates", "recent"];

interface RouteParams {
  dimensions?: string;
  preset?: string;
  width?: string;
  height?: string;
  fps?: string;
  tab?: string;
  shareId?: string;
  compositionId?: string;
  /** The project a video-plan screen is about. */
  projectId?: string;
}

interface RouterState {
  route: AppRoute;
  params: RouteParams;
}

/** The old welcome, templates and recent routes become home, in the address bar too. */
function redirectLegacyHash(): void {
  if (typeof window === "undefined") return;
  const first = window.location.hash.replace(/^#\/?/, "").split(/[/?]/)[0];
  if (first && LEGACY_HOME_ROUTES.includes(first)) window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#/home`);
}

function parseHash(hash: string): RouterState {
  const cleanHash = hash.replace(/^#\/?/, "");
  const [path, queryString] = cleanHash.split("?");

  const params: RouteParams = {};
  if (queryString) {
    const searchParams = new URLSearchParams(queryString);
    searchParams.forEach((value, key) => {
      params[key as keyof RouteParams] = value;
    });
  }

  const pathParts = path.split("/");
  let route: AppRoute = (LEGACY_HOME_ROUTES.includes(pathParts[0]) ? "home" : pathParts[0]) as AppRoute;
  const validRoutes: AppRoute[] = ["home", "editor", "new", "share", "motion", "new-video", ...PROJECT_SCREENS];

  if (pathParts[0] === "project" && pathParts[1] && PROJECT_SCREENS.includes(pathParts[2] as AppRoute)) {
    params.projectId = decodeURIComponent(pathParts[1]);
    route = pathParts[2] as AppRoute;
  }

  if (route === "share" && pathParts[1]) {
    params.shareId = pathParts[1];
  }

  if (route === "motion" && !MOTION_CREATOR_ENABLED) {
    route = "editor";
  }

  return {
    route: validRoutes.includes(route) ? route : "home",
    params,
  };
}

function buildHash(route: AppRoute, params?: RouteParams): string {
  if (route === "motion" && !MOTION_CREATOR_ENABLED) {
    route = "editor";
    params = undefined;
  }
  let hash = `#/${route}`;
  if (PROJECT_SCREENS.includes(route) && params?.projectId) {
    hash = `#/project/${encodeURIComponent(params.projectId)}/${route}`;
    const { projectId: _id, ...rest } = params;
    params = rest;
  }

  if (params && Object.keys(params).length > 0) {
    const searchParams = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null) {
        searchParams.set(key, String(value));
      }
    });
    const queryString = searchParams.toString();
    if (queryString) {
      hash += `?${queryString}`;
    }
  }

  return hash;
}

export function useRouter() {
  const [state, setState] = useState<RouterState>(() => {
    if (typeof window !== "undefined") {
      const parsed = parseHash(window.location.hash);
      redirectLegacyHash();
      return parsed;
    }
    return { route: "home", params: {} };
  });

  useEffect(() => {
    const handleHashChange = () => {
      const parsed = parseHash(window.location.hash);
      redirectLegacyHash();
      setState(parsed);
    };

    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  const navigate = useCallback((route: AppRoute, params?: RouteParams) => {
    const hash = buildHash(route, params);
    window.location.hash = hash;
  }, []);

  const updateParams = useCallback(
    (newParams: Partial<RouteParams>) => {
      const hash = buildHash(state.route, { ...state.params, ...newParams });
      window.location.hash = hash;
    },
    [state.route, state.params],
  );

  const clearParams = useCallback(() => {
    const hash = buildHash(state.route);
    window.location.hash = hash;
  }, [state.route]);

  const parsedDimensions = useMemo(() => {
    const { dimensions, width, height } = state.params;

    if (dimensions) {
      const match = dimensions.match(/^(\d+)x(\d+)$/i);
      if (match) {
        return {
          width: parseInt(match[1], 10),
          height: parseInt(match[2], 10),
        };
      }
    }

    if (width && height) {
      return { width: parseInt(width, 10), height: parseInt(height, 10) };
    }

    return null;
  }, [state.params]);

  const fps = useMemo(() => {
    const { fps } = state.params;
    if (fps) {
      const parsed = parseInt(fps, 10);
      if (!isNaN(parsed) && parsed > 0 && parsed <= 120) {
        return parsed;
      }
    }
    return 30;
  }, [state.params]);

  return {
    route: state.route,
    params: state.params,
    navigate,
    updateParams,
    clearParams,
    parsedDimensions,
    fps,
  };
}
