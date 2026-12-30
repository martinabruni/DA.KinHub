import { messages } from "../../../shared/i18n/index.js";

type ThemeColors = {
  primary: string;
  surface: string;
  text: string;
  border: string;
  success: string;
  warning: string;
  error: string;
  scrim: string;
};

type Theme = {
  label: string;
  scheme: "light" | "dark";
  colors: ThemeColors;
  fontFamily?: string;
  spacingScale?: number;
};

export const colorRoles = {
  primary: "Primario",
  surface: "Superficie",
  text: "Testo",
  border: "Bordo",
  success: "Successo",
  warning: "Avviso",
  error: "Errore",
  scrim: "Sfondo modale",
} satisfies Record<keyof ThemeColors, string>;

export const themes = {
  light: {
    label: messages.theme.light,
    scheme: "light",
    colors: {
      primary: "#542DD0",
      surface: "#FFFFFF",
      text: "#282039",
      border: "#857792",
      success: "#008548",
      warning: "#BA5A00",
      error: "#DF1747",
      scrim: "#282039",
    },
  },
  dark: {
    label: messages.theme.dark,
    scheme: "dark",
    colors: {
      primary: "#BBA7FF",
      surface: "#211D29",
      text: "#F3EFF8",
      border: "#71647E",
      success: "#7AD99B",
      warning: "#F1C45B",
      error: "#FF9AAD",
      scrim: "#211D29",
    },
  },
  "neon-arcade": {
    label: messages.theme.neonArcade,
    scheme: "dark",
    fontFamily: '"Fredoka Variable", "Nunito", sans-serif',
    colors: {
      primary: "#FF2E93",
      surface: "#1D0A38",
      text: "#FFFFFF",
      border: "#00F0FF",
      success: "#00FF94",
      warning: "#FFE600",
      error: "#FF2E93",
      scrim: "#110022",
    },
  },
} satisfies Record<string, Theme>;

export type ThemeId = keyof typeof themes;
export const themeIds = Object.keys(themes) as ThemeId[];
export function getNextThemeId(current: ThemeId): ThemeId {
  const index = themeIds.indexOf(current);
  return themeIds[(index + themeIds.length - 1) % themeIds.length];
}
export const themeStorageKey = "kinhub.theme";
export const systemThemes = { light: "light", dark: "dark" } satisfies Record<Theme["scheme"], ThemeId>;
export const darkPreference = "(prefers-color-scheme: dark)";

function rule(selector: string, theme: Theme) {
  const colors = Object.entries(theme.colors).map(([role, value]) => `--color-${role}:${value};`).join("");
  return `${selector}{color-scheme:${theme.scheme};${colors}` +
    `--theme-font-family:${theme.fontFamily ?? "initial"};--theme-spacing-scale:${theme.spacingScale ?? 1};}`;
}

export function themeStyles() {
  const systemSelector = ':root:not([data-theme]),:root[data-theme="system"]';
  return [
    rule(systemSelector, themes[systemThemes.light]),
    `@media ${darkPreference}{${rule(systemSelector, themes[systemThemes.dark])}}`,
    ...themeIds.map((id) => rule(`[data-theme="${id}"]`, themes[id])),
  ].join("\n");
}

export function themeBootstrap() {
  // Apply a saved theme before the app bundle loads and the browser paints the page.
  return `try {
    const savedTheme = localStorage.getItem(${JSON.stringify(themeStorageKey)});
    if (${JSON.stringify(themeIds)}.includes(savedTheme)) document.documentElement.dataset.theme = savedTheme;
  } catch {}`;
}
