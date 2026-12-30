import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "../tokens.css";
import "../base.css";
import "../components.css";
import "./preview.css";
import { initializeTheme } from "../theme-preference";
import { DesignSystemPreview } from "./page";

initializeTheme();
createRoot(document.getElementById("root")!).render(
  <StrictMode><DesignSystemPreview /></StrictMode>,
);
