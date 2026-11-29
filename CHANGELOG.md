# Changelog

## 1.0.0 — 2026-11-28

首个公开发布版。

- 悬停聊天里的 URL 或文件路径，浮出「打开 / 定位」胶囊；URL 交给默认浏览器，文件交给系统默认程序，目录开资源管理器。
- 执行类扩展名默认先要一次确认（`confirmExec: true`），可改 `false` 一键直开。
- 相对路径按 workspace 列表解析，目标必须真实存在才交给 shell。
- 路由套 fail-closed 信任栅栏：非回环 Host、跨站标记、跨源请求一律 403。
- 非 Windows 平台安静跳过，不注册任何路由。
- 增加 `locale/en.json`、`locale/zh.json` 与原创图标，插件页可直接显示标题与说明。
- MIT 许可，公开分发。
