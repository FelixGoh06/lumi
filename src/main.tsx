import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { MiniHudApp } from "./components/MiniHudApp";
import "./index.css";

const isHudWindow =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("window") === "hud";

if (isHudWindow) {
  document.documentElement.classList.add("hud-window");
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{isHudWindow ? <MiniHudApp /> : <App />}</React.StrictMode>,
);
