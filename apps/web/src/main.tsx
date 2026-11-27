import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Fonts are bundled so the app works offline.
import "@fontsource/inter-tight/300.css";
import "@fontsource/inter-tight/400.css";
import "@fontsource/inter-tight/500.css";
import "@fontsource/inter-tight/600.css";
import "@fontsource/newsreader/300.css";
import "@fontsource/newsreader/400.css";
import "@fontsource/newsreader/300-italic.css";
import "@fontsource/newsreader/400-italic.css";
import "./styles.css";
import { ThemeProvider, themeCss } from "./theme/theme.tsx";
import { AuthProvider } from "./app/auth.tsx";
import { UIProvider } from "./app/ui.tsx";
import { App } from "./app/App.tsx";

const style = document.createElement("style");
style.textContent = themeCss();
document.head.prepend(style);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <AuthProvider>
        <UIProvider>
          <App />
        </UIProvider>
      </AuthProvider>
    </ThemeProvider>
  </StrictMode>,
);
