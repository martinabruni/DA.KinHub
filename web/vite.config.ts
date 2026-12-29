import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { defaultLocale, messages } from "../shared/i18n/index.js";

const tokens = readFileSync(resolve("web/src/design-system/tokens.css"), "utf8");
const themeColor = tokens.match(/--chrome-light:\s*(#[0-9a-f]{6});/i)?.[1];
if (!themeColor) throw new Error("Missing --chrome-light palette token");
const htmlCopy: Record<string, string> = { locale: defaultLocale, themeColor, ...messages.app };
const htmlEntities: Record<string, string> = { "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" };

export default defineConfig({
  root: "web",
  resolve: { alias: { "@": resolve("web/src") } },
  plugins: [
    {
      name: "kinhub-html-i18n",
      transformIndexHtml(html) {
        return html.replace(/\{\{(\w+)\}\}/g, (_token, key: string) => {
          const copy = htmlCopy[key];
          if (copy === undefined) throw new Error(`Unknown HTML translation: ${key}`);
          return copy.replace(/[&"<>]/g, (character) => htmlEntities[character]);
        });
      },
    },
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["apple-touch-icon.png"],
      manifest: {
        name: messages.app.name,
        short_name: messages.app.name,
        description: messages.app.description,
        lang: defaultLocale,
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: themeColor,
        theme_color: themeColor,
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2}"],
        navigateFallback: "index.html",
        navigateFallbackDenylist: [/^\/api\//, /^\/(?:redirect|design-system)\.html(?:[?#]|$)/],
        runtimeCaching: [],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: resolve("web/index.html"),
        redirect: resolve("web/redirect.html"),
        designSystem: resolve("web/design-system.html"),
      },
    },
  },
});
