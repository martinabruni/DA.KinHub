import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import { initializeTheme } from "./design-system/theme-preference";
import "@fontsource-variable/inter";
import "./design-system/tokens.css";
import "./design-system/base.css";
import "./design-system/components.css";
import "./style.css";

initializeTheme();
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
