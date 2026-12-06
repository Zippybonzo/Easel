import { showHUD } from "@raycast/api";
import { showFailureToast } from "@raycast/utils";
import { agentPath, me, openDesktopVerb } from "./easel";

/** Opens a fresh Easel Agent chat in Easel. */
export default async function NewAgentChat() {
  try {
    const { workspace } = await me();
    if (!workspace) throw new Error("The token isn't tied to a workspace.");
    await openDesktopVerb("agent", agentPath(workspace.slug));
    await showHUD("Opening Easel Agent");
  } catch (error) {
    await showFailureToast(error, { title: "Couldn't open Easel Agent" });
  }
}
