import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { simpleParser } from 'mailparser';

export const MAIL_PROVIDERS = {
  '163': { label: '网易 163', domain: '163.com', imap: 'imap.163.com', smtp: 'smtp.163.com', web: 'https://mail.163.com/' },
  '126': { label: '网易 126', domain: '126.com', imap: 'imap.126.com', smtp: 'smtp.126.com', web: 'https://mail.126.com/' },
  'qq': { label: 'QQ 邮箱', domain: 'qq.com', imap: 'imap.qq.com', smtp: 'smtp.qq.com', web: 'https://mail.qq.com/' },
  'gmail': { label: 'Gmail（应用专用密码）', domain: 'gmail.com', imap: 'imap.gmail.com', smtp: 'smtp.gmail.com', web: 'https://mail.google.com/' },
};
const error = (code, message) => Object.assign(new Error(message), { code });
export function safeMailError(err) {
  // Provider error strings can echo credentials or message content. Never relay them.
  if (err?.authenticationFailed || ['EAUTH', 'AUTHENTICATIONFAILED'].includes(err?.code) || err?.responseCode === 535) {
    return error('MAIL_AUTH_REQUIRED', '邮箱授权失败。请开启 IMAP/SMTP，并在本机更新客户端授权码（不是网页登录密码）。');
  }
  if (err?.code?.startsWith('MAIL_')) return err;
  return error('MAIL_CONNECTION_FAILED', '邮箱连接失败，请检查网络和邮箱客户端授权设置。未自动重试发送。');
}
const summary = row => ({
  uid: row.uid, subject: row.envelope?.subject || '(无主题)',
  from: row.envelope?.from || [], to: row.envelope?.to || [],
  date: row.envelope?.date?.toISOString?.() || null, size: row.size,
  unread: !row.flags?.has('\\Seen'), message_id: row.envelope?.messageId || null,
});

export class MailTransport {
  smtp(account) {
    return nodemailer.createTransport({
      host: MAIL_PROVIDERS[account.provider].smtp, port: 465, secure: true,
      auth: { user: account.email, pass: account.secret },
      connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 25000,
      logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true,
    });
  }
  async imap(account, run) {
    const client = new ImapFlow({
      host: MAIL_PROVIDERS[account.provider].imap, port: 993, secure: true,
      auth: { user: account.email, pass: account.secret }, logger: false,
      connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 25000,
      clientInfo: { name: 'VaMoon Mail', version: '1.0', vendor: 'VaMoon' },
    });
    client.on('error', () => {});
    try { await client.connect(); return await run(client); }
    catch (err) { throw safeMailError(err); }
    finally { client.close(); }
  }
  async verify(account) {
    await this.imap(account, client => client.list());
    const smtp = this.smtp(account);
    try { await smtp.verify(); } catch (err) { throw safeMailError(err); } finally { smtp.close(); }
    return { imap: true, smtp: true };
  }
  folders(account) {
    return this.imap(account, async client => ({ folders: (await client.list()).map(f => ({ path: f.path, name: f.name, special_use: f.specialUse })) }));
  }
  search(account, { folder = 'INBOX', text = '', limit = 20, before_uid }) {
    return this.imap(account, async client => {
      await client.mailboxOpen(folder, { readOnly: true });
      const found = await client.search(text ? { text } : { all: true }, { uid: true });
      const eligible = found.filter(uid => !before_uid || uid < before_uid);
      const ids = eligible.slice(-limit);
      const rows = [];
      if (ids.length) for await (const row of client.fetch(ids.join(','), { envelope: true, flags: true, size: true }, { uid: true })) rows.push(summary(row));
      rows.sort((a, b) => b.uid - a.uid);
      return { folder, uid_validity: String(client.mailbox.uidValidity), total: found.length, messages: rows, next_before_uid: rows.at(-1)?.uid || null };
    });
  }
  read(account, { folder = 'INBOX', uid, uid_validity }) {
    return this.imap(account, async client => {
      await client.mailboxOpen(folder, { readOnly: true });
      if (String(client.mailbox.uidValidity) !== uid_validity) throw error('MAIL_FOLDER_CHANGED', '邮箱 UID 已变化，请重新查询列表。');
      const row = await client.fetchOne(uid, { envelope: true, flags: true, size: true, bodyStructure: true }, { uid: true });
      if (!row) throw error('MAIL_MESSAGE_NOT_FOUND', '邮件不存在。');
      if (row.size > 15 * 1024 * 1024) throw error('MAIL_MESSAGE_TOO_LARGE', '邮件大于 15 MB，请在网页邮箱中查看。');
      // BODY.PEEK via read-only mailbox does not mark the message as read.
      const content = await client.fetchOne(uid, { source: true }, { uid: true });
      const parsed = await simpleParser(content.source, { skipHtmlToText: false, skipTextToHtml: true, skipImageLinks: true });
      return { ...summary(row), text: (parsed.text || '').slice(0, 100000), text_truncated: (parsed.text || '').length > 100000,
        attachments: parsed.attachments.map(a => ({ filename: a.filename, content_type: a.contentType, size: a.size })),
        message_id: parsed.messageId || null };
    });
  }
  async send(account, draft) {
    const smtp = this.smtp(account);
    try {
      // verify never sends; failures before sendMail are definitely not submitted.
      try { await smtp.verify(); } catch (err) { throw Object.assign(safeMailError(err), { definitelyNotSent: true }); }
      return await smtp.sendMail({
        from: { address: account.email, name: account.name || account.email },
        to: draft.to, cc: draft.cc, bcc: draft.bcc, subject: draft.subject, text: draft.text,
        messageId: draft.message_id, disableFileAccess: true, disableUrlAccess: true,
        attachments: draft.attachments.map(a => ({ filename: a.filename, content: Buffer.from(a.content, 'base64'), contentType: a.content_type })),
      });
    } finally { smtp.close(); }
  }
  reconcile(account, draft) {
    return this.imap(account, async client => {
      const folders = (await client.list()).filter(f => f.specialUse === '\\Sent' || /^(sent|sent items|sent messages|已发送|已发送邮件)$/i.test(f.path));
      for (const folder of folders) {
        await client.mailboxOpen(folder.path, { readOnly: true });
        const ids = await client.search({ header: { 'message-id': draft.message_id } }, { uid: true });
        if (ids.length) return { found: true, folder: folder.path, uids: ids };
      }
      return { found: false, note: '未找到发件副本不代表发送失败；保持未知状态，不自动重发。' };
    });
  }
}
