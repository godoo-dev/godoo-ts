/**
 * Types for mail / chatter services.
 */

/**
 * Options for posting a message or note to a record's chatter.
 */
export interface PostMessageOptions {
  /**
   * Explicit recipients are subject to Odoo's recipient filters.
   * These are res.partner IDs (not res.users IDs).
   *
   * To find a user's partner ID:
   *   const [user] = await client.read('res.users', userId, ['partner_id']);
   *   const partnerId = user.partner_id[0];
   * @see atlas:mail/chatter-follower-notifications
   * @see atlas:mail/chatter-note-explicit-recipients
   */
  partnerIds?: number[];

  /**
   * Pre-created ir.attachment IDs to attach to the message.
   * @see atlas:mail/chatter-attachments
   */
  attachmentIds?: number[];
}
