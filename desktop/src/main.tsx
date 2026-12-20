import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource-variable/manrope";
import "./styles/globals.css";
import "./styles/workspace.css";
import "./styles/public.css";
import "./styles/desk.css";
import "./styles/interior.css";
import "./styles/desktop-overrides.css";
import App from "./App";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
