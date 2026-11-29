# dsh-link-peek — hover to open

Hover a link or a file path in DeepSeek Harness chat and a small pill appears next to it:

| Hovered | Pill | Behaviour |
|---|---|---|
| `https://…` | **Browser** | Opens in the system default browser (the option DSH's `linkOpening` does not have) |
| File or directory path | **Open** / **Reveal** | Open → default associated app; Reveal → selected in Explorer |
| Executable (exe/cmd/bat/ps1/lnk/msi…) | **Open** → **Run?** | Asks for confirmation first by default |

Left-click behaviour is untouched: clicking a link still uses DSH's own preview/sidebar. The pill is only for "hand this to the real program".

> 中文说明：[README.md](README.md)

## Install

Requires DSH desktop **0.2.2-rc.5+** on Windows. Restart DSH afterwards.

**A. From GitHub** — in the Plugins page, *Add plugin*:

```
github:liudu114514/dsh-link-peek
```

**B. From a local checkout** — clone and pick the directory:

```bash
git clone https://github.com/liudu114514/dsh-link-peek.git
```

**C. `link:` style**:

```bash
cd ~/.dsh/profiles/desktop
pnpm add link:C:/path/to/dsh-link-peek
```

then add the package name to `dsh.profile.bundles`.

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `confirmExec` | `true` | Executables return a confirmation first; set `false` to run them on one click |

The risk behind that default is real: path text may come from model output, and a single prompt injection could turn one click into "run any program". That is why the confirmation is on by default; turn it off if you prefer speed.

## Security

1. Executable extensions (`exe / cmd / bat / com / ps1 / psm1 / vbs / vbe / js / jse / wsf / wsh / msi / msp / lnk / scr / hta / reg / cpl / jar`) return `needConfirm` on the first request.
2. Only `http` / `https` URLs pass; `file:`, `javascript:`, `data:` and custom schemes are rejected.
3. A target must exist on disk before the shell sees it. Relative paths resolve against the workspace directories from `$DSH_HOME/storages/workspace.json`, then the home directory.
4. Requests run behind a fail-closed fence: non-loopback hosts, `Sec-Fetch-Site: cross-site`, and cross-origin requests get 403; the host's `connection.requestRejection` is consulted too.

## Implementation notes

- The pill must be attached to `document.body`; `documentElement` does not reliably render in the desktop shell.
- File references are rendered as `<button>` whose **tooltip `title` holds the real path**; the text is only the file name. Reading text alone never finds file links.
- Local files open through `explorer.exe`; `rundll32 url.dll,FileProtocolHandler` fails silently for local paths.
- Success still needs visible feedback, otherwise a vanishing pill is indistinguishable from "nothing happened".
- `lib/client.js` is served with mtime caching (hard-refresh to pick it up); `lib/index.js` needs a restart.

## Limitations

- Only text with an extension or a path separator is recognised. A bare `film.py` cannot be resolved to a directory and shows no pill.
- Recognition depends on DSH's current rendering (`<a href>` for links, `<button title>` for files). If that changes, the pill silently stops appearing.
- Open uses ShellExecute semantics: `.cmd` opens a console, `.exe` runs, unknown types show "choose an app".
- Directories support Open and Reveal only.
- **Windows only**: the launcher relies on `explorer.exe` / `rundll32.exe`; elsewhere the plugin logs one line and does not mount.

## Log

`%DSH_HOME%\link-peek.log`, version-stamped lines such as `lp5:boot`, `lp5:hit`, `lp5:miss`, `lp5:placed`, `act open ext=cmd started=true`. Start here when hovering "does nothing".

## Self-test

```bash
npm test
```

Covers markdown unwrapping, `#L24-L30` stripping, drive letters, relative resolution, traversal rejection, the executable set, and both `confirmExec` modes. Touches no network and opens no files.

## License

MIT.
