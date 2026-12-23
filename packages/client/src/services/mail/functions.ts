import type { ServiceClient } from '../../client/types';
import { OdooValidationError } from '../../types/errors';
import type { PostMessageOptions } from './types';

/** Subtype XML IDs as defined by Odoo's mail module data. */
const SUBTYPE_COMMENT_XMLID = 'mail.mt_comment';
const SUBTYPE_NOTE_XMLID = 'mail.mt_note';

/**
 * Trim the body and reject blank input. Wrap it in a paragraph unless it
 * starts with `<`. This helper does not escape or sanitize input.
 */
export function ensureHtmlBody(body: string): string {
  if (!body?.trim()) {
    throw new OdooValidationError(
      'Message body must not be empty. ' +
        "Provide HTML (e.g. '<p>Called the customer, they want a callback.</p>') " +
        'or plain text (auto-wrapped in <p> tags).',
    );
  }

  const trimmed = body.trim();

  // If it already looks like HTML (starts with a tag), use as-is
  if (trimmed.startsWith('<')) {
    return trimmed;
  }

  // Plain text → wrap in <p>
  return `<p>${trimmed}</p>`;
}

/**
 * Request HTML handling for both subtypes. On Odoo 18 the server can strip
 * unsafe attributes or escape the body depending on the caller. An internal
 * user's mention links keep `class="o_mail_redirect"` and `data-oe-model` and
 * `data-oe-id` attributes.
 * @see atlas:mail/chatter-html-body
 * @see atlas:mail/chatter-mention-attributes
 */
async function callMessagePost(
  client: ServiceClient,
  model: string,
  resId: number,
  body: string,
  subtypeXmlid: string,
  isInternal: boolean,
  options?: PostMessageOptions,
): Promise<number> {
  const htmlBody = ensureHtmlBody(body);

  const kwargs: Record<string, unknown> = {
    body: htmlBody,
    body_is_html: true,
    message_type: 'comment',
    subtype_xmlid: subtypeXmlid,
    is_internal: isInternal,
  };

  if (options?.partnerIds?.length) {
    kwargs.partner_ids = options.partnerIds;
  }
  if (options?.attachmentIds?.length) {
    kwargs.attachment_ids = options.attachmentIds;
  }

  // atlas: mail/message-post-return-and-defaults
  // message_post return type varies by Odoo version:
  //   Odoo 17/18 → integer    (the new message ID)
  //   Odoo 19    → [integer]  (single-element array wrapping the ID)
  // Also handle { id: number } defensively for any future variation.
  // Observed empirically on live Odoo 19 — not documented in official sources.
  const result = await client.call<number | number[] | Record<string, unknown>>(
    model,
    'message_post',
    [[resId]],
    kwargs,
  );
  if (typeof result === 'number') return result;
  if (Array.isArray(result) && result.length > 0 && typeof result[0] === 'number') {
    return result[0];
  }
  if (
    result !== null &&
    typeof result === 'object' &&
    typeof (result as Record<string, unknown>).id === 'number'
  ) {
    return (result as { id: number }).id;
  }
  throw new Error(`message_post returned unexpected type: ${JSON.stringify(result)}`);
}

/**
 * Post an internal note on a record's chatter.
 *
 * Send `mail.mt_note` with `is_internal: true`. On Odoo 18, an unaddressed
 * note is hidden from portal users in the record's chatter. Subscribed internal
 * followers can still receive notifications. For confidential notes, leave
 * external partners out of `partnerIds`.
 *
 * @remarks The model must support `mail.thread`.
 * @param client - Authenticated ServiceClient instance
 * @param model  - Odoo model name (e.g. 'res.partner', 'crm.lead')
 * @param resId  - ID of the record to post on
 * @param body   - Message content. HTML string or plain text (auto-wrapped in <p>).
 *                 Examples:
 *                   '<p>Customer called, wants a <b>callback</b> tomorrow.</p>'
 *                   'Spoke with warehouse, stock arrives Friday.'
 * @param options - Optional: partnerIds to @mention, attachmentIds
 * @returns Created mail.message ID
 * @see atlas:mail/chatter-note-vs-message
 * @see atlas:mail/chatter-follower-notifications
 * @see atlas:mail/chatter-note-explicit-recipients
 */
export async function postInternalNote(
  client: ServiceClient,
  model: string,
  resId: number,
  body: string,
  options?: PostMessageOptions,
): Promise<number> {
  return callMessagePost(client, model, resId, body, SUBTYPE_NOTE_XMLID, true, options);
}

/**
 * Post an open (public) message on a record's chatter.
 *
 * Use `mail.mt_comment` with `is_internal: false`. Portal visibility depends on
 * record access. Follower notifications depend on subtype subscriptions.
 *
 * @remarks The model must support `mail.thread`.
 * @param client - Authenticated ServiceClient instance
 * @param model  - Odoo model name (e.g. 'res.partner', 'crm.lead')
 * @param resId  - ID of the record to post on
 * @param body   - Message content. HTML string or plain text (auto-wrapped in <p>).
 *                 Examples:
 *                   '<p>Your order has been shipped. Tracking: <a href="...">XYZ123</a></p>'
 *                   'We have received your payment. Thank you!'
 * @param options - Optional: partnerIds to @mention, attachmentIds
 * @returns Created mail.message ID
 * @see atlas:mail/chatter-note-vs-message
 * @see atlas:mail/chatter-follower-notifications
 */
export async function postOpenMessage(
  client: ServiceClient,
  model: string,
  resId: number,
  body: string,
  options?: PostMessageOptions,
): Promise<number> {
  return callMessagePost(client, model, resId, body, SUBTYPE_COMMENT_XMLID, false, options);
}
