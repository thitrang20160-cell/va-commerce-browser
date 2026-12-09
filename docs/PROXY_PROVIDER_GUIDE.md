# VaMoon 自有代理与 NetworkProvider 接入

适用于已获授权的独立工作环境。每个 Profile 使用自己的会话、代理凭据和下载目录。IP 地理信息来自探针数据库，实际线路、稳定性和授权范围由服务提供方确定。

## 静态 IP 批量导入

打开「管理身份 → 代理池 → 添加或批量导入」，选默认协议、到期时间、IP 类型，粘贴每行一个地址。以下均为占位示例：

```text
# 支持注释与空行
proxy.example:8080
https://proxy.example:8443
proxy.example:8080:USERNAME:PASSWORD
socks5://USERNAME:PASSWORD@proxy.example:1080
USERNAME:PASSWORD@[2001:db8::1]:1080
[2001:db8::2]:1080
```

含特殊分隔符的账密建议使用 URL 格式并百分号编码，例如密码中的 `@` 写成 `%40`。IPv6 必须带方括号。`socks5h://` 会归一为 `socks5://`。整批最多 500 个端点；任一行无效或系统加密不可用则整批失败。失败错误只提供固定错误码，绝不包含输入行。

导入时账密直接进入系统加密 `SecretVault` 的 `proxy-pool/<id>`；JSON 仅保存无账密地址、`has_credential`、到期时间与类型。绑定时复制到独立的 `proxy/<profile-id>`。不要把真实账密写入脚本、截图或诊断文件。

绑定默认拦截相同端点引用或相同协议/主机/端口；确需共享时勾选「强制共享绑定」并再次确认。体检还会检查相同出口 IP。建议打开 Fail-Closed、IP 漂移暂停写入、填写目标国家，再执行环境体检。出现漂移后先核实线路和目标国家，再通过本地「确认新 IP 并恢复」建立新基线；目标国家不匹配时再次检查会重新暂停。

## 自有 VPS 的认证代理

在自己有管理权的 VPS 上安装维护中的 HTTP CONNECT 或 SOCKS5 服务（如 Squid、Dante、3proxy），使用独立服务账号与强密码，将监听地址限制为服务器私网或受防火墙保护的地址，仅放行自己的客户端来源 IP。先在服务端配置认证与访问控制，再开放监听端口，避免公开无认证代理。

```text
# HTTP CONNECT
http://USERNAME:PASSWORD@VPS_HOST:3128
# SOCKS5
socks5://USERNAME:PASSWORD@VPS_HOST:1080
```

在 VaMoon 中将这些内容通过批量导入框导入，再绑定 Profile。HTTP 代理鉴权由 Electron 的代理认证回调处理；SOCKS5 认证通过仅监听本机回环的认证桥转接。`https://` 表示到代理本身的 TLS，必须对应服务器实际启用的协议和可信证书，不能仅因目标网站使用 HTTPS 就选择 HTTPS 代理。

非 default 的实际下载位于 `<downloadDir>/profiles/<profile-id>/`。L2 设置仅使用 Chromium/CDP 的时区、语言、地理位置、色彩和像素比；不会生成 Canvas、WebGL、音频或字体噪声。

## 第三方厂商适配

IPFoxy、Kookeey、Generic REST HTTP 的阶段 2 模板见下节；其他服务按其当前控制台/API 合约转换为标准端点。模板通过离线契约测试，不代表厂商真实账号认证。厂商的账户 API token 与实际代理用户名密码是两类不同凭据，均不得出现在端点地址或模块返回值中。

对接自己的 MCP 服务，通过 ModuleHost 安装并开启该模块，然后注册适配器：

```js
import { createMcpNetworkProvider } from './src/network-provider.js';
const provider = createMcpNetworkProvider({
  moduleHost: engine.moduleHost,
  moduleId: 'my-network-provider',
  profileId: 'default',
});
engine.networkProviders.register(provider);
const endpoints = await engine.networkProviders.listEndpoints(provider.id);
```

MCP 服务实现三项工具；返回值按 VaMoon 模块权限与 schema 校验：

```json
{
  "list_endpoints": {"endpoints": [{"id":"endpoint-one","proxy_rules":"socks5://proxy.example:1080","has_credential":false,"expires_at":null,"ip_type":"isp","notes":"Region A","last_ip":null}]},
  "resolve_endpoint": {"id":"endpoint-one","proxy_rules":"socks5://proxy.example:1080","has_credential":false},
  "check_health": {"ok":true}
}
```

输入分别为 `{}`、`{ "ref": "endpoint-one" }`、`{ "ref": "endpoint-one", "timeout_ms": 5000 }`。`id` 使用小写字母、数字、`_`、`-`，以字母开头。模块 manifest 需按 `VAMOON_CORE_PROTOCOL_V1.md` 声明 MCP 地址、权限与工具风险；默认走 `browser_module_call` 网关，不新增顶层工具。外部适配器只发现无密元数据；含认证端点应通过本地加密导入完成绑定，当前适配器不会从远端提取明文账密。自定义进程内 provider 则实现 `listEndpoints / resolveEndpoint / checkHealth` 三个方法并注册到 `NetworkProviderRegistry`。

故障检查顺序：协议和端口 → 厂商授权/IP 白名单 → 账号有效期 → 系统加密可用性 → 代理连通性 → 体检探针结果。探针按 HTTPS 顺序回退，禁重定向、限 64 KB；公开探针会限流或不可用，不能将一次失败误判为凭据失效。

参考：[Chromium CDP Emulation](https://chromedevtools.github.io/devtools-protocol/tot/Emulation/)、[IPWhois JSON 字段](https://ipwhois.io/documentation)、[Bright Data 代理连接与 DNS](https://docs.brightdata.com/api-reference/proxy/configuring_dns_resolution)。厂商参数以各自控制台当前文档为准。

## 阶段 2：IP Providers / IP 供应商

在「管理身份 → IP 供应商」选择模板，填写 HTTPS Base URL 并保存配置。API Key 和可选 API Secret 通过主进程写入系统加密库 `network-provider/<provider-id>/api_key`；保存后输入框清空，只回读密钥是否存在。静态 IP 同步最多 500 条，代理账密直接进入 `proxy-pool/<endpoint-id>` 加密条目，JSON 和 IPC 仅含无密地址及统计。重复同步按供应商与外部 ID 保留端点 ID、创建时间和身份绑定；上游不再返回的旧端点标为 `provider_missing`，不会删除。

| 模板 | 配置与边界 |
| --- | --- |
| Generic REST HTTP | 默认 Bearer，也可选自定义请求头。高级配置可覆写 `summary/list/quote/acquire/renew/release` 的 `method/path/encoding` 和字段路径。禁止 URL 查询参数传密钥。 |
| IPFoxy | `API Key` 为 `api-token`，`API Secret` 为 `api-id`；默认 `https://apis.ipfoxy.com`。账户 `/ip/open-api/account-info`、列表 `/ip/open-api/proxy-list`，按 50 条分页，完整读取后才提交；过大或分页不完整即停止。报价 `/ip/open-api/order-price`，购买 `/ip/open-api/proxy-buy`，续费 `/ip/open-api/proxy-extend`。参数自动映射 `duration_days→days`、`quantity→num`、`external_id→proxy_ids`，购买默认关闭自动续费。POST 使用表单编码。上游释放没有公开合约，默认禁止；本地释放仍可使用。 |
| Kookeey | 提供 `X-API-Key` + `Token` 请求头兼容网关模板；可将认证请求头覆写为 `AccessKey`。默认路径 `/api/account`、`/api/static/{list,quote,acquire,renew,release}` 是此兼容网关的契约占位，并非公开 API 已验证端点。公开 API 使用 `accessid/signature/ts` 签名参数，与本模板请求头契约不同；需要厂商签发的兼容 API 或自有 HTTPS 网关，不能直接填写原始公开接口后宣称可用。 |

依据：[IPFoxy 调用说明](https://www.ipfoxy.com/help/docs/Call-Instructions)、[账户](https://www.ipfoxy.com/help/docs/Account-information)、[列表](https://www.ipfoxy.com/help/docs/Proxy-list)、[报价](https://www.ipfoxy.com/help/docs/Get-order-price)、[购买](https://www.ipfoxy.com/help/docs/Buying-Proxies)、[续费](https://www.ipfoxy.com/help/help/docs/Renewal-Proxies)、[Kookeey 公开 API](https://www.kookeey.net/apidoc)（2026-12-08 核对）。公开 IPFoxy 报价示例只提供金额，未提供币种；本工具不会猜币种，缺少明确币种则拒绝产生可支付报价。需要账号当前 API 返回币种，或由兼容网关补足并配置 `quote_currency` 字段路径。

通用字段映射示例（只含非敏感配置）：

```json
{
  "items_path": "data.items",
  "external_id": "id",
  "host": "host",
  "port": "port",
  "username": "username",
  "password": "password",
  "expires_at": "expires_at",
  "quote_amount": "data.amount",
  "quote_currency": "data.currency"
}
```

字段路径不接受 `__proto__/constructor/prototype`，时间支持 ISO、Unix 秒和毫秒。查询只允许 HTTPS，禁止跳转；先检查域名和解析后的全部地址，再将已验证 DNS 地址固定到实际 TLS 连接，拒绝私网、回环、链路本地和 CGNAT。默认响应体最多 2 MB，账户/报价最多 128 KB，超时不超过 20 秒。仅测试在主进程显式注入 `fetchImpl` 时替代网络；UI/MCP 没有关闭这些限制的开关。

## 冷却回收池

代理池选择端点后点「释放并进冷却池」会将绑定身份切到直连，清理身份级凭据与认证缓存；本地端点标为 `released`，不会向上游退订或扣费。换绑成功、移除曾绑定的端点、删除身份也会记录旧地址/IP。供应商的冷却天数可配置为 7–180 天，默认 30 天；最多保留 2000 条，空间不足时只淘汰最旧且已过期的记录，否则拒绝新增。

冷却期间，端点 ID、规范化代理地址或出口 IP 任一与其他身份的历史记录匹配，绑定默认报 `PROXY_IN_COOLDOWN`；同一身份的自身历史不拦截。UI 显示原身份、到期时间与 host:port，只有明确勾选「覆写冷却限制」再绑定才放行。冷却限制与当前身份防撞检查独立；强制共享仍需另行确认。记录可以在冷却池中显式清除。冷却池不是供应商退订状态；续费前核对服务有效期。

## 购买、续费与审计

购买参数在 JSON 框填写（数量、天数及厂商要求的区域等非敏感字段）；续费从代理池的已有端点发起。先取报价，界面显示金额、币种、数量、天数及有效期，再点击「确认购买 / 确认续费」。报价绑定随机 nonce 与参数哈希，10 分钟有效，一次消费；改配置、换密钥后旧报价失效。只有供应商本地窗口 IPC 可支付，远端 Agent/模块网关始终拒绝付费，即使带 `confirmed:true`。

执行前写 `irreversible` 审计，响应后写 `completed`；网络中断等不确定结果写 `unknown`，报价不能重放。先在供应商控制台核对订单再决定后续操作，避免重复付费。上游仅返回订单 ID 时会提示需要重新同步，不能据此宣称代理已到货。审计不包含密钥、代理用户名密码。阶段 2 验证全部使用离线 HTTP mock 与临时 Electron 身份，未执行真实购买、续费或退订。

Enabled external MCP modules declaring both `network_provider` and `mcp_service` are bridged automatically and removed from the registry when disabled. Built-in adapters stay behind `browser_module_call`; the top-level OSS catalog remains 49 tools. Credentials are configured only through the local profile window. Kookeey requires a header-compatible issued API or gateway; the public signed-query API is not claimed as live-tested.
# Quick Store / 一键选购（云设备 / 专线）

工作身份窗口默认打开一键选购：选择目标国家、网络产品，再选购新设备或纳管已有云主机。专业配置保留原有自有代理、加密凭据、代理池、REST 映射、冷却池、环境和 Agent 策略；切换偏好仅存本机。第三方专线的展示名统一为「静态住宅专线」「标准网关通道」，内部适配 ID 保持兼容。

未接入账号的价格与规格均为 `live: false` 参考信息，不可直接下单。接入后通过官方 API 读取套餐，再单独获取带币种的报价；缺价格或币种会拒绝下单。腾讯云使用实际询价；阿里云使用 `ListPlans.OriginPrice` 月度官方目录价乘以时长和数量，明确标记 official list price，并非折扣结算价。地域、账号资格、套餐库存和最终云账单以服务商为准。

腾讯云轻量通过 TC3-HMAC-SHA256 调用 Lighthouse `2020-03-24` 与 TAT `2020-10-28`；支持国内 / 国际官方域名。阿里云轻量通过 ACS3-HMAC-SHA256 调用 SWAS-OPEN `2020-06-01`，RPC 参数放入签名 POST 表单体；密钥、代理口令及安装命令不放 URL。所有请求禁重定向并复用 DNS 固定和响应大小限制。

两套模块均只依赖 Node 内置库。纳管要求运行中的 Ubuntu 22.04 / 24.04（或兼容 apt 的 Debian）、公网 IPv4、已安装且在线的云助手，以及查询、管理防火墙和执行命令权限。无需 SSH。部署会替换 `/etc/danted.conf` 或 `/etc/squid/squid.conf`，应选择专用设备；安装 dante-server 或 Squid，等待命令成功退出后才登记可绑定端点。HTTP 方案使用 bcrypt 认证、禁缓存并剥除代理转发头；两种方案都限制来源并阻断私网、回环与云元数据地址。安装包取自系统软件源，设备须能正常访问它们。

默认只允许检测到的本机公网 IPv4 `/32`；也可输入已核实的来源网段。无检测记录必须输入或明确允许所有来源。随机端口、用户名与 24 位口令直接写入 SecretVault；UI、元数据、回执均不回显。云 API 凭据同样仅在本机 OS 加密库保存。云助手服务会接收安装脚本；请按云平台权限控制保护命令历史。

部署、付款与安全设置仅允许工作身份窗口的本地主 frame IPC，远端 / MCP 不能确认执行。付款保留十分钟 nonce / SHA-256 报价门禁，一次消费、手动续费、不静默续扣。新云设备创建后需等待运行，再刷新并纳管；已安装的端点可直接绑定。绑定冲突不会触发再次购买。部署结果不明会写入 `unknown` 回执并阻止自动重试，先到云平台核对命令；不要盲目再次安装或下单。

默认勾选自动绑定、Fail-Closed、目标国家及漂移停写、WebRTC 非代理 UDP 阻断、自动时区和绑定后体检。可按需要关闭选项；端点冲突和冷却规则仍然生效。验证使用独立临时数据目录和离线 HTTP mock，尚未执行真实卖家或云账号付费联调。

官方协议参考：[腾讯云询价](https://cloud.tencent.com/document/product/1207/55558)、[TAT 命令状态](https://cloud.tencent.com/document/product/1340/52680)、[SWAS RunCommand](https://www.alibabacloud.com/help/en/simple-application-server/developer-reference/api-swas-open-2020-06-01-runcommand)、[SWAS ListPlans](https://www.alibabacloud.com/help/en/simple-application-server/developer-reference/api-swas-open-2020-06-01-listplans)、[SWAS 命令结果](https://www.alibabacloud.com/help/en/simple-application-server/developer-reference/api-swas-open-2020-06-01-describeinvocationresult)。

