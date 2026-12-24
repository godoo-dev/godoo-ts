import type { OdooCrudClient, SearchOptions } from './client/types';
import type { Domain } from './rpc/types';
import { OdooValidationError } from './types/errors';

type Client = Pick<OdooCrudClient, 'call'>;
type Values = Record<string, unknown>;
type Projection = { specification?: Values; context?: Values };

/** Ordered One2many or Many2many operations for a field in documentSave. */
export interface DocumentCommands {
  $commands: (
    | { op: 'create'; values: Values }
    | { op: 'update'; id: number; values: Values }
    | { op: 'delete' | 'unlink' | 'link'; id: number }
    | { op: 'clear' }
    | { op: 'set'; ids: number[] }
  )[];
}

/** Live field metadata. Expanded relations include their own field map. */
export interface DocumentField {
  type: string;
  relation?: string;
  required?: boolean;
  readonly?: boolean;
  selection?: [string | number, string][];
  string?: string;
  help?: string;
  fields?: Record<string, DocumentField>;
}

type Fields = Record<string, DocumentField>;

function checkId(id: unknown): number {
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) {
    throw new OdooValidationError('Expected a positive record ID');
  }
  return id;
}

/**
 * Read one or more records by positive ID with an Odoo field specification, preserving the returned list.
 * @see atlas:base/web-document-read-save
 */
export async function documentRead<T extends object = Values>(
  client: Client,
  model: string,
  ids: number | number[],
  { specification = {}, context }: Projection = {},
): Promise<T[]> {
  const targets = Array.isArray(ids) ? Array.from(ids, checkId) : [checkId(ids)];
  if (!targets.length) throw new OdooValidationError('Expected at least one record ID');
  return client.call(
    model,
    'web_read',
    [targets],
    { specification, context },
    { safetyLevel: 'READ' },
  );
}

/**
 * Search with a nested field specification and return Odoo's records and length.
 * @see atlas:base/web-document-read-save
 */
export function documentSearchRead<T extends object = Values>(
  client: Client,
  model: string,
  domain: Domain = [],
  { specification = {}, offset, limit, order, context }: Projection & SearchOptions = {},
): Promise<{ records: T[]; length: number }> {
  return client.call(
    model,
    'web_search_read',
    [],
    { domain, specification, offset, limit, order, context },
    { safetyLevel: 'READ' },
  );
}

function fieldReader(client: Client, context?: Values, detail = 'basic') {
  const attributes = ['type', 'relation', 'required', 'readonly', 'selection'];
  if (detail === 'full') attributes.push('string', 'help');
  const models = new Map<string, Fields>();
  return async (model: string) => {
    let fields = models.get(model);
    if (!fields) {
      fields = await client.call<Fields>(model, 'fields_get', [], { attributes, context });
      models.set(model, fields);
    }
    return fields;
  };
}

/**
 * Inspect the caller's fields. Depth counts relation hops (default 0, maximum 2).
 * Full detail adds labels and help to the basic schema.
 * @see atlas:base/fields-get-omits-restricted-fields
 */
export async function documentSchema(
  client: Client,
  model: string,
  {
    depth = 0,
    detail = 'basic',
    context,
  }: { depth?: 0 | 1 | 2; detail?: 'basic' | 'full'; context?: Values } = {},
): Promise<{ model: string; fields: Fields }> {
  if (![0, 1, 2].includes(depth) || !['basic', 'full'].includes(detail)) {
    throw new OdooValidationError('Expected depth 0–2 and basic or full detail');
  }
  const read = fieldReader(client, context, detail);
  async function expand(name: string, remaining: number): Promise<Fields> {
    const fields = await read(name);
    if (!remaining) return fields;
    const result = { ...fields };
    for (const [key, field] of Object.entries(fields)) {
      if (field.relation && ['many2one', 'one2many', 'many2many'].includes(field.type)) {
        result[key] = { ...field, fields: await expand(field.relation, remaining - 1) };
      }
    }
    return result;
  }
  return { model, fields: await expand(model, depth) };
}

function isObject(value: unknown): value is Values {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireKeys(value: Values, ...keys: string[]) {
  if (
    Object.keys(value).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(value, key))
  ) {
    throw new OdooValidationError(`Expected command keys: ${keys.join(', ')}`);
  }
}

// atlas: base/web-document-read-save
// atlas: base/relations-rpc-commands
async function command(
  value: unknown,
  nested: (values: Values) => Promise<Values>,
): Promise<unknown[]> {
  if (!isObject(value)) throw new OdooValidationError('Expected a relation operation');
  switch (value.op) {
    case 'create':
    case 'update': {
      const create = value.op === 'create';
      requireKeys(value, 'op', 'values', ...(create ? [] : ['id']));
      if (!isObject(value.values)) throw new OdooValidationError('Expected record values');
      return [create ? 0 : 1, create ? 0 : checkId(value.id), await nested(value.values)];
    }
    case 'delete':
    case 'unlink':
    case 'link':
      requireKeys(value, 'op', 'id');
      return [{ delete: 2, unlink: 3, link: 4 }[value.op], checkId(value.id), 0];
    case 'clear':
      requireKeys(value, 'op');
      return [5, 0, 0];
    case 'set':
      requireKeys(value, 'op', 'ids');
      if (!Array.isArray(value.ids)) throw new OdooValidationError('Expected a list of IDs');
      return [6, 0, Array.from(value.ids, checkId)];
    default:
      throw new OdooValidationError('Unknown relation operation');
  }
}

function writableField(fields: Fields | undefined, model: string, key: string) {
  if (!fields) return;
  const field = Object.hasOwn(fields, key) ? fields[key] : undefined;
  if (!field || field.readonly)
    throw new OdooValidationError(`Unknown or readonly field: ${model}.${key}`);
  return field;
}

function commandTarget(field: DocumentField | undefined, model: string, key: string) {
  if (!field) return '';
  if (!field.relation || !['one2many', 'many2many'].includes(field.type)) {
    throw new OdooValidationError(`Expected One2many or Many2many: ${model}.${key}`);
  }
  return field.relation;
}

async function encode(
  values: Values,
  model: string,
  read?: ReturnType<typeof fieldReader>,
): Promise<Values> {
  const fields = await read?.(model);
  const result = { ...values };
  for (const [key, value] of Object.entries(values)) {
    const field = writableField(fields, model, key);
    if (!isObject(value) || !Object.hasOwn(value, '$commands')) continue;
    requireKeys(value, '$commands');
    if (!Array.isArray(value.$commands))
      throw new OdooValidationError('Expected a list of commands');
    const relation = commandTarget(field, model, key);
    const commands = [];
    for (const item of value.$commands) {
      commands.push(await command(item, (child) => encode(child, relation, read)));
    }
    result[key] = commands;
  }
  return result;
}

/**
 * Create (omit id) or update one document in one web_save and return the re-read list.
 * Use DocumentCommands for ordered relation edits. Other values pass through.
 * Set validate to check fields and relation targets with fields_get before writing.
 * Invalid commands and failed preflight checks throw OdooValidationError.
 * @see atlas:base/introspect-fields-get
 * @see atlas:base/web-document-read-save
 */
export async function documentSave<T extends object = Values>(
  client: Client,
  model: string,
  values: Values,
  {
    id,
    specification = {},
    context,
    validate = false,
  }: Projection & { id?: number; validate?: boolean } = {},
): Promise<T[]> {
  if (!isObject(values)) throw new OdooValidationError('Expected record values');
  const ids = id === undefined ? [] : [checkId(id)];
  const data = await encode(values, model, validate ? fieldReader(client, context) : undefined);
  return client.call(model, 'web_save', [ids, data], { specification, context });
}
