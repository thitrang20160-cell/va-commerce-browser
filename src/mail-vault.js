import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// Credentials, drafts and receipts stay encrypted with the OS user key.
// No plaintext fallback, including on Linux without a secure keyring.
export class MailVault {
  constructor(dataDir, crypto) {
    this.file = path.join(dataDir, 'mailbox.vault');
    this.crypto = crypto;
  }
  async ready() {
    if (!(await this.crypto.isAsyncEncryptionAvailable()) || this.crypto.getSelectedStorageBackend?.() === 'basic_text') {
      throw Object.assign(new Error('系统安全存储不可用，邮箱凭据未保存。'), { code: 'MAIL_SECURE_STORAGE_UNAVAILABLE' });
    }
  }
  async read() {
    await this.ready();
    if (!fs.existsSync(this.file)) return null;
    const { result } = await this.crypto.decryptStringAsync(fs.readFileSync(this.file));
    return JSON.parse(result);
  }
  async write(value) {
    await this.ready();
    const bytes = await this.crypto.encryptStringAsync(JSON.stringify(value));
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = this.file + '.' + randomUUID() + '.tmp';
    try {
      const fd = fs.openSync(temporary, 'wx', 0o600);
      try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(temporary, this.file);
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  }
}
