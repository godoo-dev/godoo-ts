import {
  OdooAccessError,
  OdooAuthError,
  OdooMissingError,
  OdooNetworkError,
  OdooProtocolError,
  OdooRpcError,
  OdooValidationError,
} from './types/errors';

const rpcTags = {
  OdooValidationError: 'VALIDATION_ERROR',
  OdooAccessError: 'ACCESS_ERROR',
  OdooMissingError: 'MISSING_ERROR',
  OdooAuthError: 'AUTH_ERROR',
  OdooRpcError: 'RPC_ERROR',
};

/** RPC error classes recognized by classifyOdooRpcError. */
export type OdooRpcErrorKind = keyof typeof rpcTags;

/** The client error kind and available metadata from code, data.name and data.arguments[0]. */
export interface ClassifiedOdooRpcError {
  kind: OdooRpcErrorKind;
  code?: string;
  exceptionName?: string;
  firstArgument?: unknown;
}

function localKind(error: OdooRpcError): OdooRpcErrorKind {
  if (error instanceof OdooValidationError) return 'OdooValidationError';
  if (error instanceof OdooAccessError) return 'OdooAccessError';
  if (error instanceof OdooMissingError) return 'OdooMissingError';
  if (error instanceof OdooAuthError) return 'OdooAuthError';
  return 'OdooRpcError';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function metadata(kind: OdooRpcErrorKind, code: unknown, data: unknown): ClassifiedOdooRpcError {
  const result: ClassifiedOdooRpcError = { kind };
  if (typeof code === 'string') result.code = code;
  if (isRecord(data)) {
    const { name, arguments: args } = data;
    if (typeof name === 'string') result.exceptionName = name;
    if (Array.isArray(args)) result.firstArgument = args[0];
  }
  return result;
}

function isError(value: unknown): value is Error {
  const { isError } = Error as ErrorConstructor & { isError?: (value: unknown) => boolean };
  if (isError) return isError(value);

  // Without a custom tag, toString checks the internal Error brand across realms.
  return (
    typeof value === 'object' &&
    value !== null &&
    !(Symbol.toStringTag in value) &&
    Object.prototype.toString.call(value) === '[object Error]'
  );
}

function foreignError(error: Error): ClassifiedOdooRpcError | undefined {
  const { name } = error;
  if (typeof name !== 'string' || !Object.hasOwn(rpcTags, name)) return undefined;
  if (!Object.hasOwn(error, 'code') || !Object.hasOwn(error, 'data')) return undefined;
  if (Object.hasOwn(error, 'toJSON')) return undefined;

  const { code, data, toJSON } = error as Partial<OdooRpcError>;
  if (code !== undefined && typeof code !== 'string') return undefined;
  if (data !== undefined && !isRecord(data)) return undefined;
  if (typeof toJSON !== 'function') return undefined;

  const kind = name as OdooRpcErrorKind;
  const json: unknown = toJSON.call(error);
  if (!isRecord(json) || json.error !== rpcTags[kind] || json.message !== error.message) {
    return undefined;
  }
  return metadata(kind, code, data);
}

/**
 * Classify a caught RPC error even when an isolated loader or another client
 * copy created it. Returns undefined for network, timeout, protocol and
 * unrecognized errors, including errors that throw during inspection.
 * Matching foreign errors calls their inherited toJSON method and checks
 * the result structurally. This cannot establish the origin of an error.
 */
export function classifyOdooRpcError(error: unknown): ClassifiedOdooRpcError | undefined {
  try {
    if (error instanceof OdooNetworkError || error instanceof OdooProtocolError) return undefined;
    if (error instanceof OdooRpcError) return metadata(localKind(error), error.code, error.data);
    if (!isError(error) || Object.getPrototypeOf(error) === Error.prototype) return undefined;
    return foreignError(error);
  } catch {
    return undefined;
  }
}
