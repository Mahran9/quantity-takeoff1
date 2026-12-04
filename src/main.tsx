import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./index.css";
import { initTheme } from "./theme";
import { applyLang, isEn } from "./i18n";

applyLang();
if (isEn()) document.title = "Quantity Takeoff";
initTheme();

// Reading drawings with an online AI service was removed (8.59.0): forget any API key an older version saved here.
try { localStorage.removeItem("qto-ai-key"); } catch { /* private mode */ }

// A stale cached page asking for a chunk that a newer deployment removed: reload once to pick up the new build.
window.addEventListener("vite:preloadError", (e) => {
  try {
    if (sessionStorage.getItem("qto-chunk-recovery") !== "1") {
      sessionStorage.setItem("qto-chunk-recovery", "1");
      e.preventDefault();
      window.location.reload();
    }
  } catch {
    /* ignore */
  }
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
