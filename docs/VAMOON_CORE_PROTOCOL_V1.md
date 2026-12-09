# VaMoon Core 适配协议 v1（Phase 0 冻结）

状态：冻结清单、数据与错误契约。实现基准为 `src/module-schema.js`，传入的是已解析的 JSON 对象；本阶段只增加校验器与动态工具目录，不安装模块、不执行清单、不迁移身份、不新增 MCP 工具。未知字段与未知枚举一律拒绝；破坏性变更须发布新协议版本。

## 1. 三层边界

依赖只能向下：**Layer 2（Vertical Packs）→ Layer 1（Universal Modules）→ Layer 0（VaMoon Core）**。套装可以通过公开协议调用底座；底座不得 import 配件实现或读取行业字段。首个官方案例是跨境电商 **Commerce Pack**，其规则、实体和服务集成全部属于上层。协议本身与行业无关。

Layer 0 保留窗口与 Surface、可视操作与人工接管、通用 Profile、网络环境守卫、确定性执行面、信任治理与安全 I/O、双向协议总线。Layer 1 提供邮箱、网页监测、自带代理、运行时与查看器等通用配件；Layer 2 组合模块、模板、布局和工作流。

能力进入底座须同时通过准入三问：

1. 换成另一行业后，能力与命名是否依然成立？
2. 是否必须独占窗口/视图树、OS 密钥链、Chromium session、CDP、网络栈或文件边界等特权资源？
3. 缺少它是否会造成执行不可见、无法人工接管、身份串用、不可逆误操作或无法审计恢复？

六条红线（Anti-Goals）：

1. 无行业概念、评分或业务流程硬编码。
2. 无第三方 SaaS 专属硬编码，统一走配件协议。
3. 不做 preload Canvas/WebGL/Audio/Font 的脆弱 JS 噪声伪造；深度隔离留给 `env_runtime`。
4. 不自研或维护 Chromium fork。
5. 不绕过 CAPTCHA、反爬、登录认证或权限；识别验证后返回 `HUMAN_VERIFICATION_REQUIRED`，交给人在可见窗口完成。
6. 不开放第三方未签名本地 Node 执行或直接访问 fs、child_process、OS 密钥链。清单自报信任等级不能授予执行权，宿主必须核验来源、签名与用户授权。

## 2. vamoon-module.json：vamoon.module.v1

公共必填字段：`schema_version`、`id`、`name`、`version`、`trust_tier`、`kinds`、`permissions`。`id` 匹配 `^[a-z][a-z0-9-]{1,49}$`；`name` 是 1–200 字符的非空文本；`version` 是完整 SemVer（支持 prerelease/build，不允许 v 前缀、范围或数字前导零）。`kinds` 非空且不得重复；每个 kind 必须有且仅有对应配置段，未声明的段也拒绝。

```json
{
  "schema_version": "vamoon.module.v1",
  "id": "mod-notes",
  "name": "Notes",
  "version": "1.0.0",
  "trust_tier": "external_mcp",
  "kinds": ["mcp_service", "ui_slot"],
  "permissions": {
    "profile_scope": "explicit",
    "hosts": ["api.example.com"],
    "records_read": ["core.message.v1"],
    "records_write": [],
    "max_risk_tier": "draft",
    "secrets": [],
    "external_tool_exposure": "gateway",
    "node_host": false
  },
  "mcp_service": {"transport": "streamable_http", "url": "https://api.example.com/mcp"},
  "ui_slots": [{"anchor": "rail_panel", "entry": "sandbox://ui/notes.html"}]
}
```

8 类原子扩展的配置如下。所有配置对象均拒绝额外字段；清单入口是资源引用，不表示允许执行本地代码。

| kind | 配置段与必填内容 | 约束 |
| --- | --- | --- |
| `mcp_service` | `mcp_service: {transport, url?, command?, args?}` | `streamable_http` 必须有安全 URL，禁止 command/非空 args；`stdio` 必须有 command，禁止 url；args 默认 `[]`。外部与社区清单均禁止 stdio，本地受信服务还须宿主验证签名/执行策略 |
| `page_adapter` | `page_adapter: {hosts: [...], entry}` | hosts 非空且去重；只读提取规则运行于隔离世界，不得借此获得页面写入权 |
| `surface_renderer` | `surface_renderer: {types: [...], entry}` | types 为非空、去重的 Surface 类型集合；remote 仅保留契约 |
| `ui_slot` | `ui_slots: [{anchor, entry}, ...]` | 非空；anchor 仅限下面 6 个固定壳锚点 |
| `workflow_pack` | `workflow_pack: {workflows: [{id, entry}, ...]}` | 非空且 id 唯一；声明式工作流，由后续 WorkflowKernel 执行 |
| `schema_pack` | `schema_pack: {schemas: [{type, schema}, ...]}` | 非空且 type 唯一；schema 为 JSON Schema 对象，具体实体由后续 ContextBus 二次验证 |
| `network_provider` | `network_provider: {endpoint?, entry?}` | 安全 HTTP endpoint 与沙箱 entry 恰好一个；代理秘密必须走受保护引用 |
| `env_runtime` | `env_runtime: {endpoint?, entry?}` | 安全 HTTP endpoint 与沙箱 entry 恰好一个；运行时能力、L3 协商留待后续 RFC |

固定壳锚点仅有：`rail_panel`、`toolbar_badge`、`context_menu`、`record_action`、`workspace_widget`、`detached_window`。外部 UI 强制沙箱 iframe/视图、严格 CSP、白名单 postMessage 与模块来源绑定。

`entry` 使用 `sandbox://` 后的包内相对路径，例如 `sandbox://ui/panel.html`。各段以字母、数字、`_` 或 `-` 开始，后续可含 `.`；拒绝空段、`..`、绝对路径、反斜杠、百分号编码、查询、片段、控制字符、http/javascript 或其他协议。宿主装载时还必须核验真实文件路径仍位于包根内，拒绝符号链接逃逸。

安全 URL 仅允许 `https://`，或原始 authority 为 `localhost`、`127.0.0.1`、`[::1]`（可带合法端口）的 `http://`。拒绝 username/password（包括空 userinfo）、控制字符及其百分号编码、反斜杠和首尾空白；非规范 loopback 数字写法不放行。该语法检查不代替连接时的 DNS/重定向/网络权限检查；本阶段不发起连接。

`permissions` 必须存在，字段缺省按最小权限补齐：

| 字段 | 类型 / 默认值 | 语义 |
| --- | --- | --- |
| `profile_scope` | `explicit` / `active` / `all`，默认 `explicit` | explicit 需调用时提供 profile_id，active 在执行时解析活动身份，all 仍受策略限制 |
| `hosts` | 去重主机名数组，默认 `[]` | 小写 hostname（可用 `*.example.com`）或 `[::1]`，不接受 URL、路径、userinfo |
| `records_read`, `records_write` | 去重类型数组，默认 `[]` | 完整记录类型或 `*`；空列表表示无授权，通配申请也需宿主审批 |
| `max_risk_tier` | 风险枚举，默认 `read` | 模块可申请的最高风险，不能越过人工/客户端/身份策略 |
| `secrets` | 去重引用 ID 数组，默认 `[]` | 只放密钥引用，禁止把明文秘密写入清单 |
| `external_tool_exposure` | `gateway` / `promoted`，默认 `gateway` | 暴露意向；promoted 仍须用户在 UI 主动提升 |
| `node_host` | boolean，默认 `false` | external_mcp/community_local 强制为 false，受信清单声明 true 也不自动获权 |

信任等级：`core_builtin`（随底座审计）、`official_verified`（官方已验证签名）、`external_mcp`（外部 MCP，零本地代码）、`community_local`（远期社区沙箱资源，无本地 Node 权限）。等级由宿主验证，不能由导入者任意自封。

关键 JSON Schema 片段（Draft 2020-12；完整交叉字段校验以 Zod 为准）：

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "required": ["schema_version", "id", "name", "version", "trust_tier", "kinds", "permissions"],
  "properties": {
    "schema_version": {"const": "vamoon.module.v1"},
    "id": {"type": "string", "pattern": "^[a-z][a-z0-9-]{1,49}$"},
    "kinds": {"type": "array", "minItems": 1, "uniqueItems": true, "items": {"enum": ["mcp_service", "page_adapter", "surface_renderer", "ui_slot", "workflow_pack", "schema_pack", "network_provider", "env_runtime"]}}
  }
}
```

## 3. vamoon-pack.json：vamoon.pack.v1

组合发行包只编排 modules（bundles）、默认 Profile 模板、默认舞台布局与工作流，不增加权限。必填 `schema_version`、`id`、`name`、`version`、`modules`；id/name/version 规则同模块。modules 非空且 ID 唯一，元素为模块 ID 字符串，或 `{id, version?}` 精确版本引用。

```json
{
  "schema_version": "vamoon.pack.v1",
  "id": "notes-pack",
  "name": "Notes Workspace",
  "version": "1.0.0",
  "modules": [{"id": "mod-notes", "version": "1.0.0"}],
  "profile_templates": [{"id": "default", "name": "Workspace", "kind": "personal", "meta": {}}],
  "default_layout": {"mode": "single", "surfaces": [{"id": "notes", "type": "app", "profile_id": "default", "source_module": "mod-notes"}]},
  "default_workflows": [{"module_id": "mod-notes", "workflow_id": "daily-review"}]
}
```

可选 `profile_templates[]` 由唯一 id、name、kind 与可选 plain object `meta` 组成，不携带登录态/秘密。`default_layout` 的 mode 仅允许 `single | split-h | split-v | grid | overview`；可选 surfaces[] 使用唯一 id、type、profile_id、source_module。`default_workflows[]` 使用 module_id、workflow_id；工作流与 Surface 引用的模块必须在 modules 中。模板和工作流引用在实际装配时由宿主解析，不在 Phase 0 创建资源。

通用引用 ID（记录、身份、工作流、Surface、秘密引用）匹配 `^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$`；模块引用遵循更严格的模块 ID 规则。

## 4. ContextBus：va.record.v1

通用信封固定为 `{envelope, id, type, profile_id, source_module, created_at, updated_at, refs?, data}`，不把领域属性提升为顶层字段。时间为含 Z 或时区偏移的 ISO 8601，updated_at 不早于 created_at；refs 是去重记录 ID 数组；data 必须为 plain object，拒绝数组、null、日期/类实例。实际实体须再通过对应 schema_pack 校验。

```json
{
  "envelope": "va.record.v1",
  "id": "record-001",
  "type": "core.message.v1",
  "profile_id": "default",
  "source_module": "mod-notes",
  "created_at": "2026-12-07T12:00:00Z",
  "updated_at": "2026-12-07T12:00:00Z",
  "refs": [],
  "data": {"text": "Review ready"}
}
```

关键 JSON Schema 片段：

```json
{
  "type": "object",
  "required": ["envelope", "id", "type", "profile_id", "source_module", "created_at", "updated_at", "data"],
  "properties": {
    "envelope": {"const": "va.record.v1"},
    "type": {"type": "string", "pattern": "^[a-z][a-z0-9_-]{1,31}\\.[a-z][a-z0-9_-]{1,47}\\.v[1-9]\\d*$"},
    "data": {"type": "object"}
  }
}
```

4 个核心类型：`core.page_extract.v1`（页面提取）、`core.message.v1`（消息）、`core.file.v1`（文件引用）、`core.monitor_event.v1`（监测事件）。上层可注册相同命名规则的新类型，底座不理解其 data。每次读写必须核验 profile_id、source_module 与 records_read/write，不能借 refs 跨身份读数据。

## 5. Surface 与原生绘制

Surface 描述至少含 `id`、`type`、`profile_id`、`source_module` 与运行态；type 仅为 `web`（真实网页）、`app`（沙箱微应用）、`viewer`（资源查看器）、`workflow`（工作流画布）、`remote`（远端流媒体，保留且未实现）。未知类型返回 `SURFACE_TYPE_UNSUPPORTED`；remote 在运行时未实现时同样明确拒绝。生命周期为 open/update/layout/wait_input/close；所有回传事件校验 Surface 与模块来源，弹窗继承身份。

Electron WebContentsView 是原生视图，主窗口 DOM 的 z-index 无法覆盖。冻结三层无遮挡原则：

1. 页面内 HUD 使用 CDP Overlay 或隔离世界、pointer-events:none 的 Shadow DOM；不进入 snapshot、不拦截真实点击。
2. 常态急停、审批队列、时间轴和模块面板位于 top/rail/right/bottom 显式划出的矩形，与舞台原生视图不重叠。
3. 必须覆盖舞台的确认/命令面板由置顶独立 WebContentsView 承载，使用视图树排序；后续实现非阻塞审批。

## 6. 风险、工具暴露与动态目录

风险顺序固定 `read < draft < commit < irreversible`：read 只读；draft 生成/修改可审阅草稿；commit 提交外部状态变更；irreversible 表示不可逆或高代价动作。风险声明不代替授权；后续策略按 Profile × Client × Origin × Module 核验上限，写操作仍须租约、request_id、回执与不确定结果核对。

外部 Agent 默认 `gateway`：仅提供 `browser_module_list` / `browser_module_call` 两个元工具。用户可在 UI 将高频工具提升为 `promoted` 顶层名 `mod_<id>_<tool>`；宿主以模块 ID 与工具名的确定性转义/冲突检查生成名称，卸载时撤销。两种模式走同一权限与回执链。Phase 0 只冻结约定，保留当前 40 个 OSS 工具名与目录内容。

动态注册表：`getToolRegistry()` 返回只读容器快照 `{version, definitions, schemas}`；definitions 保持旧四元组格式，schemas 为严格参数校验 Map。同版本返回相同引用。模块变更后调用 `invalidateToolRegistry(reason)`，版本递增、清缓存、构造新快照并通知 `onToolsChanged(listener)`；返回的函数退订，单个监听器异常不影响其他监听器。旧快照不随热变更变化。Zod schema 实例沿用只读使用约定。

本地 `/mcp` 与 `/rpc`、内部远端 RPC、公共云中继每次请求读取最新目录；无 getToolRegistry 的旧引擎按 toolDefinitions 即时回退。认证 WSS 连接复用现有 `{type:"hello", version, mode, tools}` 同步目录，断开/关闭时退订、重连时重新订阅并发完整目录；不新增远端协议消息类型。增删后无需重启 HTTP 服务；新工具进入 list/call，已卸载工具报 `UNKNOWN_TOOL`。既有工具保留，因而目录不为空。

## 7. 统一错误契约

错误为 `{code, message, ...安全详情}`，不携带密钥、认证串或原始敏感内容。

| code | 含义 |
| --- | --- |
| `PROXY_FAIL_CLOSED` | 代理不可用，阻断外联，禁止直连回退 |
| `PROFILE_NOT_FOUND` | 指定身份不存在 |
| `POLICY_APPROVAL_REQUIRED` | 等待人工审批 |
| `POLICY_DENIED` | 策略拒绝 |
| `HUMAN_VERIFICATION_REQUIRED` | 等待人在可见窗口完成验证 |
| `MODULE_PERMISSION_DENIED` | 模块权限不足 |
| `RECORD_SCHEMA_INVALID` | 信封或记录结构不合法 |
| `SURFACE_NOT_FOUND` | 窗口表面不存在 |
| `SURFACE_TYPE_UNSUPPORTED` | 类型未知或运行时尚不支持 |

校验辅助码为 `MODULE_MANIFEST_INVALID`、`PACK_MANIFEST_INVALID`；与旧执行面 `UNKNOWN_TOOL` 保持兼容。`validateModuleManifest/validatePackManifest/validateRecordEnvelope` 返回 `{ok:true,value}` 或 `{ok:false,error,issues}`；对应 parse 函数返回规范化对象，失败抛出带 code 与 issues 的 Error。issues 用于本地诊断，跨信任边界输出前须脱敏。

## 8. 演进与回归门禁

`tests/kernel-boundary.js` 目前只纳管新增 `src/module-schema.js`；Phase 1–4 的通用底座完成解耦后再逐文件纳管，不能把旧文件的既有业务耦合误报成已消除。协议版本与应用版本独立；当前不升应用版本，不改变登录态、网络、邮箱、标签关闭选择、现有审批与回执语义。

OSS 保留完整可视化底座、协议 v1、本地多 Profile 与自带代理；云同步、团队 RBAC、托管 IP、云主机 L3 与专有服务归 Pro。此处记录架构边界，现有发行许可证不在本阶段变更。所有测试用临时目录/loopback 端口，不触碰用户运行中的浏览器；OSS 仅本地验证，不推送、不打远端 tag。
