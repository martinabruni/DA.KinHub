import { useSyncExternalStore } from "react";

export const panelSizes = {
  minimum: "12.5rem",
  maximum: "26rem",
  chatMinimum: "42%",
  settings: "16rem",
  activity: "18.75rem",
} as const;

const desktopQuery = "(min-width: 48rem)";

function subscribe(onChange: () => void) {
  const query = matchMedia(desktopQuery);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function useDesktopLayout() {
  return useSyncExternalStore(subscribe, () => matchMedia(desktopQuery).matches);
}
