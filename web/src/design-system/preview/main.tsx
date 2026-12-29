import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "../tokens.css";
import "./preview.css";
import { DesignSystemPreview } from "./page";

createRoot(document.getElementById("root")!).render(
  <StrictMode><DesignSystemPreview /></StrictMode>,
);
