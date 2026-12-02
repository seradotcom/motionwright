import { createElement, useState, type ChangeEvent } from "react";
import { createRoot } from "react-dom/client";

const container = document.getElementById("fixture-voice-control");
if (container === null) throw new Error("Controlled voice fixture container is unavailable");

function VoiceTakeFixture() {
  const [voice, setVoice] = useState("source");
  const [changes, setChanges] = useState(0);
  return createElement("div", null,
    createElement("label", null,
      createElement("span", {className: "field-label"}, "Voice take"),
      createElement("select", {
        "aria-label": "Voice take", value: voice,
        onChange: (event: ChangeEvent<HTMLSelectElement>) => {
          setVoice(event.currentTarget.value);
          setChanges(count => count + 1);
        },
      },
      createElement("option", {value: ""}, "Unbound / single transcript only"),
      createElement("option", {value: "source"}, "Parent timing fixture · 6/1s"),
      createElement("option", {value: "locale"}, "Localized timing fixture · 12/1s")),
    ),
    createElement("button", {type: "button", disabled: (voice !== "locale" || changes !== 1)},
      "Exact voice change observed"),
  );
}

createRoot(container).render(createElement(VoiceTakeFixture));
