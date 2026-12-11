import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./theme.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <h1 className="p-4 text-xl font-bold italic">FBT Bridge</h1>
  </StrictMode>,
);
