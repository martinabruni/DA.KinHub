import { useEffect, useId, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { messages } from "../../shared/i18n";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Button } from "@/components/ui/button";
import { Flow } from "@/design-system/flow";

const storageKey = "kinhub.theme";
const themes = ["system", "light", "dark"] as const;
type Theme = (typeof themes)[number];
type ResolvedTheme = Exclude<Theme, "system">;
type ThemeState = { choice: Theme; resolved: ResolvedTheme };
const themeChangeEvent = "kinhub-theme-change";

function isTheme(value: string | null | undefined): value is Theme {
  return themes.some((theme) => theme === value);
}

function getThemeState(): ThemeState {
  const active = document.documentElement.dataset.theme;
  const choice = isTheme(active) ? active : "system";
  const resolved = choice === "system"
    ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
    : choice;
  return { choice, resolved };
}

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  const background = getComputedStyle(document.documentElement).backgroundColor;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", background);
}

function chooseTheme(theme: Theme) {
  applyTheme(theme);
  try { localStorage.setItem(storageKey, theme); } catch { /* The change still applies to this page. */ }
  window.dispatchEvent(new Event(themeChangeEvent));
}

function useThemeState() {
  const [state, setState] = useState(getThemeState);
  useEffect(() => {
    const sync = () => setState(getThemeState());
    window.addEventListener(themeChangeEvent, sync);
    return () => window.removeEventListener(themeChangeEvent, sync);
  }, []);
  return [state, chooseTheme] as const;
}

export function initializeTheme() {
  let saved: string | null = null;
  try { saved = localStorage.getItem(storageKey); } catch { /* Storage can be disabled. */ }
  applyTheme(isTheme(saved) ? saved : "system");
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (document.documentElement.dataset.theme === "system") {
      applyTheme("system");
      window.dispatchEvent(new Event(themeChangeEvent));
    }
  });
}

export function ThemeToggle() {
  const [{ resolved }, setTheme] = useThemeState();
  const next = resolved === "dark" ? "light" : "dark";
  const Icon = resolved === "dark" ? Moon : Sun;
  const label = next === "dark" ? "Attiva tema scuro" : "Attiva tema chiaro";

  return <Button layout="icon" variant="ghost" className="topbar-theme" aria-label={label} title={label}
    onClick={() => setTheme(next)}>
    <Icon aria-hidden="true" />
  </Button>;
}

export function ThemePicker() {
  const id = useId();
  const [{ choice: theme }, setTheme] = useThemeState();

  return <Flow direction="row" align="center" justify="between">
    <Label htmlFor={id}>{messages.theme.label}</Label>
    <NativeSelect id={id} size="sm" value={theme} onChange={(event) => {
      const choice = event.currentTarget.value;
      if (!isTheme(choice)) return;
      setTheme(choice);
    }}>
      {themes.map((choice) => <NativeSelectOption value={choice} key={choice}>{messages.theme[choice]}</NativeSelectOption>)}
    </NativeSelect>
  </Flow>;
}
