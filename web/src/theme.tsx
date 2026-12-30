import { useId, useSyncExternalStore } from "react";
import { messages } from "../../shared/i18n";
import { systemThemes, themeIds, themes } from "./design-system/themes";
import { chooseTheme, getResolvedTheme, getThemeChoice, isThemeChoice, subscribeToTheme } from "./design-system/theme-preference";

export function useQuickTheme() {
  const current = useSyncExternalStore(subscribeToTheme, getResolvedTheme);
  const next = themes[current].scheme === "dark" ? systemThemes.light : systemThemes.dark;
  return { scheme: themes[next].scheme, label: themes[next].label, apply: () => chooseTheme(next) };
}

export function ThemePicker() {
  const id = useId();
  const choice = useSyncExternalStore(subscribeToTheme, getThemeChoice);
  return <div className="field">
    <label htmlFor={id}>{messages.theme.label}</label>
    <select id={id} value={choice} onChange={(event) => {
      if (isThemeChoice(event.currentTarget.value)) chooseTheme(event.currentTarget.value);
    }}>
      <option value="system">{messages.theme.system}</option>
      {themeIds.map((id) => <option value={id} key={id}>{themes[id].label}</option>)}
    </select>
  </div>;
}
