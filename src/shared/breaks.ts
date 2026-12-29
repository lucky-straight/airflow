interface Node { type: string; value?: string; children?: Node[] }
/** A new line in a message is a new line on the screen. Markdown alone would join the two. */
export const lineBreaks = () => (tree: Node): void => {
  const walk = (n: Node): void => { if (n.children) n.children = n.children.flatMap((c): Node[] => { if (c.type !== 'text') { walk(c); return [c] } return (c.value ?? '').split(/\r?\n/).flatMap((value, i) => [...(i ? [{ type: 'break' }] : []), { type: 'text', value }]) }) }
  walk(tree)
}
