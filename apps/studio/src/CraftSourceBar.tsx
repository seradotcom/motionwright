import { ArrowLeft } from "./studioIcons";
import type { Ref } from "react";
import "./craft-source.css";

export type CraftSourceContext = {
  pattern: string;
  scene: string | null;
  profile: string | null;
  onReturn: () => void;
};

export default function CraftSourceBar({ context, headingRef }: {
  context: CraftSourceContext;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  return <section className="craft-source-bar" aria-label="Craft library source">
    <div>
      <h2 ref={headingRef} tabIndex={-1}>Craft source pattern</h2>
      <p><strong>{context.pattern}</strong>
        {context.scene && <span>{context.scene}</span>}
        {context.profile && <span>{context.profile}</span>}
      </p>
    </div>
    <button type="button" className="secondary-button" onClick={context.onReturn}>
      <ArrowLeft size={14} aria-hidden="true" /> Back to Craft library
    </button>
  </section>;
}
