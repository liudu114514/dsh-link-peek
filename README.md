# dsh-link-peek — 悬停快开

聊天区里的蓝色链接和文件路径，鼠标停一下就浮出小胶囊：

| 悬停对象 | 胶囊按钮 | 行为 |
|---|---|---|
| `https://…` | **浏览器打开** | 交给系统默认浏览器（补上 DSH `linkOpening` 缺的那一档） |
| 文件 / 目录路径 | **打开** / **定位** | 打开＝系统默认关联程序；定位＝资源管理器里选中 |
| 执行类文件（exe/cmd/bat/ps1/lnk/msi…） | **打开** → **运行？** | 默认先要一次确认，再点才运行 |

不改左键原来的行为：点链接还是 DSH 的预览/侧栏，想「直接用系统程序打开」时才走悬停胶囊。

> English: [README.en.md](README.en.md)

## 安装

要求：DSH 桌面端 **0.2.2-rc.5 或更新**（Windows）。装完重启 DSH。

**A. 一条命令（GitHub 直装）**——插件页「添加插件」里填：

```
github:liudu114514/dsh-link-peek
```

**B. 本地目录**——clone 后在「添加插件」里选目录：

```bash
git clone https://github.com/liudu114514/dsh-link-peek.git
```

**C. `link:` 方式**：

```bash
cd ~/.dsh/profiles/desktop
pnpm add link:C:/path/to/dsh-link-peek
```

再把包名加进 `dsh.profile.bundles`。

## 配置

`cordis.patch.yml` 的 `config`（改完重启）：

| 键 | 默认 | 说明 |
|---|---|---|
| `confirmExec` | `true` | 执行类扩展名第一次只回确认，再点才运行。改成 `false` 即一键直开 |

直开状态下的真实风险要讲清楚：路径文本可能来自模型输出，一次提示注入就能把「点一下」变成「执行任意程序」。默认设成要确认就是这个原因；想要丝滑就自己关掉。

## 安全策略

1. **执行类默认要确认**：`exe / cmd / bat / com / ps1 / psm1 / vbs / vbe / js / jse / wsf / wsh / msi / msp / lnk / scr / hta / reg / cpl / jar` 第一次只返回 `needConfirm`，胶囊变成「运行？」，再点才启动。
2. **URL 只放行 http/https**。`file:` / `javascript:` / `data:` / 自定义协议一律拒。
3. **目标必须在本机真实存在**才交给 shell；相对路径按 workspace 目录解析（读 `$DSH_HOME/storages/workspace.json`），再退到用户主目录。
4. **信任栅栏**：非回环 Host、`Sec-Fetch-Site: cross-site`、Origin 与 Host 不同源一律 403；宿主 `connection.requestRejection` 可用时再委托它判一次，它抛异常按拒绝处理（fail-closed）。

## 实现要点（踩过的坑）

- 浮层必须挂 `document.body`。挂 `documentElement` 在桌面壳的层级结构下不一定画得出来。
- DSH 把文件引用渲染成 `<button>`，**真实路径在 `title` 属性**里（非图片文件才有），按钮文字只是文件名。只读文本会永远认不出文件链接。
- 打开本地文件走 `explorer.exe`；`rundll32 url.dll,FileProtocolHandler` 对本地文件经常静默失败。
- 成功也要给一次可见反馈（「已打开 xxx」），否则胶囊一消失，用户分不清「已打开」和「没反应」。
- 浏览器端脚本按 mtime 缓存：改 `lib/client.js` 后硬刷新页面即生效；改 `lib/index.js` 必须重启。

## 已知限制

- 只有**带扩展名或带路径分隔符**的文本才被识别成文件。光秃秃的 `film.py`（没有 `/` 或 `\`）不弹胶囊——无法确定它在哪个目录。
- 识别依赖 DSH 当前的渲染方式（链接写成 `<a href>`、文件写成带 `title` 的 `<button>`）。DSH 改了结构，识别会失效——不会报错，只是不弹。
- 「打开」走 ShellExecute 语义：`.cmd` 会开控制台、`.exe` 会直接跑、没有关联程序的类型会弹「选择应用」。
- 目录只支持「打开」（开资源管理器）和「定位」。
- **Windows only**：打开动作依赖 `explorer.exe` / `rundll32.exe`，其它平台上插件打印一行提示后跳过挂载。

## 日志

`%DSH_HOME%\link-peek.log`，一行一条、带版本戳（如 `lp5:hit`）。排查「悬停没反应」时先看它：

- `lp5:boot` — 浏览器端脚本起来了
- `lp5:hit file C:\…\a.txt` — 识别到了
- `lp5:miss BUTTON href= title=…` — 悬停在像链接的东西上但没认出来
- `lp5:placed …` — 浮层定位信息（含 `topEl`、视口尺寸，用来看是不是被遮挡）
- `act open ext=cmd started=true …` — 动作真的执行了

## 自检

```bash
npm test          # 等价于 node test/resolve.test.mjs
```

覆盖 markdown 包裹剥离、`#L24-L30` 行号剥离、盘符不被误剥、相对路径解析、越权穿越不落地、执行类扩展名集合、`confirmExec` 两种取值下的确认语义。不碰网络，不打开任何文件。

## 卸载

插件页里停用并移除 `dsh-link-peek`，聊天区行为回到原样。插件不写状态文件，日志可留可删。

## 许可

MIT。
