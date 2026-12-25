/**
 * Type definitions for Odoo Properties fields
 *
 * Properties in Odoo are user-definable fields that can be created dynamically
 * via the web UI. They appear in models like crm.lead (lead_properties) and
 * project.task (task_properties).
 *
 * Allowed property types (from odoo/fields.py:Properties.ALLOWED_TYPES):
 * - boolean, integer, float, char, date, datetime (standard types)
 * - many2one, many2many, selection, tags (relational-like types)
 * - separator (UI type)
 *
 * @see atlas:base/properties-type-taxonomy
 * @see https://github.com/odoo/odoo/blob/17.0/odoo/fields.py#L3188 - Properties class
 * @see https://github.com/odoo/odoo/blob/17.0/odoo/fields.py#L3419 - PropertiesDefinition class
 * @see https://github.com/odoo/odoo/blob/17.0/addons/crm/models/crm_lead.py - lead_properties usage
 */

/**
 * Base property definition interface
 *
 * Defines the structure of a property in PropertiesDefinition fields.
 * Each property has a name (technical identifier), type, and human-readable string.
 */
export interface PropertyDefinitionBase {
  /** Technical name of the property (e.g., 'custom_field_1') */
  name: string;
  /** Human-readable label (e.g., 'Custom Field 1') */
  string: string;
}

/**
 * Character/Text property definition
 */
export interface CharPropertyDefinition extends PropertyDefinitionBase {
  type: 'char';
}

/**
 * Separator property definition (UI element, no value)
 *
 * Used to organize properties visually in the UI.
 * Handled in: odoo/fields.py:Properties.ALLOWED_TYPES
 */
export interface SeparatorPropertyDefinition extends PropertyDefinitionBase {
  type: 'separator';
}

/**
 * Integer property definition
 */
export interface IntegerPropertyDefinition extends PropertyDefinitionBase {
  type: 'integer';
}

/**
 * Float property definition
 */
export interface FloatPropertyDefinition extends PropertyDefinitionBase {
  type: 'float';
}

/**
 * Boolean property definition
 */
export interface BooleanPropertyDefinition extends PropertyDefinitionBase {
  type: 'boolean';
}

/**
 * Date property definition
 */
export interface DatePropertyDefinition extends PropertyDefinitionBase {
  type: 'date';
}

/**
 * DateTime property definition
 */
export interface DateTimePropertyDefinition extends PropertyDefinitionBase {
  type: 'datetime';
}

/**
 * Selection property definition
 *
 * Selection options are defined as an array of [value, label] tuples.
 */
export interface SelectionPropertyDefinition extends PropertyDefinitionBase {
  type: 'selection';
  /** Array of [value, label] tuples */
  selection: Array<[string, string]>;
}

/**
 * Many2one property definition
 *
 * References a single record in another model.
 */
export interface Many2onePropertyDefinition extends PropertyDefinitionBase {
  type: 'many2one';
  /** Target model name (e.g., 'res.partner') */
  comodel: string;
}

/**
 * Many2many property definition
 *
 * References multiple records in another model.
 */
export interface Many2manyPropertyDefinition extends PropertyDefinitionBase {
  type: 'many2many';
  /** Target model name (e.g., 'res.partner') */
  comodel: string;
}

/**
 * Tags property definition
 *
 * Tags selected by key from the definition metadata.
 */
export interface TagsPropertyDefinition extends PropertyDefinitionBase {
  type: 'tags';
  /** Available [key, label, color] options; optional for older callers. */
  tags?: Array<[string, string, number]>;
}

/**
 * Union type of all property definitions
 */
export type PropertyDefinition =
  | CharPropertyDefinition
  | IntegerPropertyDefinition
  | FloatPropertyDefinition
  | BooleanPropertyDefinition
  | DatePropertyDefinition
  | DateTimePropertyDefinition
  | SelectionPropertyDefinition
  | Many2onePropertyDefinition
  | Many2manyPropertyDefinition
  | TagsPropertyDefinition
  | SeparatorPropertyDefinition;

/**
 * Array of property definitions (PropertiesDefinition field type)
 */
export type PropertiesDefinition = PropertyDefinition[];

/**
 * Base property value interface (read format)
 *
 * When reading properties from Odoo, they come as an array of objects
 * with the full property definition plus the value. Odoo 19 omits `value` for a
 * property that was never set; Odoo 18 returns `value: false`.
 */
export interface PropertyValueBase extends PropertyDefinitionBase {
  type: string;
}

/**
 * Character/Text property value (read format)
 */
export interface CharPropertyValue extends PropertyValueBase {
  type: 'char';
  value?: string | false | null;
}

/** Integer property value (read format). */
export interface IntegerPropertyValue extends PropertyValueBase {
  type: 'integer';
  value?: number | false | null;
}

/** Float property value (read format). */
export interface FloatPropertyValue extends PropertyValueBase {
  type: 'float';
  value?: number | false | null;
}

/** Boolean property value (read format). */
export interface BooleanPropertyValue extends PropertyValueBase {
  type: 'boolean';
  value?: boolean | null;
}

/** Date property value (ISO date string, read format). */
export interface DatePropertyValue extends PropertyValueBase {
  type: 'date';
  value?: string | false | null;
}

/** DateTime property value (ISO datetime string, read format). */
export interface DateTimePropertyValue extends PropertyValueBase {
  type: 'datetime';
  value?: string | false | null;
}

/** Selection property value (read format). */
export interface SelectionPropertyValue extends PropertyValueBase {
  type: 'selection';
  selection: Array<[string, string]>;
  value?: string | false | null;
}

/** A relation returned by RPC, including a possibly unavailable display name. */
export type PropertyRelationTuple = [id: number, displayName: string | null];

/** Many2one property value, including ID-only input supported by older callers. */
export interface Many2onePropertyValue extends PropertyValueBase {
  type: 'many2one';
  /** Odoo can return false when the comodel is unavailable. */
  comodel: string | false;
  value?: PropertyRelationTuple | number | false | null;
}

/** Many2many property value, including ID-only input supported by older callers. */
export interface Many2manyPropertyValue extends PropertyValueBase {
  type: 'many2many';
  /** Odoo can return false when the comodel is unavailable. */
  comodel: string | false;
  value?: PropertyRelationTuple[] | number[] | false | null;
}

/** Tags property value (read format). */
export interface TagsPropertyValue extends PropertyValueBase {
  type: 'tags';
  /** Available [key, label, color] options; optional for older callers. */
  tags?: Array<[string, string, number]>;
  value?: string[] | false | null;
}

/** A UI separator has no dictionary value and may omit value on RPC reads. */
export interface SeparatorPropertyValue extends PropertyValueBase {
  type: 'separator';
  value?: false | null;
}

/** Union of supported properties returned by RPC. */
export type PropertyValue =
  | CharPropertyValue
  | IntegerPropertyValue
  | FloatPropertyValue
  | BooleanPropertyValue
  | DatePropertyValue
  | DateTimePropertyValue
  | SelectionPropertyValue
  | Many2onePropertyValue
  | Many2manyPropertyValue
  | TagsPropertyValue
  | SeparatorPropertyValue;

/** Array returned when reading a properties field. */
export type PropertiesReadFormat = PropertyValue[];

/** Dictionary input accepted when writing a properties field. */
export type PropertiesWriteFormat = Record<string, PropertyValueType>;

/** Dictionary-write value alias; relation display tuples are read values only. */
export type PropertyValueType = string | number | boolean | number[] | string[] | null;

/** Raw RPC value, before relational display tuples are normalized for writing. */
export type PropertyReadValueType = PropertyValue['value'];

/**
 * Extract the raw RPC value by name, preserving relation display tuples.
 * Returns undefined for an absent property and for an entry without a `value`:
 * a separator, or on Odoo 19 a property that was never set.
 */
export function getPropertyValue(
  properties: PropertiesReadFormat,
  propertyName: string,
): PropertyReadValueType {
  const property = properties.find((p) => p.name === propertyName);
  return property ? property.value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRelationId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isRelationTuple(value: unknown): value is PropertyRelationTuple {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    isRelationId(value[0]) &&
    (typeof value[1] === 'string' || value[1] === null)
  );
}

/** Returns undefined for a malformed value of a supported type. */
type WriteConverter = (
  value: unknown,
  type: string,
  context: string,
) => PropertyValueType | undefined;

function isUnset(value: unknown): value is null | false {
  return value === null || value === false;
}

const textToWrite: WriteConverter = (value) =>
  isUnset(value) || typeof value === 'string' ? value : undefined;

const numberToWrite: WriteConverter = (value, type) => {
  if (isUnset(value)) return value;
  if (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    (type === 'float' || Number.isInteger(value))
  )
    return value;
  return undefined;
};

const tagsToWrite: WriteConverter = (value) => {
  if (isUnset(value)) return value;
  if (Array.isArray(value)) {
    const tags: unknown[] = Array.from(value);
    if (tags.every((tag) => typeof tag === 'string')) return tags;
  }
  return undefined;
};

const many2oneToWrite: WriteConverter = (value, _type, context) => {
  if (isUnset(value) || isRelationId(value)) return value;
  if (isRelationTuple(value)) return value[0];
  throw new Error(
    `${context}: expected a positive integer ID, [ID, string|null] tuple, false or null`,
  );
};

const many2manyToWrite: WriteConverter = (value, _type, context) => {
  if (isUnset(value)) return value;
  if (Array.isArray(value)) {
    const relations: unknown[] = Array.from(value);
    if (relations.every(isRelationId)) return relations;
    if (relations.every(isRelationTuple)) return relations.map((relation) => relation[0]);
  }
  throw new Error(
    `${context}: expected positive integer IDs or [ID, string|null] tuples, false or null`,
  );
};

const WRITE_CONVERTERS: Record<string, WriteConverter> = {
  char: textToWrite,
  date: textToWrite,
  datetime: textToWrite,
  selection: textToWrite,
  integer: numberToWrite,
  float: numberToWrite,
  boolean: (value) => (value === null || typeof value === 'boolean' ? value : undefined),
  tags: tagsToWrite,
  many2one: many2oneToWrite,
  many2many: many2manyToWrite,
};

/** Write value for a supported property that the server read returned without `value`. */
function omittedValue(type: string): PropertyValueType {
  return type === 'tags' || type === 'many2many' ? [] : false;
}

function toWriteValue(type: string, value: unknown, context: string): PropertyValueType {
  // Check the type even for unset values, so unknown types cannot pass silently.
  const convert = Object.hasOwn(WRITE_CONVERTERS, type) ? WRITE_CONVERTERS[type] : undefined;
  if (!convert) throw new Error(`${context}: unsupported property type "${type}"`);
  const converted = convert(value, type, context);
  if (converted !== undefined) return converted;
  throw new Error(`${context}: malformed ${type} value`);
}

/**
 * Convert supported server-returned properties to dictionary-write values.
 * Normalizes relational display tuples to IDs and omits separators without
 * mutating the input. Rejects malformed entries instead of dropping values.
 * This only preserves keys exposed by the server read.
 *
 * A property returned without `value`, as Odoo 19 does when it was never set,
 * becomes `[]` for tags and many2many and `false` for every other type. Writing
 * the result back therefore stores an explicit `false` for an unset boolean.
 */
export function propertiesToWriteFormat(properties: PropertiesReadFormat): PropertiesWriteFormat {
  if (!Array.isArray(properties)) {
    throw new Error('Properties read format must be an array');
  }
  const entries: Array<[string, PropertyValueType]> = [];
  for (const [index, property] of (properties as unknown[]).entries()) {
    const context = `Property at index ${index}`;
    if (!isRecord(property)) throw new Error(`${context}: expected an object`);
    if (!Object.hasOwn(property, 'name') || typeof property.name !== 'string' || !property.name) {
      throw new Error(`${context}: missing or invalid name`);
    }
    const namedContext = `${context} ("${property.name}")`;
    if (!Object.hasOwn(property, 'type') || typeof property.type !== 'string') {
      throw new Error(`${namedContext}: missing or invalid type`);
    }
    if (property.type === 'separator') continue;
    // Odoo 19 omits `value` for a property that was never set.
    const value = Object.hasOwn(property, 'value') ? property.value : omittedValue(property.type);
    entries.push([property.name, toWriteValue(property.type, value, namedContext)]);
  }
  // fromEntries creates own data properties even for names such as __proto__.
  return Object.fromEntries(entries);
}

/**
 * Helper to get property definition by name
 *
 * @param definitions - Array of property definitions
 * @param propertyName - Name of the property
 * @returns The property definition, or undefined if not found
 */
export function getPropertyDefinition(
  definitions: PropertiesDefinition,
  propertyName: string,
): PropertyDefinition | undefined {
  return definitions.find((def) => def.name === propertyName);
}
