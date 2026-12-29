import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import { initializeTheme } from "./theme";
import "@fontsource-variable/inter";
import "./design-system/tokens.css";
import "./style.css";

initializeTheme();
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
