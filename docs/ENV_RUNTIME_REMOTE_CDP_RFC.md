# RFC: EnvironmentRuntime v1 的 L3 远端隔离扩展

状态：设计提案，2026-12-08。Phase 4 交付协议设计与本地工作流、代理池和网页巡检；本 RFC **不代表远端运行时已经实现、部署或通过验收**。当前发布版本仍为 1.2.1，Profile 的实际 runtime_id 仍为 local-electron。

## 目标与边界

复用 VaMoon 的 Profile、PolicyEngine、ReceiptStore、WorkflowKernel 与 Surface 协议，在独立云主机或受限容器中运行标准 Chromium，将远端画面映射为 `remote` Surface。底座只处理会话、画面、输入、授权、环境健康与审计。云资源供应、团队权限、托管网络和收费归对应扩展，不进入领域无关内核。

L3 的含义是更强的进程、文件系统、网络出口与宿主资源隔离；容器不等同于独立主机。需要强租户边界的部署优先使用一 Profile 一 VM/VPS，容器方案须明确共享内核的剩余风险。不得承诺“不可检测”、绕过认证或自动解决人机验证。

## 契约与能力协商

通过 `env_runtime` 模块注册运行时适配器。后续实现时，Profile schema 以兼容迁移扩展 `local-electron | remote-cdp`，只保存引用和能力摘要。现有 local-electron 行为保持不变。

```typescript
interface EnvironmentRuntimeV1 {
  id: string;
  capabilities(): {
    protocol: 'env.runtime.v1'; runtime_build: string;
    isolation: 'process' | 'container' | 'vm';
    cdp_schema_hash: string; streams: ('jpeg-wss' | 'webrtc')[];
  };
  ensureProfile(profile, context): Promise<SessionDescriptor>;
  checkEgress(profileId, options): Promise<EgressResult>;
  openSurface({profileId, placement, title}): Promise<RemoteSurface>;
  getSnapshot({profileId, surfaceId, epoch}): Promise<Snapshot>;
  dispatchInput({profileId, surfaceId, leaseId, epoch, seq,
                 viewportRevision, requestId, event}): Promise<Receipt>;
  takeOver({profileId, surfaceId, expectedEpoch}): Promise<Lease>;
  handBack({profileId, surfaceId, humanLeaseId}): Promise<Snapshot>;
  pause(profileId, reason): Promise<void>;
  reconnect(profileId, resumeTokenRef): Promise<SessionDescriptor>;
  dispose(profileId): Promise<void>;
}
```

SessionDescriptor 仅含 opaque session_id、Profile 绑定、能力、健康状态、租约期限与受控流地址引用。不得返回裸 CDP WebSocket、云主机管理员凭据、浏览器用户目录或 Cookie。配置、版本和能力指纹应纳入授权快照与工作流输入哈希。

CDP 是高权限、随浏览器版本变化的接口。因此服务端固定浏览器版本，握手时校验实际协议 schema，能力不匹配时拒绝写入；客户端不依赖任意公开端口上的协议恰好兼容。[CDP 官方范围与兼容性说明](https://chromedevtools.github.io/devtools-protocol/)

## 部署与数据流

```text
Agent / 本机用户
    -> VaMoon PolicyEngine + Profile 租约 + Workflow checkpoint
    -> 经鉴权的 Runtime Gateway（mTLS / OAuth）
    -> 单 Profile Worker（独立 VM 或受限容器）
    -> 仅 Worker 内可达的 Chromium CDP

Worker 画面 -> 有界流通道 -> remote Surface
用户键鼠 -> epoch/seq/viewport 校验 -> Worker 输入适配器
```

Chromium 调试端口只绑定 Worker 回环地址或私有管道，不直接暴露公网；Gateway 不提供任意 CDP 方法透传。首版仅开放协议声明的导航、快照与确定性输入方法。Worker 使用非 root 用户、只读基础镜像、受限挂载、资源配额、独立数据卷与默认拒绝的网络策略。浏览器沙箱不可因容器运行而关闭。

VPS 与容器实现共用契约，运行时明确报告 isolation 级别。每个 Profile 的用户目录、进程与出口凭据互不共享。供应商自动换机、换 IP、换区域均属于环境变更，应停写并重新执行出口检查和策略审批。

## 画面流与输入协议

首版建议 `jpeg-wss`：Worker 将帧编码后通过经过鉴权的 WSS 通道发送；每帧携带 surface_id、Profile、epoch、frame_seq、viewport_revision、尺寸、DPR 与单调时间。最多保留 2 个未确认帧，拥塞时丢弃旧帧，避免累计延迟。10–15 FPS、交互到显示低于 250 ms 是待实测的工程目标，不是本轮性能结论。

可使用 CDP `Page.startScreencast` / `screencastFrame` / `screencastFrameAck` 做基线适配，但须检查目标版本是否提供相应能力。未来可用 WebRTC 视频流减少延迟，信令与媒体授权仍绑定同一会话；这不放宽本地网页或外部配件的网络/媒体权限。[Page 域协议](https://chromedevtools.github.io/devtools-protocol/tot/Page/)

输入只接受固定事件结构，禁止任意代码、系统命令或剪贴板文本转脚本。鼠标坐标以远端 CSS 像素计算，同时校验帧尺寸、viewport_revision 与 epoch；画面过期或窗口缩放时先获取新快照。保持按键与按钮顺序，失焦、接管、超时或断连时释放全部按下状态。鼠标移动可合并，点击、键入、上传与提交不可合并或自动重发。[Input 域协议](https://chromedevtools.github.io/devtools-protocol/tot/Input/)

remote Surface 仅解码和呈现画面，保持 contextIsolation、sandbox 和 nodeIntegration=false；不加载远端站点脚本到本机壳窗口。所有 IPC 校验确切 sender、frame、Profile、surface 和消息白名单。[Electron 安全建议](https://www.electronjs.org/docs/latest/tutorial/security/)

## Take Over / Hand Back

每个 Surface 只存在一个可写控制租约。用户点击 Take Over 时，服务端原子增加 epoch、撤销 Agent 租约并清空未分发输入，用户取得短期 human lease。已分发但结果不明的操作保留 unknown 回执，不能因接管而视作失败或重试。

Hand Back 必须来自当前 human lease，先释放输入状态、确认当前 URL/页面与出口健康，再生成新的快照、引用和 Agent 租约。旧 snapshot_id、点击引用、epoch 与 gate_hash 一律失效。交还控制不表示批准所有后续提交，也不替代工作流门禁。

遇到登录墙、OAuth 同意、2FA 或 CAPTCHA，工作流进入 verification_handoff；只提供真实远端画面供用户手动处理。恢复前再次识别页面状态，仍存在验证时继续停在门禁，不进行绕过或伪装。

## 鉴权与密钥

桌面至 Gateway、Gateway 至 Worker 使用 TLS；企业部署使用双向 mTLS 验证服务身份。OAuth Authorization Code + PKCE 绑定用户/设备身份，访问令牌短时有效，并限定 audience、tenant、Profile、surface、scope 与 expiry。敏感权限使用 mTLS 证书绑定令牌或等效 sender constraint，避免仅凭被窃取的 Bearer 字符串即可重放。证书校验失败不得通过“忽略 TLS 错误”降级。[RFC 8705](https://www.rfc-editor.org/rfc/rfc8705.html)、[OAuth 安全 BCP RFC 9700](https://www.rfc-editor.org/rfc/rfc9700.html)

桌面刷新令牌、证书私钥与代理密码仅由 SecretVault 保存，配置与 workflows.json 只持有引用。禁止令牌进入 URL、日志、诊断包、画面元数据或错误详情。刷新令牌采用轮换或 sender constraint，注销、设备撤销与 Profile 删除时撤销相关租约。Worker 数据卷加密，云端密钥由对应租户 KMS/密钥服务托管；不得把桌面全部凭据同步到 Worker。

上传/下载沿用受控 I/O：文件类型、大小、目录边界与执行后缀校验；远端文件通过短期、一次性授权传输，服务端文件路径不能直接成为本机打开路径。密码输入、密钥读取/复制和敏感页面沿用视觉时间轴跳过规则。

## 断连与 Fail-Closed

控制链路、媒体链路、认证、出口任一失效均停写。媒体中断也不能让 Agent 继续依据旧画面点击。建议控制心跳 2 秒、3 次失联撤销可写租约，具体阈值由后续实测确认。Worker 本地网络策略在 Gateway 不可达时仍阻断未验证出口，禁止自动回退到宿主直连。

客户端将当前 Profile 的 running 工作流改为 paused_user；已 claimed 且无法确认完成的回执改为 unknown 并挂 unknown 门禁。其他健康 Profile 继续运行。重连只恢复只读观察：重新鉴权、校验 worker/session/epoch、复核出口与页面、核对回执后，才允许人工恢复。不得自动重放提交、发送、付款或其他结果不明的操作。

## 为什么不维护 Chromium C++ fork

本阶段的需求可以由标准浏览器、隔离宿主、受控 CDP 与可替换运行时适配器承载。维护 fork 会把浏览器安全更新、跨平台构建、协议兼容和长期补丁合并变为产品自身责任，也不能单独保证身份或网络隔离。团队把工程投入放在可验证的权限、宿主隔离、恢复和交接协议；只有后续出现可复现且无法由上游能力满足的需求，再单独评审最小补丁方案。

不使用 preload Canvas/WebGL/Audio 噪声脚本冒充 L3。扩展报告真实运行时能力与限制，禁止把渲染参数一致性描述成完整硬件隔离。

## 实施与验收建议

1. 先实现本地受控 Worker 的协议契约测试，不接入真实业务账号；运行时模块通过现有 gateway 暴露，顶层工具默认保持 49 个。
2. 验证两 Profile 的目录、Cookie、存储、进程、代理凭据、出口与画面隔离；注入断网、证书失效、过期令牌、媒体停帧和 Worker 崩溃。
3. 验证用户接管优先级、旧 epoch/seq/viewport 输入拒绝、unknown 回执不重放、工作流 gate_hash 失效与重连只读状态。
4. 验证文件传输与画面隐私、日志和 Token 回显零泄露；通过容器逃逸/宿主权限专项审查后再开放企业容器模式。
5. 使用用户明确授权的测试账号开展小范围灰度，记录真实延迟、帧丢弃、恢复时间与资源费用。托管资源创建和收费操作另行确认。

回滚路径是禁用 remote-cdp 模块并保留暂停的 Profile 与回执；不得将远端会话静默映射为 local-electron 继续写入。
