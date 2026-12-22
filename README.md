# Loki

[English](README.en.md) | 简体中文

Loki 是 [DBX](https://github.com/t8y2/dbx)（开源数据库工作台）的插件。它让你在 DBX 里直接用 LogQL 查询、浏览和实时跟踪 [Grafana Loki](https://grafana.com/oss/loki/) 日志，不用另外部署 Grafana。对应需求：[t8y2/dbx#13126](https://github.com/t8y2/dbx/issues/13126)。

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

## 从一条错误日志追踪请求

在服务列表里选择 `orders`，展开库存预留超时的日志。先[查看同一日志流的前后记录](docs/screenshots/context.png)，再点击 [Trace ID](docs/screenshots/trace.png)，就能按时间查看网关、订单、库存和计费服务的关联日志。下图使用模拟订单数据。

![展开订单服务的错误日志，查看上下文和关联日志入口](docs/screenshots/entry.png)

## 功能

**连接**

- HTTP / HTTPS，支持反向代理路径前缀（如 `/loki-gateway`）。
- 多租户：按需填写 `X-Scope-OrgID`。
- 认证：无、Basic 认证或 Bearer Token；HTTPS 下可选跳过 TLS 证书校验。
- 支持 DBX 的 SSH / 代理隧道。配置了隧道但宿主没给出端点时直接报错，不会绕过隧道直连。

**浏览与查询**

- 在服务页搜索并点击服务，按当前时间范围单独查询该服务。插件优先使用 `service_name`，也会识别 `app`、`service` 和 `job` 等标签。可在下拉框中改选标签。替换未执行的查询前会提示确认。
- 点选标签值可将匹配条件加入 LogQL，悬停可排除该值。通过标签按钮收起或展开侧栏，拖动分隔线可调宽。工作台宽度不超过 980px 时改用抽屉。
- LogQL 编辑器：语法高亮，自动补全标签名、标签值、函数和解析器；`Shift+Enter` 或 `Ctrl/Cmd+Enter` 执行。
- 默认按级别着色并显示摘要。JSON 和 logfmt 日志会优先显示消息，纯文本及无法解析的日志保留原文。切换到原文可查看完整行及关键词高亮。
- 展开日志可查看格式化 JSON、搜索和复制字段或复制原文。字段筛选仅作用于已加载的行。标签旁的加减号会修改 LogQL 并重新查询。
- 通过历史面板命名和收藏查询。显示选项中可切换换行、标签和 UTC。

**从一条日志继续排查**

- 右键单击日志行，或展开后选择查看上下文，按原日志流查询该时间点之前和之后的日志。每个方向最多取 50 行，结果按时间正序排列，突出显示可唯一定位的原日志。
- 展开带有 `trace_id`、`traceId`、`request_id` 或 `requestId` 的日志，点击对应的关联日志按钮。在同一连接和租户内保留环境、集群、命名空间等范围标签，跨服务查找相同类型且值完全一致的标识。每个方向最多取 150 行候选记录。
- 两种查询默认查看前后各 5 分钟，可切换到 1 或 15 分钟。返回后原查询、筛选和滚动位置保持不变。查看实时日志时暂停滚动，后台继续接收日志。
- 服务需要传递相同标识。正文检索支持 JSON 和 logfmt 的顶层字段，以及普通文本中的键值对。仅在标签或结构化元数据中出现的标识按标签查询。混用不同存储方式、超过行数上限或服务端无法区分标签来源时，可能漏掉部分记录。

**日志量与实时跟踪**

- 日志量柱状图展示各时间段的匹配行数和峰值。点击柱子放大，点击返回上一级恢复上次的时间范围。点击日志量可折叠图表。
- 实时跟踪每 2 秒轮询一次，回看 10 秒并去重，最多保留 5,000 行。滚动离开最新记录、展开日志或点暂停滚动可固定画面，后台仍接收新日志。点回到最新可恢复跟随，点停止可结束轮询。

**指标查询**

- `rate`、`count_over_time`、`sum by` 等指标查询，返回带时间轴的折线图和序列表。

**AI**

- 「问 AI」：把当前日志样本发给 DBX 内置 AI 分析。
- 4 个只读 AI 工具：`loki_labels`、`loki_label_values`、`loki_query_logs`、`loki_query_metrics`。在 插件中心 → 已安装 → 内置 AI 工具 中开启后，Agent 模式下可以直接问「api 服务过去一小时为什么报错」。

界面支持中文和英文，跟随 DBX 的浅色 / 深色主题。

## 环境要求

- DBX 0.6.65 或更高版本。
- 可通过 HTTP API 访问的 Grafana Loki，或兼容 Loki API 的网关。已在 Loki 3.5.0 上验证。
- 发布产物覆盖 5 个平台：macOS（Apple Silicon / Intel）、Windows x64、Linux（x64 / arm64）。

## 安装

上架后，在 DBX 插件市场搜索 **Loki** 安装，安装的是经 DBX Store 签名的产物。

上架前想先试用：从 [Releases](https://github.com/seaways1015-afk/dbx-plugin-loki/releases) 下载对应平台的 `.dbxp`，在 DBX 插件中心开启「允许安装未签名开发包」后从本地安装。

## 配置连接

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| 连接名称 | 是 | 在 DBX 中显示的名称。 |
| 协议 | 是 | `http` 或 `https`。 |
| 主机 | 是 | 只填主机名或 IP，不含协议、端口和路径。 |
| 端口 | 是 | 默认 `3100`。 |
| 路径前缀 | 否 | Loki 位于反向代理之后时填写，如 `/loki-gateway`；默认 `/`。 |
| 租户 ID（X-Scope-OrgID） | 否 | 多租户 Loki 必填；单租户部署留空。 |
| 认证方式 | 是 | 无、Basic 认证或 Bearer Token。 |
| 用户名 / 密码 | Basic 时必填 | 选择 Basic 认证时显示。 |
| Bearer Token | Bearer 时必填 | 选择 Bearer Token 时显示。 |
| 跳过 TLS 证书校验 | 否 | 仅在协议为 `https` 时显示，自签名证书时使用。 |

保存后，双击左侧的 Loki 连接打开「Loki 日志查询」工作台。

## 安全

- 只调用 Loki 的只读 GET 接口：`labels`、`label/<name>/values`、`query`、`query_range`、`status/buildinfo`，不写入、不删除。
- 拒绝重定向；单次响应上限 16 MiB，返回给界面的结果上限 4 MiB，单行超过 16 KiB 会截断并标记。
- 密码和 Token 由 DBX 的密码 / Secret 字段保存，不会出现在日志、工作台上下文或 AI 上下文里。
- 只申请 `host.storage`（保存界面设置、查询历史和收藏）和 `host.ai`（问 AI 与 AI 工具）两项权限；不监听本地端口、不创建子进程、不写本地文件。

## 开发

前置条件：Node.js 22+、Go 1.22+、`@dbx-app/plugin-cli` 0.1.9。

```bash
npm install --global @dbx-app/plugin-cli@0.1.9
npm ci
npm test                         # 前端单元测试
go -C backend test -race ./...   # 后端单元测试（用 httptest 模拟 Loki）
npm run build                    # 构建 ui/index.html
```

- 只看界面（模拟数据，不需要 DBX 和 Loki）：运行 `npm run dev`，打开终端里显示的地址加 `/preview.html`。
- 联调：用 `docker run -d --name loki -p 3100:3100 grafana/loki:3.5.0` 启动本地 Loki，再运行 `dbx-plugin dev --path . --port 5190`，打开 `http://127.0.0.1:5190` 新建连接（主机 `127.0.0.1`，端口 `3100`）。开发宿主不支持按认证方式显示 / 隐藏字段，这一项需要在 DBX 桌面版里检查。
- 打包当前平台的未签名候选包：`npm run build && dbx-plugin package .`，产物在 `dist/`。

## 发布（维护者）

1. 发布 GitHub Release。`.github/workflows/plugin-release.yml` 会为 5 个平台构建未签名候选包和 `release-candidates.json`。
2. 向 [t8y2/dbx-store](https://github.com/t8y2/dbx-store) 提 PR，新增 `publishers/seaways1015-afk.json`（首次提交）和 `candidates/io.github.seaways1015-afk.loki.json`，格式见 dbx-store 的 CONTRIBUTING.md。
3. 维护者审核后签名并合并，插件即出现在 DBX 插件市场。

## 许可证

[Apache-2.0](LICENSE)，另见 [NOTICE](NOTICE)。Grafana Loki 是 Grafana Labs 的商标，本项目与 Grafana Labs 无关。
