import { describe, expect, it } from "vitest";
import { getNextThemeId, systemThemes, themeIds, themes, themeStyles } from "./themes";

function luminance(hex: string) {
  const [red, green, blue] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

function contrast(foreground: string, background: string) {
  const [darkest, lightest] = [luminance(foreground), luminance(background)].sort((a, b) => a - b);
  return (lightest + 0.05) / (darkest + 0.05);
}

describe("KinHub themes", () => {
  it.each(themeIds)("%s gives text and status roles WCAG AA contrast against the surface", (id) => {
    const { surface, text, primary, border, error, success, warning } = themes[id].colors;
    for (const role of [text, primary, error, success, warning]) {
      expect(contrast(role, surface)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(border, surface)).toBeGreaterThanOrEqual(3);
  });

  it("generates theme scopes and follows the preferred color scheme", () => {
    const css = themeStyles();
    expect(themeIds).not.toContain("system");
    for (const id of themeIds) {
      expect(css).toContain(`[data-theme="${id}"]{color-scheme:${themes[id].scheme};`);
      for (const [role, color] of Object.entries(themes[id].colors)) {
        expect(css).toContain(`--color-${role}:${color};`);
      }
    }
    expect(themes[systemThemes.light].scheme).toBe("light");
    expect(themes[systemThemes.dark].scheme).toBe("dark");
    expect(css).toContain('@media (prefers-color-scheme: dark){:root:not([data-theme]),:root[data-theme="system"]');
  });

  it("cycles account quick-theme actions backward through picker order", () => {
    expect(getNextThemeId("neon-arcade")).toBe("dark");
    expect(getNextThemeId("dark")).toBe("light");
    expect(getNextThemeId("light")).toBe("neon-arcade");
    expect(themeIds).not.toContain("system");
  });
});
