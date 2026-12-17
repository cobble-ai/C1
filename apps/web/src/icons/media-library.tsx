import { Film, Search, Sparkles, Upload, Video, type LucideIcon } from "lucide-react";

// Cobble uses one icon set, Lucide. These names are what the media panel asks for.
const icons: Record<string, LucideIcon> = {
  "empty-upload": Upload,
  "import": Upload,
  "recipe-start": Sparkles,
  "record": Video,
  "record-start": Video,
  "search": Search,
  "stock-start": Film,
};

export function MediaLibraryIcon({ name, className }: { name: "empty-upload" | "import" | "recipe-start" | "record" | "record-start" | "search" | "stock-start"; className?: string }) {
  const Icon = icons[name];
  return <Icon className={className} size={16} aria-hidden focusable={false} />;
}
