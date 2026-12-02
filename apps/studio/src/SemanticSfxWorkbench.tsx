import type { ComponentProps } from "react";
import SemanticSfxEditor from "./SemanticSfxEditor";

// The Audio workspace shares the project mutation gate with the other editors.
export default function SemanticSfxWorkbench(props: ComponentProps<typeof SemanticSfxEditor>) {
  return <SemanticSfxEditor {...props} />;
}
