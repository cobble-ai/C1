import { ChevronDown, Columns3, ListTree } from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@openreel/ui";
import { useT } from "@openreel/i18n/react";
import { useVersions } from "../../../stores/versions-store";
import { switchToVersion } from "../../../agent-bridge/version-timeline";

/** "Main version ▾" in the title bar: the version on screen, the others to switch to, and the side-by-side view. */
export function VersionPicker() {
  const t = useT();
  const set = useVersions((state) => state.set);
  const current = set.versions.find((version) => version.id === set.currentId);
  const label = !current || current.id === set.mainId ? t("Main version") : current.name;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="cb-tb-btn" data-testid="version-picker" aria-label={t("Version: {name}", { name: label })} title={t("Switch version")}>
          {/* With one version there is nothing to tell apart: the mark is enough. */}
          <ListTree aria-hidden />{set.versions.length > 1 && <span className="max-w-48 truncate">{label}</span>}<ChevronDown aria-hidden className="cb-chev" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuLabel className="text-[13px] font-normal text-fg-2">{t("Versions")}</DropdownMenuLabel>
        {set.versions.map((version) => (
          <DropdownMenuItem key={version.id} data-testid="version-picker-item" data-version-id={version.id} onSelect={() => switchToVersion(version.id)}>
            <span className="min-w-0 flex-1 truncate">{version.name}</span>
            {version.id === set.mainId && <span className="text-[13px] text-fg-2">{t("main")}</span>}
            {version.id === set.currentId && <span aria-label={t("On screen")} className="text-fg">✓</span>}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem data-testid="open-variations" onSelect={() => window.dispatchEvent(new Event("cobble:variations"))}>
          <Columns3 size={14} aria-hidden />{t("See all side by side")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
