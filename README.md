# Usage Monitor

托盘里的编程 Agent 用量监控：额度、Token、费用、模型、项目，多台电脑同步。支持 macOS 和 Windows。

由 [Herdr 版 Usage Monitor](https://github.com/coosso/coosso-herdr/tree/main/mods/usage-monitor) 改成的独立应用，不需要安装 Herdr。

## 功能

- **菜单栏：** 直接显示“今天 / 全部”的 Token 用量，也可以改成最紧张的额度、今天的 Token、费用或只显示图标。Windows 上是托盘图标，数字在提示里。
- **面板：** 点一下菜单栏，面板在正下方弹出，分“额度”和“统计”两个标签。点额度里的账户，展开看订阅时长、累计和峰值用量，或切换 Antigravity 账号。
- **主窗口：** 一个可以上下滑动的长页面，依次是下面几块。左侧导航跟着滑动位置走，点击直接跳到那一块。
- **概览：** 总量、费用、连续使用天数，Token 构成和设备分布，全年活动图，点一天查看当天构成。
- **额度：** Claude Code、Codex、Antigravity 的 5 小时和每周额度，每周用在了哪些模型和思考程度上，用满一周大约能用多少。另有 DeepSeek、OpenRouter 余额和 MiniMax、智谱、Kimi 的编程套餐。
- **模型、Agent、项目：** 趋势、排行、首 Token 时间、输出速度、最近会话，可以互相跳转。
- **同步：** 填一个 WebDAV 文件夹，几台电脑就能看到合在一起的用量。
- **导出：** 一个包含全部图表的网页文件，离线可看，不含账号。

记录的 Agent：Claude Code、Codex、Antigravity、OpenCode、Pi、Copilot CLI、DSH、Alma，以及 CC Switch 的历史数据。

## 安装

到 [Releases](https://github.com/coosso/usage-monitor/releases/latest) 下载安装包：macOS 需要 13.5 或更新的系统和 Apple 芯片，Windows 需要 64 位。也可以自己构建（见下）。安装包没有签名：

- **macOS：** 第一次打开会被拦下，到“系统设置 → 隐私与安全性”里点“仍要打开”。
- **Windows：** SmartScreen 提示时选“更多信息 → 仍要运行”。如果开启了智能应用控制，未签名的应用无法运行。

## 数据

- 用量只来自本机的 Agent 日志，记在 `~/.config/herdr-app/data/usage-monitor`。装有 Herdr 版时两边共用同一份账本，可以同时运行。
- 读取额度时，会运行本机的 `claude`、`codex`、`agy` 命令，或带着你填的密钥访问对应的提供商。
- 只有设置了 WebDAV 同步才会上传，上传的是每次请求的用量记录，其中有项目路径，没有对话内容。
- WebDAV 密码和 API 密钥只写入本机的文件，权限为仅自己可读。

## 开发

需要 Node 24 和 Rust。

```sh
npm install
npm run dev       # 在浏览器里调试界面，使用虚构数据
npm test
npm run app       # 运行应用
npm run build     # 生成安装包，在 src-tauri/target/release/bundle/
```

在 macOS 上，`npm run build` 会请求控制“访达”来排版磁盘映像。用 `CI=true npm run build` 可以跳过。

设计说明见 [docs/design.md](docs/design.md)。推送到 GitHub 后，Actions 会在两个系统上测试并生成安装包。

发布新版本：把 `package.json` 和 `src-tauri/Cargo.toml` 里的版本号改好并推送，再推送同号的标签（如 `v0.1.0`）。测试和打包都通过后，会自动建好 Release。

## 许可

MIT，见 [LICENSE](LICENSE)。包含来自 herdr-insights 和 herdr-usage-limits 的代码。
