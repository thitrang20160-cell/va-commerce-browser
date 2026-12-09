// Read-only classification of authentication, OAuth, callback, and human-verification states.
// Never bypasses verification gates and never echoes query parameters, tokens, or secrets.

const CHALLENGE_PATH_PATTERNS = [
  /\/_+tmd_+\/punish/i,
  /\/captcha(?:\/|$)/i,
  /\/challenge(?:\/|$)/i,
  /\/cdn-cgi\/challenge-platform/i,
  /\/sec\/verify/i,
  /\/verify\/slider/i,
];

const CHALLENGE_TEXT_PATTERNS = [
  { id: 'cn_captcha_block', re: /验证码拦截|访问验证|安全验证|人机验证|安全校验|请完成验证/ },
  { id: 'cn_slider', re: /滑块验证|拖动滑块|按住滑块|向右滑动/ },
  { id: 'cn_sms_verify', re: /短信验证|获取短信验证码|手机安全验证/ },
  { id: 'en_human_check', re: /\b(?:verify you are human|are you a robot|human verification|security check|just a moment)\b/i },
  { id: 'en_captcha_vendor', re: /\b(?:recaptcha|hcaptcha|turnstile|arkose|geetest)\b/i },
];

const DEVICE_CODE_TEXT_PATTERNS = [
  /\b(?:device activation|authorize your device|enter the code displayed)\b/i,
  /设备激活|设备授权|输入设备码/,
];

const OAUTH_CONSENT_PATH_PATTERNS = [
  /\/login\/device\/confirmation(?:\/|$)/i,
  /\/oauth2?\/(?:authorize|consent)(?:\/|$)/i,
  /\/mcp-oauth\/consent(?:\/|$)/i,
];

const OAUTH_CONSENT_TEXT_PATTERNS = [
  /\bwants access to your\b/i,
  /\bauthorizing allows this app\b/i,
  /授权连接|确认授权|申请获取以下权限/,
];

const ACCOUNT_PICKER_TEXT_PATTERNS = [
  /选择登录账号|选择账号|切换登录账号/,
  /\b(?:choose an account|select an account|continue as )\b/i,
];

const CALLBACK_PENDING_TEXT_PATTERNS = [
  { id: 'connector_deploying', re: /连接器部署中，请稍后/ },
  { id: 'auth_link_generating', re: /授权链接生成中，请稍后/ },
  { id: 'auth_link_expired', re: /超过时间限制：链接发出后/ },
  { id: 'waiting_for_auth', re: /等待授权完成|waiting for authorization/i },
];

const LOGIN_PATH_PATTERNS = [
  /\/login(?:\/|$)/i,
  /\/signin(?:\/|$)/i,
  /\/sign-in(?:\/|$)/i,
  /\/sso(?:\/|$)/i,
];

const LOGIN_HOST_PATTERNS = [
  /^passport\./i,
  /^accounts\./i,
  /^auth\./i,
  /^login\./i,
];

const LOGIN_TEXT_PATTERNS = [
  /扫码登录|微信扫码|手机扫码|账号密码登录|登录\/注册|请先登录/,
  /\b(?:sign in to|log in to|two-factor authentication|authenticator app)\b/i,
];

function safeUrlParts(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return { host: '', pathname: '' };
  try {
    const u = new URL(rawUrl);
    if (!['http:', 'https:'].includes(u.protocol)) return { host: '', pathname: '' };
    return { host: u.hostname.toLowerCase(), pathname: u.pathname || '' };
  } catch {
    return { host: '', pathname: '' };
  }
}

export function detectVerificationState({ url = '', title = '', elements = [], active = false } = {}) {
  const { host, pathname } = safeUrlParts(url);
  const safeTitle = String(title || '').slice(0, 200);
  const safeElements = Array.isArray(elements) ? elements : [];
  const sampleText = [
    safeTitle,
    ...safeElements
      .filter(el => el && el.role !== 'textbox' && el.role !== 'searchbox')
      .slice(0, 120)
      .map(el => String(el.name || '').slice(0, 160)),
  ].join('\n');

  const signals = [];

  // 1. Human verification / anti-bot gates take top priority — never automate past them.
  for (const re of CHALLENGE_PATH_PATTERNS) {
    if (re.test(pathname)) signals.push('path:challenge');
  }
  for (const item of CHALLENGE_TEXT_PATTERNS) {
    if (item.re.test(sampleText)) signals.push('text:' + item.id);
  }
  if (signals.length) {
    return {
      state: 'human_verification_required',
      requires_human: true,
      signals: [...new Set(signals)].slice(0, 6),
      hint: 'Human verification or anti-bot challenge detected. Stop automation and ask the user to verify in the visible browser window.',
    };
  }

  // 2. OAuth consent / confirmation screen
  const isConsentPath = OAUTH_CONSENT_PATH_PATTERNS.some(re => re.test(pathname));
  const isConsentText = OAUTH_CONSENT_TEXT_PATTERNS.some(re => re.test(sampleText));
  if (isConsentPath || isConsentText) {
    if (isConsentPath) signals.push('path:oauth_consent');
    if (isConsentText) signals.push('text:oauth_consent');
    const authButtons = safeElements.filter(
      el => el?.role === 'button' && /^(?:authorize|allow|approve|授权|授权连接|确认授权|同意授权)$/i.test(String(el.name || '').trim()),
    );
    const disabledInBg = !active && authButtons.length > 0 && authButtons.every(b => b.disabled === true);
    if (disabledInBg) signals.push('authorize_button_disabled_in_background_tab');
    return {
      state: 'oauth_consent',
      requires_human: false,
      signals: [...new Set(signals)].slice(0, 6),
      hint: disabledInBg
        ? 'Authorize button is currently disabled while the tab is inactive. Inspect via browser_screenshot or have the user confirm in the visible tab.'
        : 'OAuth authorization screen ready; proceed only with explicit user authorization.',
    };
  }

  // 3. OAuth account picker (already signed in or choosing account)
  const isPickerPath = /\/select_account(?:\/|$)/i.test(pathname);
  const isPickerText = ACCOUNT_PICKER_TEXT_PATTERNS.some(re => re.test(sampleText));
  if (isPickerPath || isPickerText) {
    if (isPickerPath) signals.push('path:select_account');
    if (isPickerText) signals.push('text:account_picker');
    const chromeControlRe = /^(?:关闭|取消|返回|登录其[它他]账号|使用其[它他]账号|切换登录用户|切换账号|服务协议|隐私政策|用户协议|帮助|close|cancel|back|use another account|sign in with another account|terms|privacy)$/i;
    const icpLinkRe = /ICP备|公网安备|粤B2-|京B2-/i;
    const actionableCount = safeElements.filter(
      el => el?.ref && (el.role === 'button' || el.role === 'link' || el.role === 'option') &&
        !chromeControlRe.test(String(el.name || '').trim()) &&
        !icpLinkRe.test(String(el.name || '').trim()),
    ).length;
    if (actionableCount === 0) signals.push('account_card_missing_ref');
    return {
      state: 'oauth_account_picker',
      requires_human: false,
      signals: [...new Set(signals)].slice(0, 6),
      hint: 'Account picker screen detected; verify the exact intended account before clicking.',
    };
  }

  // 4. OAuth device-code entry
  const isDevicePath = /\/login\/device(?:\/|$)/i.test(pathname);
  const isDeviceText = DEVICE_CODE_TEXT_PATTERNS.some(re => re.test(sampleText));
  if (isDevicePath || isDeviceText) {
    if (isDevicePath) signals.push('path:oauth_device');
    if (isDeviceText) signals.push('text:oauth_device');
    return {
      state: 'oauth_device_code',
      requires_human: false,
      signals: [...new Set(signals)].slice(0, 6),
      hint: 'OAuth device activation code entry detected.',
    };
  }

  // 5. Credential sandbox deploying / callback pending / link expired
  for (const item of CALLBACK_PENDING_TEXT_PATTERNS) {
    if (item.re.test(sampleText)) signals.push('text:' + item.id);
  }
  if (signals.length) {
    return {
      state: 'callback_pending',
      requires_human: false,
      signals: [...new Set(signals)].slice(0, 6),
      hint: 'Keep a single credential tab open without refreshing while sandbox deployment or callback polling completes.',
    };
  }

  // 6. Generic login / 2FA / QR sign-in screen
  const isLoginPath = LOGIN_PATH_PATTERNS.some(re => re.test(pathname));
  const isLoginHost = LOGIN_HOST_PATTERNS.some(re => re.test(host));
  const isLoginText = LOGIN_TEXT_PATTERNS.some(re => re.test(sampleText));
  if ((isLoginPath || isLoginHost) && isLoginText) {
    if (isLoginPath) signals.push('path:login');
    if (isLoginHost) signals.push('host:login');
    signals.push('text:login_prompt');
    return {
      state: 'login_required',
      requires_human: true,
      signals: [...new Set(signals)].slice(0, 6),
      hint: 'Sign-in screen detected. Ask the user to complete login (password, QR, SMS, or 2FA) directly in the browser.',
    };
  }

  return {
    state: 'none',
    requires_human: false,
    signals: [],
    hint: null,
  };
}
