# Usage Monitor 设计

一个轻量的托盘应用，记录 Claude Code、Codex、Antigravity 等编程 Agent 的额度、Token 和费用，支持 macOS 与 Windows，不依赖 Herdr。

## 目标

- 保留 Herdr 版 Usage Monitor 的核心功能：额度、套餐分析、概览、模型、Agent、项目、WebDAV 同步、导出。
- 平时几乎不占资源：没有窗口时只留一个托盘进程。
- 与 Herdr 版共用同一份账本和同步格式，数字一致，可以同时运行。

实测（Apple Silicon）：安装包 36 MB，安装后 98 MB；没有窗口时占用约 12 MB；没有变化时读取一次 0.11 秒。

不做：Herdr 状态栏、会话用量、通过 Herdr 采集远程机器、自动更新、系统通知。

## 组成

| 目录 | 内容 |
| --- | --- |
| `src-tauri/` | 外壳：托盘、窗口、定时、启动引擎。不含业务逻辑 |
| `engine/` | Node 引擎。`worker.mjs <任务>` 每次一个进程，选项走 stdin，结果走 stdout |
| `ui/` | 界面，原生 ES 模块，没有框架和打包器 |

考虑过的其他方案：Electron 不够轻；全部用 Rust 重写要改写约 1.2 万行账本与同步代码，还要一直和 Herdr 版保持一致。

## 数据流

1. 外壳每 5 分钟运行一次 `tick`：读取新日志、按需读额度、到时间就同步，返回托盘文字。
2. 打开窗口时，界面先显示 `cached-view`（上一次的结果），再请求 `view`。
3. `view` 带上界面已有的 `stamp`。没有变化时只返回时间，不重新计算。

## 约定

- **数据目录**：始终是 `~/.config/herdr-app/data/usage-monitor`，没装 Herdr 也一样。同一台电脑若有两份账本，会在同步时被当成两台电脑，用量翻倍。可用 `USAGE_MONITOR_DATA` 改到别处。
- **引擎目录结构与 Herdr 版一致**（`ledger/`、`stats/`、`limits/`、`shared/`），方便两边互相移植修复。独立版自己的代码在 `engine/app/`。
- **密钥**：WebDAV 密码和 API 密钥只写入各自的文件，权限 600，不会返回给界面。
