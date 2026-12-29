import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "./hooks/useTheme";
import { App } from "./App";

// 样式加载顺序：tailwind → token → base → layout → components → motion
// token 必须最先（提供 CSS 变量），base 在 tailwind 之后以覆盖 preflight
import "./index.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/layout.css";
import "./styles/components.css";
import "./styles/motion.css";
import "./styles/horizon.css";
import "./styles/calendar.css";
import "./styles/workbench.css";
import "./styles/desk.css";
import "./styles/planning.css";
import "./styles/navigation.css";
import "./styles/workflow.css";
import { ApiError } from "./lib/api";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, error) => count < 1 && (!(error instanceof ApiError) || error.status >= 500),
      refetchOnWindowFocus: false, staleTime: 15_000,
    },
  },
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);

try {
 if(localStorage.getItem("lifeos.preferences.sync"))void import("./lib/sync").then(m=>m.start())
} catch { /* Storage is optional in private browsing. */ }
