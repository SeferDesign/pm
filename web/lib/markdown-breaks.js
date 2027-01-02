function visit(node) {
  if (!node.children) return;
  node.children = node.children.flatMap((child) => {
    if (child.type !== 'text') {
      visit(child);
      return [child];
    }
    return child.value.split(/\r?\n/).flatMap((value, index) => [...(index ? [{ type: 'break' }] : []), ...(value ? [{ type: 'text', value }] : [])]);
  });
}

/** A remark plugin: every line break in a text shows as one (code keeps its own). The Apple app's `MarkdownView(breaks:)` does the same. */
export default function remarkLineBreaks() {
  return (tree) => visit(tree);
}
