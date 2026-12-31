菜单栏（Windows 上是托盘）里的编程 Agent 用量监控：额度、Token、费用、模型、项目，多台电脑同步。

## 下载

| 系统 | 文件 |
| --- | --- |
| macOS 13.5 或更新，Apple 芯片 | `usage-monitor-*-macos-arm64.dmg` |
| Windows，64 位 | `usage-monitor-*-windows-x64-setup.exe` |

## 第一次打开

安装包没有签名，系统会提醒：

- **macOS：** 打开被拦下后，到“系统设置 → 隐私与安全性”里点“仍要打开”。
- **Windows：** SmartScreen 提示时选“更多信息 → 仍要运行”。如果开启了智能应用控制，未签名的应用无法运行。

用量只从本机的 Agent 日志读取，只有设置了 WebDAV 同步才会上传。
