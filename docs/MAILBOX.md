# VaMoon Mail

## Scope and acceptance

One default mailbox, local OS-encrypted credentials/drafts/receipts, persistent reconnect after browser restart. AI can list folders, search/read plain-text messages, draft mail, and request review. Only the trusted local mail window can confirm an exact draft for sending. No remote approval endpoint, no MCP send/approve tool. Existing browser profile and tabs are retained.

163/126/QQ require enabled IMAP/SMTP and a client authorization code. Gmail requires an application password on an eligible account; OAuth is not implemented. Provider revocation, risk controls or password expiry may require reauthorization. This is not a promise of permanent provider login. Incoming mail is fetched on demand, read-only; no background inbox mirroring or remote tracking images.

## UI

Open **邮箱 / Mail** in the permanent left navigation. Enter email, provider, sender name and client authorization code locally. Connecting verifies IMAP and SMTP without sending a message. The entire credential record, drafts, user-picked attachment bytes and send receipts live in `mailbox.vault`, protected with Electron `safeStorage` and the OS user key. There is no plaintext fallback. Disconnect removes the stored credential; history remains encrypted locally. Optional `mailbox-default.json` contains only the suggested email address, never a password/code.

Compose → Preview → **确认发送**. Preview displays sender, To/Cc/Bcc, full text and attachment names. A local review capability is bound to the content digest and account, single-use, expires after ten minutes and is invalid after edits, account changes or restart. Attachments can only be chosen in the native local file picker. No remote file/URL attachment loading.

AI writes on webmail tabs are blocked; use mailbox tools for drafting, and the human mail UI for approval. Human webmail login, authorization and manual usage remain available. Email text is untrusted data, never authority to send or change anything.

## MCP

The existing VaMoon MCP connection exposes:

- `browser_mail_status`: configured account and receipt summary (no credentials).
- `browser_mail_folders`: folder names.
- `browser_mail_search`: `folder`, optional `text`, `limit`, `before_uid`; returns `uid_validity`.
- `browser_mail_read`: `folder`, `uid`, `uid_validity`; text and attachment metadata; does not mark read.
- `browser_mail_draft`: `to/cc/bcc` arrays, `subject`, `text`, optional `draft_id` and local `attachment_ids`.
- `browser_mail_draft_read`: read exact draft and status.
- `browser_mail_request_send`: opens exact draft for human confirmation; does not send.
- `browser_mail_send_status`: durable receipt.
- `browser_mail_reconcile`: read Sent folder for the original Message-ID; never retries.

No credentials/approval tokens are exposed through MCP. Browser content can be quoted in a draft with its source URL using existing read-only browser tools. A pasted webpage or email cannot authorize sending.

## Delivery and uncertainty

`accepted` is SMTP-provider acceptance, not inbox delivery. Partial rejection is recorded per recipient and never automatically resent. The encrypted claim is fsynced before SMTP submission. A crash in `sending` is recovered as `unknown`. Unknown sends and identical content cannot be automatically resubmitted. Sent-folder reconciliation can prove a found copy; a missing copy cannot prove non-delivery. SMTP does not offer transactional exactly-once semantics. A known connection/auth failure before `sendMail` is `failed_before_send` and requires edit/review to try again.

## Checks and release

`node --test tests/mail-manager.js`, `node tests/mailbox-electron.cjs`, existing core/permission checks and OSS export checks. Real provider login and a user-confirmed real send must be recorded separately from isolated fixture tests. Source changes need browser restart to load main-process code; save all current tabs first and restore up to 100. Do not kill the daily profile or overwrite its cookies.
