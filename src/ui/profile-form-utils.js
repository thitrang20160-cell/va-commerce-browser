export function generateProfileId(name, existingIds = []) {
  const used = new Set(existingIds);
  if (/[a-z0-9]/i.test(name || '')) {
    let base = String(name).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
    if (!/^[a-z]/.test(base)) base = 'env-' + base;
    if (base.length < 2) base += '-01';
    base = base.slice(0, 32);
    let candidate = base, n = 2;
    while (used.has(candidate)) { const suffix = '-' + n++; candidate = base.slice(0, 32 - suffix.length) + suffix; }
    return candidate;
  }
  let n = 1;
  while (used.has('env-' + String(n).padStart(2, '0'))) n++;
  return 'env-' + String(n).padStart(2, '0');
}

const messages = {
  PROVIDER_CIDR_INVALID: ["Enter a valid IPv4 address or CIDR (e.g. 203.0.113.9/32).", "?????? IPv4 ??????? 203.0.113.9/32?"],
  PROVIDER_CIDR_REQUIRED: ["Enter your public IP, check egress, or explicitly allow any source IP.", "??????? IP??????????????????? IP?"],
  PROVIDER_INSTANCE_NOT_RUNNING: ["The instance must be running with a public IPv4 address.", "??????????????? IPv4 ???"],
  PROVIDER_REGION_INVALID: ["Choose a supported country and cloud region.", "????????????????"],
  PROVIDER_PROVISION_FAILED: ["Deployment is unconfirmed. Check the cloud command result before retrying.", "???????????????????????????"],
  PROVIDER_INSTANCE_ALREADY_PROVISIONED: ["This device already has a saved proxy. Bind that endpoint instead.", "????????????????????"],
  PROVIDER_CREDENTIAL_REQUIRED: ["Connect this provider account and save both cloud credentials.", "????????????? API ???"],
  PROVIDER_HTTP_STATUS: ["The provider rejected the request. Check account permissions, quota and region availability.", "?????????????????????????"],
  PROVIDER_HTTP_TIMEOUT: ["The provider timed out. Check order or command status before retrying.", "???????????????????????"],
  PROVIDER_RESPONSE_INVALID: ["The provider response is incomplete. Check permissions, supported system and regional availability.", "????????????????????????????"],
  PROVIDER_ORDER_UNKNOWN: ["Order outcome is unknown. Check the cloud orders before placing another order.", "????????????????????????"],

  PROFILE_ID_INVALID: ['ID must start with a lowercase letter and contain only lowercase letters, numbers, underscores or hyphens, e.g. store_01. Leave blank to generate it.', '标识需以小写英文字母开头，仅含小写字母、数字、下划线或短横线，如 store_01；留空将自动生成。'],
  PROFILE_EXISTS: ['This ID already exists. Choose another ID.', '此标识已存在，请更换标识。'],
  PROFILE_NOT_FOUND: ['This profile no longer exists. Refresh the list.', '此身份已不存在，请刷新列表。'],
  PROFILE_IN_USE: ['Close this profile’s tabs before deleting it.', '请先关闭此身份的标签页，再删除身份。'],
  PROFILE_DEFAULT_PROTECTED: ['The default profile cannot be deleted.', '默认身份不能删除。'],
  PROXY_COLLISION_DETECTED: ['This endpoint or IP is shared with another profile. Review the conflict first.', '此代理或出口 IP 已被其他身份使用，请先核对冲突。'],
  PROXY_IN_COOLDOWN: ['This IP is still cooling down. Review the cooldown entry.', '此 IP 仍在冷却期内，请核对冷却记录。'],
  PROXY_POOL_FORMAT_INVALID: ['Invalid import format. Check the endpoint format.', '批量导入格式无效，请检查端点格式。'],
  PROXY_POOL_ENDPOINT_INVALID: ['Invalid proxy endpoint. Check protocol, host and port.', '代理地址无效，请检查协议、主机与端口。'],
  PROVIDER_URL_INVALID: ['Invalid provider URL. Use a permitted HTTPS address.', '供应商地址无效，请使用允许的 HTTPS 地址。'],
  PROVIDER_CREDENTIAL_INVALID: ['Invalid provider credentials. Check the encrypted key.', '供应商凭据无效，请核对加密密钥。'],
  PROVIDER_PAYMENT_APPROVAL_REQUIRED: ['Review and confirm this payment locally.', '请在本机核对并确认此笔付费。'],
  PROVIDER_QUOTE_EXPIRED: ['Quote expired. Request a new quote.', '报价已过期，请重新获取报价。'],
};

export function formatProfileError(error, isEn = false) {
  const raw = String(error?.message || error || '').replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '');
  const code = Object.keys(messages).find(key => error?.code === key || raw.includes(key));
  if (code) return messages[code][isEn ? 0 : 1];
  // Only field names are interpreted from validation data; never echo raw input.
  const start = raw.indexOf('['), end = raw.lastIndexOf(']');
  if (start >= 0 && end > start) {
    try {
      const issues = JSON.parse(raw.slice(start, end + 1));
      if (Array.isArray(issues) && issues.some(issue => issue.path?.includes('id'))) return messages.PROFILE_ID_INVALID[isEn ? 0 : 1];
    } catch {}
  }
  return isEn ? 'Unable to complete this action. Check the profile and network settings and try again.' : '操作未完成，请检查身份信息与网络配置后重试。';
}
