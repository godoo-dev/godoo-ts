interface TemplateNode {
  attributes: Record<string, string>;
  grouped: boolean;
}

/** XML lexical forms emitted by Odoo's etree.tostring. Only tags affect the scan. */
const token =
  /<!--.*?-->|<!\[CDATA\[.*?\]\]>|<\?.*?\?>|<\/[\w:.-]+\s*>|<[\w:.-]+(?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s*\/?>|[^<]+/gsy;
const attribute = /\s+([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const entities: Record<string, string> = { amp: '&', apos: "'", gt: '>', lt: '<', quot: '"' };

function decode(value: string): string {
  return value.replace(/&(amp|apos|gt|lt|quot|#\d+|#x[0-9a-fA-F]+);/g, (_, entity: string) => {
    const named = entities[entity];
    if (named !== undefined) return named;
    return String.fromCodePoint(
      entity.startsWith('#x') ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1)),
    );
  });
}

/** Traverse serialized elements with their inherited QWeb group checks. */
export function* templateNodes(arch: string): Generator<TemplateNode> {
  const stack: { name: string; grouped: boolean }[] = [];
  const tokens = new RegExp(token);
  let offset = 0;
  let match = tokens.exec(arch);
  while (match) {
    const tag = match[0];
    offset = tokens.lastIndex;
    if (tag.startsWith('</')) {
      const name = tag.slice(2, -1).trim();
      if (stack.pop()?.name !== name) throw new Error('Unbalanced combined QWeb architecture');
    } else if (/^<[\w:.-]/.test(tag)) {
      const name = tag.slice(1).split(/[\s/>]/, 1)[0] ?? '';
      const attributes = Object.fromEntries(
        Array.from(tag.matchAll(attribute), ([, key, double, single]) => [
          key,
          decode(double ?? single ?? ''),
        ]),
      );
      const grouped = Boolean(stack.at(-1)?.grouped || attributes.groups || attributes['t-groups']);
      if (!tag.endsWith('/>')) stack.push({ name, grouped });
      yield { attributes, grouped };
    }
    match = tokens.exec(arch);
  }
  if (offset !== arch.length) throw new Error('Unrecognized combined QWeb architecture');
  if (stack.length > 0) throw new Error('Unbalanced combined QWeb architecture');
}
