import { createElement, useState, type ChangeEvent } from "react";
import { createRoot } from "react-dom/client";

const container = document.getElementById("fixture-root");
if (container === null) throw new Error("Fixture container is unavailable");
const { mode, expected } = container.dataset;
if (!expected || !["controlled", "clamped", "blurred"].includes(mode ?? "")) {
  throw new Error("Fixture arguments are unavailable");
}
const expectedPath = expected;

function VoicePathFixture() {
  const [path, setPath] = useState("");
  return createElement("section", { "aria-label": "Audio workspace" },
    createElement("label", null,
      createElement("span", null, "Voice file · absolute path"),
      createElement("input", {
        "aria-label": "Voice file absolute path",
        placeholder: "/absolute/path/voice.wav",
        value: path,
        onChange: (event: ChangeEvent<HTMLInputElement>) => {
          const next = event.currentTarget.value;
          setPath(mode === "clamped" ? next.slice(0, expectedPath.length - 1) : next);
          if (mode === "blurred" && next === expectedPath) event.currentTarget.blur();
        },
      }),
    ),
    createElement("button", { type: "button", disabled: path !== expectedPath }, "Exact path observed"),
  );
}

createRoot(container).render(createElement(VoicePathFixture));
