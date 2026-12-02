import React from "react";
import { createRoot } from "react-dom/client";
import { smoke } from "prompt-replay-core";

function App() {
  const r = smoke();
  return (
    <main style={{ fontFamily: "system-ui", maxWidth: 720, margin: "4rem auto", padding: "0 1rem" }}>
      <h1>PromptReplay</h1>
      <p>Local-first prompt replay — token/cost/output deltas and one-click replays.</p>
      <p>Core status: <strong>{r.ok ? "ok" : "error"}</strong> (v{r.version})</p>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
