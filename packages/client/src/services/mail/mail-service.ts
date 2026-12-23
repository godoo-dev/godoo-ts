/**
 * Mail service — the typed interface exposed via `client.mail.*`
 *
 * This is the public API shape. Implementation delegates to standalone
 * functions in functions.ts, binding the client reference.
 */

import type { ServiceClient } from '../../client/types';
import {
  postInternalNote as _postInternalNote,
  postOpenMessage as _postOpenMessage,
} from './functions';
import type { PostMessageOptions } from './types';

/**
 * Mail service providing chatter operations on Odoo records.
 *
 * Access via `client.mail` — never instantiate directly.
 *
 * Both methods request HTML handling. Odoo 18 can sanitize or escape the body.
 * @see atlas:mail/chatter-html-body
 */
export class MailService {
  /** @internal */
  constructor(private client: ServiceClient) {}

  /**
   * Post an internal note on a record's chatter.
   *
   * Send `mail.mt_note` with `is_internal: true`. On Odoo 18, an unaddressed
   * note is hidden from portal users in the record's chatter. Subscribed internal
   * followers can still receive notifications. For confidential notes, leave
   * external partners out of `partnerIds`.
   *
   * @param model  - Odoo model (must inherit mail.thread)
   * @param resId  - Record ID to post on
   * @param body   - HTML string or plain text (auto-wrapped in `<p>`).
   *                 Example: `'<p>Customer called, wants a <b>callback</b>.</p>'`
   *                 Example: `'Spoke with warehouse — stock arrives Friday.'`
   *                 Empty body throws OdooValidationError.
   * @param options - Optional: partnerIds to @mention, attachmentIds
   * @returns Created mail.message ID
   * @see atlas:mail/chatter-note-vs-message
   * @see atlas:mail/chatter-follower-notifications
   * @see atlas:mail/chatter-note-explicit-recipients
   */
  async postInternalNote(
    model: string,
    resId: number,
    body: string,
    options?: PostMessageOptions,
  ): Promise<number> {
    return _postInternalNote(this.client, model, resId, body, options);
  }

  /**
   * Post an open (public) message on a record's chatter.
   *
   * Use `mail.mt_comment` with `is_internal: false`. Portal visibility depends on
   * record access. Follower notifications depend on subtype subscriptions.
   *
   * @param model  - Odoo model (must inherit mail.thread)
   * @param resId  - Record ID to post on
   * @param body   - HTML string or plain text (auto-wrapped in `<p>`).
   *                 Example: `'<p>Your order has been shipped.</p>'`
   *                 Example: `'Payment received. Thank you!'`
   *                 Empty body throws OdooValidationError.
   * @param options - Optional: partnerIds to @mention, attachmentIds
   * @returns Created mail.message ID
   * @see atlas:mail/chatter-note-vs-message
   * @see atlas:mail/chatter-follower-notifications
   */
  async postOpenMessage(
    model: string,
    resId: number,
    body: string,
    options?: PostMessageOptions,
  ): Promise<number> {
    return _postOpenMessage(this.client, model, resId, body, options);
  }
}
