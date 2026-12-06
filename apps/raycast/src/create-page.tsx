import { type LaunchProps, Toast, showHUD, showToast } from "@raycast/api";
import { showFailureToast } from "@raycast/utils";
import { createPage, openInEasel, pagePath } from "./easel";

/** Makes a private page (titled, if you gave one) and opens it ready to write in. */
export default async function NewEaselPage(props: LaunchProps<{ arguments: { title?: string } }>) {
  const title = props.arguments.title?.trim() ?? "";
  const toast = await showToast({ style: Toast.Style.Animated, title: "Making the page…" });
  try {
    const id = await createPage(title);
    await openInEasel(pagePath(id));
    await toast.hide();
    await showHUD(title ? `Made “${title}”` : "Page made");
  } catch (error) {
    await toast.hide();
    await showFailureToast(error, { title: "Couldn't make the page" });
  }
}
