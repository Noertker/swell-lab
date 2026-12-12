import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "./App";

// Note: WebGPU swapchains & async WebGPURenderer.init() cannot be double-mounted by StrictMode
// without racing R3F's initial size subscription (leaving the canvas at HTML default 300x150).
createRoot(document.getElementById("root")!).render(<App />);
