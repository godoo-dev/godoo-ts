interface TemplateNode {
  attributes: Record<string, string>;
  grouped: boolean;
  alias?: string | undefined;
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

function reportAlias(attributes: Record<string, string>, parent?: string) {
  if (attributes['t-foreach'] === 'docs') return attributes['t-as'];
  return attributes['t-as'] === parent ? undefined : parent;
}

const voidElement = /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i;

function openingTag(tag: string, parent?: TemplateNode): TemplateNode & { name: string } {
  const name = tag.slice(1).split(/[\s/>]/, 1)[0] ?? '';
  const attributes = Object.fromEntries(
    Array.from(tag.matchAll(attribute), ([, key, double, single]) => [
      key,
      decode(double ?? single ?? ''),
    ]),
  );
  const grouped = Boolean(parent?.grouped || attributes.groups || attributes['t-groups']);
  return { name, attributes, grouped, alias: reportAlias(attributes, parent?.alias) };
}

function selfClosing(tag: string, name: string, html: boolean) {
  return tag.endsWith('/>') || (html && voidElement.test(name));
}

function closeTag(stack: { name: string }[], name: string, html: boolean) {
  if (html) {
    // Mail HTML permits omitted end tags and stray closing tags.
    const index = stack.map((node) => node.name).lastIndexOf(name);
    if (index >= 0) stack.length = index;
  } else if (stack.pop()?.name !== name) throw new Error('Unbalanced combined QWeb architecture');
}

/** Traverse serialized elements with their inherited QWeb group checks. */
export function* templateNodes(
  arch: string,
  rootAlias?: string,
  html = false,
): Generator<TemplateNode> {
  const stack: (TemplateNode & { name: string })[] = [];
  const root = { attributes: {}, grouped: false, alias: rootAlias };
  const tokens = new RegExp(token);
  let offset = 0;
  let match = tokens.exec(arch);
  while (match) {
    const tag = match[0];
    offset = tokens.lastIndex;
    if (tag.startsWith('</')) {
      const name = tag.slice(2, -1).trim();
      closeTag(stack, name, html);
    } else if (/^<[\w:.-]/.test(tag)) {
      const node = openingTag(tag, stack.at(-1) ?? root);
      if (!selfClosing(tag, node.name, html)) stack.push(node);
      yield node;
    }
    match = tokens.exec(arch);
  }
  if (offset !== arch.length) throw new Error('Unrecognized combined QWeb architecture');
  if (!html && stack.length > 0) throw new Error('Unbalanced combined QWeb architecture');
}
