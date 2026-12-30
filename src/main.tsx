import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";

// NOTE: no React StrictMode on purpose. StrictMode double-mounts the tree in
// dev, which would construct two Game/WebGLRenderer instances on the same
// canvas (the first one disposed mid-flight) — double city builds and a
// lost/glitchy GL context. A single mount is what a game canvas wants.
createRoot(document.getElementById("root")!).render(<App />);
