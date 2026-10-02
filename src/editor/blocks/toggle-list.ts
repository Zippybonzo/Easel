import {
  addDefaultPropsExternalHTML,
  createBlockSpec,
  createToggleListItemBlockConfig,
  createToggleListItemBlockSpec,
  createToggleWrapper,
} from "@blocknote/core";

const base = createToggleListItemBlockSpec();

// BlockNote 0.39's toggle list only wraps blocks whose props carry isToggleable, which
// toggle lists never do, so it rendered without a chevron and always showed its children.
export const ToggleListItem = createBlockSpec(
  createToggleListItemBlockConfig,
  {
    meta: { isolating: false },
    render(block, editor) {
      const paragraph = document.createElement("p");
      const toggleable = { ...block, props: { ...block.props, isToggleable: true } };
      const wrapper = createToggleWrapper(toggleable as any, editor as any, paragraph);
      return { ...wrapper, contentDOM: paragraph };
    },
    toExternalHTML(block) {
      const item = document.createElement("li");
      const paragraph = document.createElement("p");
      addDefaultPropsExternalHTML(block.props, item);
      item.appendChild(paragraph);
      return { dom: item, contentDOM: paragraph };
    },
  },
  base.extensions,
);
