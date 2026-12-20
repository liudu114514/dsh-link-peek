/**
 * dsh-link-peek —— 悬停快开
 *
 * 聊天区里的链接（http/https）和文件路径，鼠标停一下就在旁边浮出小按钮：
 *   · 打开 —— http(s) 交给系统默认浏览器；文件交给系统默认关联程序
 *   · 定位 —— 在资源管理器里选中该文件
 *
 * 安全策略：
 *   1. 执行类扩展名（exe/cmd/bat/ps1/lnk/msi…）默认**要一次确认**：第一次只回 needConfirm，
 *      带 confirm:true 再来才真跑。想直开就把 config.confirmExec 改成 false（一行开关）。
 *   2. URL 只放行 http/https；file:、javascript:、data:、自定义协议一律拒。
 *   3. 目标必须先在本机文件系统里证明存在，才交给 shell。
 *   4. 路由套信任栅栏：非回环 Host、跨站标记、Origin 与 Host 不同源、非本机写请求，全拒。
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const LOG = '[link-peek]'
const PREFIX = '/dsh-linkpeek'
const ASSET_PATH = PREFIX + '/asset.js'
const ACT_PATH = PREFIX + '/act'
const PING_PATH = PREFIX + '/ping'
const MAX_RAW = 4096

// 浏览器端自报通道：脚本活没活、认没认出来，都往这里留一行。
// 排查「悬停没反应」时看这个文件就能分清是「注入失败」还是「识别没命中」。
const LOG_FILE = path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'link-peek.log')

function trace(line) {
  try {
    // 超过 512KB 就清空，别让它无限长
    try {
      if (fs.statSync(LOG_FILE).size > 512 * 1024) fs.writeFileSync(LOG_FILE, '')
    } catch (err) { /* 文件还不存在 */ }
    fs.appendFileSync(LOG_FILE, new Date().toISOString() + ' ' + line + '\n')
  } catch (err) { /* 日志写不进去不影响功能 */ }
}


const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url))
const ASSET_CANDIDATES = [
  path.join(MODULE_DIR, 'client.js'),
  path.join(MODULE_DIR, '..', 'lib', 'client.js'),
]

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
}

/**
 * 是否要求二次确认。
 * 默认要确认（路径文本可能来自模型输出，一次提示注入就能把「点一下」变成「执行任意程序」）；
 * 想恢复一键直开，在 profile 的 cordis.patch.yml 里把 config.confirmExec 改成 false。
 */
export function shouldConfirm(ext, config) {
  if (config?.confirmExec === false) return false
  return EXEC_EXT.has(ext)
}

/** 会真的执行代码的扩展名：只用于打标，以及 confirmExec=true 时的拦截。 */
export const EXEC_EXT = new Set([
  'exe', 'cmd', 'bat', 'com', 'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse',
  'wsf', 'wsh', 'msi', 'msp', 'lnk', 'scr', 'hta', 'reg', 'cpl', 'jar',
])

// —— 桌面端注入行 ——
// 桌面壳的 index.html 从安装包静态 dist 直出，不经过 renderIndex/tapIndex，
// 唯一通道是 webserver/index-inject 的结构化行。且必须用**内联 script 行**：
// script-src 行在路由 404 时会 reject 掉 __DSH_BOOT_READY__，整个应用起不来。
const DESKTOP_ROW_TEXT =
  '(function(){try{var d=document.body||document.documentElement;if(!d)return;' +
  'var s=document.createElement("script");s.src="' + ASSET_PATH + '";' +
  's.onerror=function(){};d.appendChild(s)}catch(e){}})()'

/** 浏览器端脚本：按 mtime 缓存，改完硬刷新即生效。 */
let assetCache = { text: '', mtimeMs: -1 }
function loadAsset() {
  for (const p of ASSET_CANDIDATES) {
    try {
      const st = fs.statSync(p)
      if (assetCache.mtimeMs === st.mtimeMs && assetCache.text) return assetCache.text
      const text = fs.readFileSync(p, 'utf8')
      assetCache = { text, mtimeMs: st.mtimeMs }
      return text
    } catch (err) { /* 试下一个 */ }
  }
  return assetCache.text
}

// —— 信任栅栏（fail-closed）——
function isLoopbackHostname(raw) {
  const h = String(raw || '').toLowerCase().replace(/^\[/, '').replace(/\]$/, '')
  if (!h) return false
  if (h === 'localhost' || h.endsWith('.localhost')) return true
  if (h === '::1') return true
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h)
  if (!m) return false
  if (Number(m[1]) !== 127) return false
  return [m[2], m[3], m[4]].every((x) => Number(x) <= 255)
}

function selfRejection(req, fenceAvailable, trusted) {
  try {
    const headers = (req && req.headers) || {}
    let hostUrl = null
    try { hostUrl = new URL('http://' + String(headers.host || '')) } catch (err) { return 403 }
    const authority = hostUrl.host
    if (!isLoopbackHostname(hostUrl.hostname)) {
      const listed = trusted.some((e) => (e.indexOf(':') >= 0 ? e === authority.toLowerCase() : e === hostUrl.hostname.toLowerCase()))
      if (!listed && !fenceAvailable) return 403
    }
    const site = String(headers['sec-fetch-site'] || '').toLowerCase()
    if (site === 'cross-site') return 403
    const origin = headers.origin
    if (typeof origin === 'string' && origin && origin !== 'null') {
      let originUrl = null
      try { originUrl = new URL(origin) } catch (err) { return 403 }
      if (originUrl.host.toLowerCase() !== authority.toLowerCase()) return 403
    }
    return null
  } catch (err) { return 403 }
}

// —— 路径解析 ——

/** 去掉 markdown 包裹、行号后缀、尾标点，得到裸路径/URL 文本。 */
export function normalizeRaw(input) {
  let s = String(input == null ? '' : input).trim()
  if (!s || s.length > MAX_RAW) return ''
  if (/[\u0000-\u001f\u007f]/.test(s)) return ''
  s = s.replace(/^[<(\[`'"]+/, '').replace(/[>)\]`'"]+$/, '').trim()
  // Chromium/DSH renders Windows absolute links such as D:/x/y.md as /D:/x/y.md.
  // On Windows path.resolve('/D:/x') would otherwise produce D:\\D:\\x.
  s = s.replace(/^\/([A-Za-z]:[\\/])/, '$1')
  s = s.replace(/[，,。;；、]+$/, '').trim()
  s = s.replace(/#L\d+(?:-L?\d+)?$/i, '')
  s = s.replace(/:\d+(?::\d+)?$/, '')
  return s.trim()
}

const isUrl = (s) => /^https?:\/\//i.test(s)
const looksAbsolute = (s) => /^[A-Za-z]:[\\/]/.test(s) || /^\\\\/.test(s) || /^\//.test(s)

/** 相对路径的候选根：workspace 目录 → 用户主目录。 */
function resolveRoots() {
  const roots = []
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  try {
    const raw = fs.readFileSync(path.join(home, 'storages', 'workspace.json'), 'utf8')
    const table = JSON.parse(raw)?.tables?.workspaces || {}
    for (const key of Object.keys(table)) {
      const p = table[key]?.path
      if (typeof p === 'string' && p) roots.push(p)
    }
  } catch (err) { /* 没有 workspace 表就只靠主目录 */ }
  roots.push(os.homedir())
  return [...new Set(roots)]
}

function exists(p) {
  try { return fs.existsSync(p) } catch (err) { return false }
}

/** 把一条裸文本解析成存在的本地绝对路径；解析不到返回 null。 */
export function resolveLocal(raw) {
  const s = normalizeRaw(raw)
  if (!s || isUrl(s)) return null
  if (looksAbsolute(s)) {
    const abs = path.resolve(s)
    return exists(abs) ? abs : null
  }
  for (const root of resolveRoots()) {
    const p = path.resolve(root, s)
    if (exists(p)) return p
  }
  return null
}

export function extensionOf(p) {
  const m = /\.[A-Za-z0-9]+$/.exec(path.basename(p))
  return m === null ? '' : m[0].slice(1).toLowerCase()
}

// —— 启动外部程序 ——

/**
 * 打开本地文件/目录：交给 explorer.exe，走系统文件关联，目录就开资源管理器，.exe/.cmd 会执行。
 * 2026-11-26 从 rundll32 换过来——rundll32 的 url.dll,FileProtocolHandler 对本地文件经常静默失败。
 * 参数作为独立 argv 传递，不经过任何 shell，路径里的空格与特殊字符不会被解释。
 */
function shellOpenPath(target) {
  try {
    const child = spawn('explorer.exe', [target], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    })
    child.on('error', (err) => trace('spawn-error path ' + String((err && err.message) || err).slice(0, 120)))
    child.unref()
    return true
  } catch (err) {
    trace('spawn-throw path ' + String((err && err.message) || err).slice(0, 120))
    return false
  }
}

/** 打开网址：交给系统默认浏览器。 */
function shellOpenUrl(url) {
  try {
    const child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    child.on('error', (err) => trace('spawn-error url ' + String((err && err.message) || err).slice(0, 120)))
    child.unref()
    return true
  } catch (err) {
    trace('spawn-throw url ' + String((err && err.message) || err).slice(0, 120))
    return false
  }
}

/** 在资源管理器里选中该文件。 */
function shellReveal(target) {
  const child = spawn('explorer.exe', ['/select,' + target], {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  })
  child.on('error', () => {})
  child.unref()
}

// —— 请求体 ——

function readJsonBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > limit) {
        reject(new Error('body too large'))
        try { req.destroy() } catch (err) {}
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      if (size === 0) return resolve({})
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch (err) { reject(new Error('bad json')) }
    })
    req.on('error', reject)
  })
}

export default {
  name: 'link-peek',
  apply(root, config) {
    // 打开动作走 explorer.exe / rundll32.exe，只有 Windows 有；其它平台安静跳过。
    if (process.platform !== 'win32') {
      console.warn(LOG + ' 只支持 Windows，已跳过挂载（platform=' + process.platform + '）')
      return
    }

    // ① 注入行必须尽早在 apply() 里注册：桌面端的注入表是宿主启动时一次性收集的。
    const rowDisposers = []
    root.effect(() => () => {
      for (const d of rowDisposers) { try { d() } catch (err) {} }
    })
    rowDisposers.push(root.on('webserver/index-inject', (table) => {
      try {
        if (!Array.isArray(table)) return
        for (const row of table) {
          if (!row) continue
          if (row.kind === 'script' && typeof row.text === 'string' && row.text.indexOf(ASSET_PATH) >= 0) return
          if (row.kind === 'script-src' && row.src === ASSET_PATH) return
        }
        table.push({ kind: 'script', placement: 'body', text: DESKTOP_ROW_TEXT })
      } catch (err) {}
    }))

    // ② 其余逻辑等 webServer / connection 就绪。
    root.inject(['webServer', 'connection'], (ctx) => {
      const trusted = String(process.env.DSHLINK_TRUSTED_HOSTS || '')
        .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)

      const connectionFence = () => {
        try {
          const conn = ctx.get('connection') || ctx.connection
          return conn && typeof conn.requestRejection === 'function' ? conn : null
        } catch (err) { return null }
      }

      const rejectionFor = (req) => {
        const conn = connectionFence()
        const self = selfRejection(req, !!conn, trusted)
        if (self !== null) return self
        if (!conn) return null
        let code
        try {
          code = conn.requestRejection(req)
        } catch (err) {
          return 403
        }
        if (code === undefined || code === null || code === false) return null
        return typeof code === 'number' ? code : 403
      }

      const registerRoute = (route) => {
        const inner = route && route.handler
        return ctx.webServer.register({
          ...route,
          handler: async (req, res) => {
            const code = rejectionFor(req)
            if (code !== null) {
              try { res.statusCode = code; res.end() } catch (err) {}
              return
            }
            return inner(req, res)
          },
        })
      }

      const disposers = []

      // 页面脚本
      disposers.push(registerRoute({
        kind: 'exact',
        path: ASSET_PATH,
        handler: (req, res) => {
          const text = loadAsset()
          if (!text) {
            res.writeHead(404, { 'Cache-Control': 'no-store' })
            res.end('')
            return
          }
          res.writeHead(200, {
            'Content-Type': 'application/javascript; charset=utf-8',
            'Cache-Control': 'no-store',
          })
          res.end(text)
        },
      }))

      // 自报通道（诊断用）
      disposers.push(registerRoute({
        kind: 'exact',
        path: PING_PATH,
        handler: async (req, res) => {
          let body = {}
          try { body = await readJsonBody(req, 4096) } catch (err) {}
          const event = String(body?.event || 'beat').slice(0, 40)
          const href = String(body?.href || '').slice(0, 200)
          const detail = String(body?.detail || '').slice(0, 200)
          trace(event + ' href=' + href + (detail ? ' ' + detail : ''))
          res.writeHead(204, { 'Cache-Control': 'no-store' })
          res.end()
        },
      }))

      // 唯一的动作入口
      disposers.push(registerRoute({
        kind: 'exact',
        path: ACT_PATH,
        handler: async (req, res) => {
          const reply = (code, payload) => {
            res.writeHead(code, JSON_HEADERS)
            res.end(JSON.stringify(payload))
          }
          if (String(req.method || '').toUpperCase() !== 'POST') return reply(405, { ok: false, error: 'method not allowed' })

          let body
          try { body = await readJsonBody(req, 8192) } catch (err) { return reply(400, { ok: false, error: 'bad request body' }) }

          const mode = body?.mode === 'reveal' ? 'reveal' : (body?.mode === 'open' ? 'open' : null)
          if (mode === null) return reply(400, { ok: false, error: 'bad mode' })

          const raw = normalizeRaw(body?.raw)
          if (!raw) return reply(400, { ok: false, error: 'empty path' })

          // 网址：只放行 http/https
          if (isUrl(raw)) {
            if (mode === 'reveal') return reply(400, { ok: false, error: 'reveal 只对本地文件有效' })
            const started = shellOpenUrl(raw)
            trace('act url mode=' + mode + ' started=' + started + ' ' + raw.slice(0, 120))
            return reply(200, { ok: true, kind: 'url', target: raw })
          }
          if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !looksAbsolute(raw)) {
            // file:/javascript:/data:/自定义协议 等一律拒绝
            return reply(400, { ok: false, error: 'unsupported scheme' })
          }

          const target = resolveLocal(raw)
          if (target === null) return reply(404, { ok: false, error: '找不到这个路径（相对路径按工作区目录解析）' })

          // 目录只能定位，不能「打开运行」
          let isDir = false
          try { isDir = fs.statSync(target).isDirectory() } catch (err) {}

          const ext = extensionOf(target)
          if (mode === 'open' && !isDir && shouldConfirm(ext, config)) {
            return reply(200, {
              ok: false,
              needConfirm: true,
              kind: 'exec',
              ext,
              target,
              error: '这是可执行文件，确认后才会运行',
            })
          }

          try {
            if (mode === 'reveal') {
              shellReveal(target)
              trace('act reveal ' + target.slice(0, 200))
            } else {
              const started = shellOpenPath(target)
              trace('act open ext=' + (ext || '-') + ' started=' + started + ' ' + target.slice(0, 200))
            }
          } catch (err) {
            trace('act throw ' + String((err && err.message) || err).slice(0, 120))
            return reply(500, { ok: false, error: '启动失败' })
          }
          return reply(200, { ok: true, kind: isDir ? 'dir' : (EXEC_EXT.has(ext) ? 'exec' : 'file'), target })
        },
      }))

      // Web 形态（非桌面端）：走 index.html 变换
      disposers.push(ctx.webServer.tapIndex((html) => {
        if (html.indexOf(ASSET_PATH) !== -1) return html
        const tag = '<script defer src="' + ASSET_PATH + '"></script>'
        if (html.indexOf('</body>') !== -1) return html.replace('</body>', tag + '</body>')
        return html + tag
      }))

      ctx.effect(() => () => {
        for (const d of disposers) { try { d() } catch (err) {} }
      })

      console.log(LOG + ' 已挂载：悬停链接浮出「打开/定位」，执行类扩展名需二次确认')
    })
  },
}
