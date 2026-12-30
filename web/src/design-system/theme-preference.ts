import { darkPreference, systemThemes, themeIds, themes, themeStorageKey, type ThemeId } from "./themes";

type ThemeChoice = ThemeId | "system";
const changeEvent = "kinhub-theme-change";
const colorPreference = () => window.matchMedia(darkPreference);

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return value === "system" || themeIds.some((id) => id === value);
}

function readChoice(): ThemeChoice {
  try {
    const saved = localStorage.getItem(themeStorageKey);
    if (isThemeChoice(saved)) return saved;
  } catch { /* The browser may block storage. */ }
  return "system";
}

export function getThemeChoice(): ThemeChoice {
  const active = document.documentElement.dataset.theme;
  return isThemeChoice(active) ? active : "system";
}

export function getResolvedTheme() {
  const choice = getThemeChoice();
  return choice === "system" ? systemThemes[colorPreference().matches ? "dark" : "light"] : choice;
}

function applyTheme(choice: ThemeChoice) {
  document.documentElement.dataset.theme = choice;
  document.querySelector('meta[name="theme-color"]')?.setAttribute(
    "content", themes[getResolvedTheme()].colors.surface,
  );
  window.dispatchEvent(new Event(changeEvent));
}

export function chooseTheme(choice: ThemeChoice) {
  try { localStorage.setItem(themeStorageKey, choice); } catch { /* The theme still applies in this tab. */ }
  applyTheme(choice);
}

export function initializeTheme() {
  applyTheme(readChoice());
  colorPreference().addEventListener("change", () => {
    if (getThemeChoice() === "system") applyTheme("system");
  });
  window.addEventListener("storage", (event) => {
    if (event.key === themeStorageKey || event.key === null) applyTheme(readChoice());
  });
}

export function subscribeToTheme(onChange: () => void) {
  window.addEventListener(changeEvent, onChange);
  return () => window.removeEventListener(changeEvent, onChange);
}
