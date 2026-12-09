import { randomBytes, randomInt } from 'node:crypto';

const fault = code => Object.assign(new Error(code), { code });
export function validateCidr(raw) {
  if (typeof raw !== 'string' || !/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}(?:\/(?:0|[1-9]|[12]\d|3[0-2]))?$/.test(raw) || raw.split('/')[0].split('.').some(n => Number(n) > 255)) throw fault('PROVIDER_CIDR_INVALID');
  return raw.includes('/') ? raw : raw + '/32';
}
export function generateProxyCredentials() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return { port: randomInt(20000, 60000), username: 'vmproxy_' + randomBytes(4).toString('hex'), password: Array.from({ length: 24 }, () => alphabet[randomInt(alphabet.length)]).join('') };
}
export function buildBootstrapScript({ proto = 'socks5', port, allowCidr, username, password }) {
  allowCidr = validateCidr(allowCidr);
  if (!['socks5','http'].includes(proto) || !Number.isInteger(port) || port < 20000 || port > 59999 || !/^vmproxy_[a-f0-9]{8}$/.test(username || '') || !/^[A-Za-z0-9]{24}$/.test(password || '')) throw fault('PROVIDER_BOOTSTRAP_INVALID');
  const blocks = ['127.0.0.0/8','10.0.0.0/8','172.16.0.0/12','192.168.0.0/16','169.254.0.0/16','100.64.0.0/10'];
  const start = `#!/bin/sh
set -eu
set +x
umask 077
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
`;
  const firewall = `
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q '^Status: active'; then
  ufw allow from ${allowCidr} to any port ${port} proto tcp >/dev/null
fi
`;
  if (proto === 'socks5') return start + `apt-get install -y -qq dante-server iproute2
id -u ${username} >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin ${username}
printf '%s:%s\\n' '${username}' '${password}' | chpasswd
iface=$(ip -4 route show default | awk 'NR==1 {for(i=1;i<=NF;i++) if($i=="dev") {print $(i+1); exit}}')
case "$iface" in ''|*[!a-zA-Z0-9_.:-]*) exit 1;; esac
cat > /etc/danted.conf <<EOF
logoutput: syslog
internal: 0.0.0.0 port = ${port}
external: $iface
user.privileged: root
user.unprivileged: nobody
clientmethod: none
socksmethod: username
# VAMOON_CLIENT_ALLOW
client pass { from: ${allowCidr} to: 0.0.0.0/0 }
${blocks.map(cidr => `socks block { from: 0.0.0.0/0 to: ${cidr} }`).join('\n')}
socks pass { from: ${allowCidr} to: 0.0.0.0/0 command: connect protocol: tcp socksmethod: username user: ${username} }
EOF
danted -V
systemctl enable danted >/dev/null
systemctl restart danted
systemctl is-active --quiet danted
` + firewall;
  return start + `apt-get install -y -qq squid apache2-utils
install -d -m 750 -o proxy -g proxy /etc/squid/vamoon
htpasswd -bcB /etc/squid/vamoon/passwd '${username}' '${password}' >/dev/null 2>&1
chown proxy:proxy /etc/squid/vamoon/passwd
chmod 640 /etc/squid/vamoon/passwd
cat > /etc/squid/squid.conf <<'EOF'
http_port ${port}
auth_param basic program /usr/lib/squid/basic_ncsa_auth /etc/squid/vamoon/passwd
auth_param basic realm VaMoon
acl auth_users proxy_auth REQUIRED
acl allowed_clients src ${allowCidr}
acl blocked_targets dst ${blocks.join(' ')} ::1 fc00::/7 fe80::/10
acl SSL_ports port 443
acl Safe_ports port 80 443
acl CONNECT method CONNECT
http_access deny blocked_targets
http_access deny !Safe_ports
http_access deny CONNECT !SSL_ports
http_access allow allowed_clients auth_users
http_access deny all
via off
forwarded_for delete
follow_x_forwarded_for deny all
request_header_access Via deny all
request_header_access X-Forwarded-For deny all
request_header_access Forwarded deny all
httpd_suppress_version_string on
cache deny all
access_log none
EOF
squid -k parse
systemctl enable squid >/dev/null
systemctl restart squid
systemctl is-active --quiet squid
` + firewall;
}
