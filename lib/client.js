/**
 * dsh-link-peek —— 浏览器端（悬停快开）
 *
 * 挂载方式：宿主用 webserver/index-inject 推一行内联 script，这里自己建 <script src>
 * 加载本文件。桌面壳与 Web 形态共用这一份。
 *
 * 行为：
 *   鼠标在同一处链接上停 150ms → 旁边浮出胶囊按钮
 *     URL 链接  → [↗ 浏览器]           交给系统默认浏览器
 *     文件路径  → [↗ 打开] [▣ 定位]     交给系统默认关联程序 / 资源管理器选中
 *   执行类扩展名 → 胶囊原地变确认条，点「运行」才真的跑。
 */
(function () {
  'use strict'

  var W = window
  if (W.__DSH_LINK_PEEK__) return
  W.__DSH_LINK_PEEK__ = true

  var ACT = '/dsh-linkpeek/act'
  var PING = '/dsh-linkpeek/ping'
  var BUILD = 'lp5'          // 版本戳：每条日志都带上，用来确认页面到底跑的是哪一版
  var SHOW_DELAY = 150
  var HIDE_DELAY = 280
  var Z = 2147483000

  var FONT = '-apple-system, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif'

  var bar = null
  var target = null          // { el, raw, kind }
  var confirmRaw = null      // 等待确认的原始文本
  var confirmMode = null
  var showTimer = 0
  var hideTimer = 0
  var busy = false

  var ICON_OPEN = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6.2 3.2h6.6v6.6"/><path d="M12.8 3.2 6 10"/><path d="M11.6 9.4v3.4H3V4.4h3.4"/></svg>'
  var ICON_FIND = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M1.8 4.6h4l1.4 1.8h6.8v5.8H1.8z"/><path d="M1.8 6.4V3.4h3.4"/></svg>'

  var EXEC_EXT = {
    exe: 1, cmd: 1, bat: 1, com: 1, ps1: 1, psm1: 1, vbs: 1, vbe: 1, js: 1, jse: 1,
    wsf: 1, wsh: 1, msi: 1, msp: 1, lnk: 1, scr: 1, hta: 1, reg: 1, cpl: 1, jar: 1,
  }

  function nowMs() { return Date.now() }

  // ---------- DOM ----------

  function makeBar() {
    var d = document.createElement('div')
    d.setAttribute('data-dsh-link-peek', '1')
    var s = d.style
    s.position = 'fixed'
    s.zIndex = String(Z)
    s.display = 'none'
    s.setProperty('display', 'none', 'important')
    s.alignItems = 'center'
    s.gap = '2px'
    s.padding = '3px'
    s.borderRadius = '8px'
    s.background = 'rgba(28,32,40,.96)'
    s.border = '1px solid rgba(255,255,255,.14)'
    s.boxShadow = '0 6px 20px rgba(0,0,0,.38)'
    s.fontFamily = FONT
    s.fontSize = '12px'
    s.lineHeight = '1'
    s.color = '#e8ecf3'
    s.userSelect = 'none'
    s.whiteSpace = 'nowrap'
    // 关键属性用 !important：DSH 自己的全局样式不该能把浮层压掉
    s.setProperty('position', 'fixed', 'important')
    s.setProperty('z-index', '2147483647', 'important')
    s.setProperty('pointer-events', 'auto', 'important')
    s.setProperty('box-sizing', 'content-box', 'important')
    d.addEventListener('mouseenter', function () { cancelHide() })
    d.addEventListener('mouseleave', function () { scheduleHide(160) })
    d.addEventListener('mousedown', function (e) { e.stopPropagation() })
    d.addEventListener('click', function (e) { e.stopPropagation() })
    // 挂到 body。之前挂在 documentElement 上，DSH 桌面壳的层级结构下不一定画得出来。
    var host = document.body || document.documentElement
    host.appendChild(d)
    return d
  }

  function ensureBar() {
    if (!bar || !bar.isConnected) bar = makeBar()
    // 注入可能早于 <body> 出现，届时只能先挂 documentElement —— 那种挂法浏览器不一定渲染。
    // 一旦 body 就位就把它搬过去。
    var host = document.body
    if (host && bar.parentNode !== host) {
      try { host.appendChild(bar) } catch (err) {}
    }
    return bar
  }

  function button(label, icon, onClick, tone) {
    var b = document.createElement('button')
    b.type = 'button'
    b.innerHTML = icon + '<span style="margin-left:4px">' + label + '</span>'
    var s = b.style
    s.display = 'inline-flex'
    s.alignItems = 'center'
    s.border = '0'
    s.background = tone === 'danger' ? 'rgba(232,90,90,.22)' : 'transparent'
    s.color = tone === 'danger' ? '#ffb3b3' : '#e8ecf3'
    s.fontFamily = FONT
    s.fontSize = '12px'
    s.fontWeight = '500'
    s.padding = '5px 8px'
    s.borderRadius = '6px'
    s.cursor = 'pointer'
    s.whiteSpace = 'nowrap'
    b.addEventListener('mouseenter', function () {
      b.style.background = tone === 'danger' ? 'rgba(232,90,90,.34)' : 'rgba(255,255,255,.12)'
    })
    b.addEventListener('mouseleave', function () {
      b.style.background = tone === 'danger' ? 'rgba(232,90,90,.22)' : 'transparent'
    })
    b.addEventListener('click', function (e) {
      e.preventDefault()
      e.stopPropagation()
      if (busy) return
      onClick()
    })
    return b
  }

  function message(text, danger) {
    var d = document.createElement('span')
    d.textContent = text
    var s = d.style
    s.padding = '4px 8px'
    s.color = danger ? '#ffb3b3' : '#cfd6e2'
    s.maxWidth = '320px'
    s.overflow = 'hidden'
    s.textOverflow = 'ellipsis'
    return d
  }

  function buildActions(info) {
    var d = ensureBar()
    d.innerHTML = ''
    confirmRaw = null
    confirmMode = null
    if (info.kind === 'url') {
      d.appendChild(button('浏览器打开', ICON_OPEN, function () { run('open', info.raw) }))
      return
    }
    d.appendChild(button('打开', ICON_OPEN, function () { run('open', info.raw) }))
    d.appendChild(button('定位', ICON_FIND, function () { run('reveal', info.raw) }))
  }

  function buildConfirm(ext) {
    var d = ensureBar()
    d.innerHTML = ''
    d.appendChild(message('.' + (ext || 'exe') + ' 可执行 · 确认运行？', true))
    d.appendChild(button('运行', ICON_OPEN, function () {
      var raw = confirmRaw
      var mode = confirmMode || 'open'
      confirmRaw = null
      confirmMode = null
      if (raw) run(mode, raw, true)
    }, 'danger'))
    d.appendChild(button('取消', '', function () { hide() }))
  }

  // ---------- 定位 ----------

  /** 上报浮层的真实渲染状态：看不见时用它判断是被遮挡、被改样式，还是压根没画。 */
  function diag(barRect, top, left) {
    try {
      var cs = getComputedStyle(bar)
      var cx = Math.round(left + barRect.width / 2)
      var cy = Math.round(top + barRect.height / 2)
      var el = document.elementFromPoint(cx, cy)
      var topEl = 'null'
      if (el) {
        var mark = el.getAttribute ? (el.getAttribute('data-dsh-link-peek') || el.className || '') : ''
        topEl = el.tagName + '/' + String(mark).slice(0, 20)
      }
      return 'd=' + cs.display + ' v=' + cs.visibility + ' o=' + cs.opacity +
        ' size=' + Math.round(barRect.width) + 'x' + Math.round(barRect.height) +
        ' at=' + Math.round(left) + ',' + Math.round(top) +
        ' topEl=' + topEl +
        ' vp=' + window.innerWidth + 'x' + window.innerHeight +
        ' parent=' + (bar.parentNode ? bar.parentNode.tagName : 'none')
    } catch (e) {
      return 'diagerr:' + String((e && e.message) || e).slice(0, 30)
    }
  }

  function place() {
    if (!bar || !target) { ping('place-skip', 'no-bar-or-target'); return hide() }
    if (!target.el.isConnected) { ping('place-skip', 'el-detached'); return hide() }
    var r = target.el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) { ping('place-skip', 'zero-rect'); return hide() }
    if (r.bottom < 0 || r.top > window.innerHeight) { ping('place-skip', 'offscreen'); return hide() }

    bar.style.visibility = 'hidden'
    bar.style.setProperty('display', 'inline-flex', 'important')
    var b = bar.getBoundingClientRect()

    var top = r.bottom + 5
    if (top + b.height > window.innerHeight - 4) top = Math.max(4, r.top - b.height - 5)
    var left = r.left
    if (left + b.width > window.innerWidth - 6) left = Math.max(6, window.innerWidth - b.width - 6)
    if (left < 6) left = 6

    bar.style.setProperty('top', Math.round(top) + 'px', 'important')
    bar.style.setProperty('left', Math.round(left) + 'px', 'important')
    bar.style.visibility = 'visible'
    ping('placed', diag(b, top, left))
  }

  function hide() {
    cancelShow()
    cancelHide()
    if (bar) {
      bar.style.setProperty('display', 'none', 'important')
      bar.innerHTML = ''
    }
    target = null
    confirmRaw = null
    confirmMode = null
    busy = false
  }

  function cancelShow() { if (showTimer) { clearTimeout(showTimer); showTimer = 0 } }
  function cancelHide() { if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0 } }

  function scheduleShow(info) {
    cancelHide()
    if (target && target.el === info.el && target.raw === info.raw && bar && bar.style.display === 'inline-flex') return
    cancelShow()
    showTimer = setTimeout(function () {
      showTimer = 0
      target = info
      buildActions(info)
      place()
      ping('hit', info.kind + ' ' + info.raw)
    }, SHOW_DELAY)
  }

  function scheduleHide(delay) {
    cancelShow()
    if (!bar || bar.style.display === 'none') return
    cancelHide()
    hideTimer = setTimeout(function () { hideTimer = 0; hide() }, delay === undefined ? HIDE_DELAY : delay)
  }

  // ---------- 识别 ----------

  function looksLikePath(s) {
    if (!s || s.length > 400) return false
    if (/^https?:\/\//i.test(s)) return false
    if (/[\r\n\t]/.test(s)) return false
    var base = s.replace(/#L\d+(?:-L?\d+)?$/i, '').trim()
    if (!base) return false
    // 盘符绝对路径：可能是目录，不要求扩展名
    if (/^[A-Za-z]:[\\/]/.test(base)) return true
    // UNC 或含反斜杠
    if (base.indexOf('\\') >= 0) return true
    // 有扩展名就认（含「只有文件名」的 .cmd 这种；宿主会去工作区根目录找）
    if (/\.[A-Za-z0-9]{1,6}$/.test(base)) return true
    // 至少两级的目录路径（tools/dsh/link-peek 这种）
    var slashes = (base.match(/\//g) || []).length
    return slashes >= 2
  }

  // DSH 的图片文件链接按钮（MarkdownFileLink）在预览可用时 title 是“查看原图”，
  // 文字只有 dark.png；完整路径保留在 React Fiber 的 memoizedProps.file.path。
  // React DOM 会在宿主节点上挂 __reactFiber$<随机后缀>；沿 return 链找到带 file.path
  // 的组件即可。拿不到时返回 null，由调用方降级，绝不把裸文件名当相对路径提交。
  function pathFromReactFiber(node) {
    if (!node) return null
    var keys
    try { keys = Object.getOwnPropertyNames(node) } catch (err) { return null }
    for (var k = 0; k < keys.length; k++) {
      if (keys[k].indexOf('__reactFiber$') !== 0) continue
      var fiber = node[keys[k]]
      for (var depth = 0; fiber && depth < 40; depth++) {
        var props = fiber.memoizedProps
        if (props && typeof props === 'object') {
          var file = props.file
          var candidate = file && typeof file === 'object' ? file.path : props.filePath
          if (typeof candidate === 'string' && candidate.length <= 4096 && /[\\/]/.test(candidate) && looksLikePath(candidate)) {
            return candidate
          }
        }
        fiber = fiber.return
      }
    }
    return null
  }

  function classify(node) {
    var tag = node.tagName
    if (tag === 'A') {
      var href = node.getAttribute('href')
      if (!href) return null
      if (/^https?:\/\//i.test(href)) return { kind: 'url', raw: href }
      // 除了明确的非路径协议，其余一律当作候选路径交给宿主验证。
      // 放宽是安全的：宿主只打开「本机确实存在」的路径，认错就报错，不会乱开。
      if (/^(#|mailto:|tel:|javascript:|data:|file:|blob:)/i.test(href)) return null
      return { kind: 'file', raw: href }
    }
    if (tag === 'BUTTON') {
      // DSH 把「文件引用」渲染成 <button>。普通文件：完整路径在 title。
      // 图片文件链接：预览可用时 title 变成“查看原图”，文字只剩 basename，
      // 完整路径要从 React Fiber 的 file.path 取；取不到就不显示胶囊，避免误报。
      var title = (node.getAttribute && node.getAttribute('title')) || ''
      if (title && looksLikePath(title)) return { kind: 'file', raw: title }
      var fiberPath = pathFromReactFiber(node)
      if (fiberPath) return { kind: 'file', raw: fiberPath }
      var t = (node.textContent || '').trim()
      if (t && t.length <= 120 && /[\\/]/.test(t) && looksLikePath(t)) return { kind: 'file', raw: t }
      return null
    }
    return null
  }

  function hitTest(node) {
    var cur = node
    var depth = 0
    while (cur && cur !== document.body && depth < 5) {
      if (cur.nodeType === 1) {
        var info = classify(cur)
        if (info) {
          info.el = cur
          return info
        }
      }
      cur = cur.parentElement
      depth++
    }
    return null
  }

  // ---------- 请求 ----------

  function post(payload) {
    return fetch(ACT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      credentials: 'same-origin',
    }).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: '响应无法解析' } })
    }).catch(function () {
      return { ok: false, error: '请求失败（DSH 未响应）' }
    })
  }

  /** 自报：只写一行日志，失败静默。用于分清「脚本没跑」和「跑了但没认出来」。 */
  function ping(event, detail) {
    try {
      fetch(PING, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: BUILD + ':' + event, href: String(location.href || ''), detail: detail || '' }),
        credentials: 'same-origin',
        keepalive: true,
      }).catch(function () {})
    } catch (err) {}
  }

  function flash(text, danger) {
    if (!bar) return
    bar.innerHTML = ''
    bar.appendChild(message(text, danger))
    bar.style.display = 'inline-flex'
    place()
    cancelHide()
    hideTimer = setTimeout(function () { hideTimer = 0; hide() }, 2200)
  }

  function run(mode, raw, confirm) {
    if (busy) return
    busy = true
    post({ mode: mode, raw: raw, confirm: confirm === true }).then(function (res) {
      busy = false
      if (res && res.needConfirm) {
        confirmRaw = raw
        confirmMode = mode
        buildConfirm(res.ext)
        place()
        return
      }
      if (!res || !res.ok) {
        flash((res && res.error) ? res.error : '操作失败', true)
        return
      }
      // 成功也给一次明确反馈：不然胶囊一消失，用户分不清「已打开」和「没反应」
      var label = String(raw).split(/[\\/]/).filter(Boolean).pop() || String(raw)
      flash('已打开 ' + label.slice(0, 26), false)
    })
  }

  // ---------- 事件 ----------

  // 悬停在链接/按钮上却没被识别时的探针：把那个元素长什么样记下来。
  // 只用来定位「用户到底悬停了什么」，同元素 3 秒内只报一次。
  var missSeen = { el: null, at: 0 }
  function noteMiss(node) {
    var cur = node
    var depth = 0
    while (cur && cur !== document.body && depth < 4) {
      if (cur.nodeType === 1 && (cur.tagName === 'A' || cur.tagName === 'BUTTON')) {
        var now = Date.now()
        if (missSeen.el === cur && now - missSeen.at < 3000) return
        var href = cur.getAttribute ? (cur.getAttribute('href') || '') : ''
        var title = cur.getAttribute ? (cur.getAttribute('title') || '') : ''
        var text = String(cur.textContent || '').replace(/\s+/g, ' ').trim()
        // 只记「像路径」或带 title 的，否则每个 UI 按钮都会刷一条，日志没法看
        var interesting = title !== '' ||
          (text !== '' && (/\.[A-Za-z0-9]{1,6}$/.test(text) ||
            text.indexOf('\\') >= 0 ||
            (text.match(/\//g) || []).length >= 2))
        if (!interesting) return
        missSeen = { el: cur, at: now }
        ping('miss', cur.tagName + ' href=' + href.slice(0, 50) + ' title=' + title.slice(0, 70) + ' text=' + text.slice(0, 40))
        return
      }
      cur = cur.parentElement
      depth++
    }
  }

  document.addEventListener('mouseover', function (e) {
    if (bar && bar.contains(e.target)) { cancelHide(); return }
    var info = hitTest(e.target)
    if (info) scheduleShow(info)
    else {
      scheduleHide()
      noteMiss(e.target)
    }
  }, true)

  if (W.__DSH_LINK_PEEK_TEST__) {
    W.__dshLinkPeekInternals = { classify: classify, pathFromReactFiber: pathFromReactFiber }
  }

  document.addEventListener('mousedown', function (e) {
    if (bar && bar.contains(e.target)) return
    hide()
  }, true)

  window.addEventListener('scroll', function () { hide() }, true)
  window.addEventListener('resize', function () { hide() })
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hide() }, true)

  // 延迟发 boot：注入可能早于连接鉴权就绪，太早发会静默 401，白白丢失一条证据。
  setTimeout(function () { ping('boot', 'readyState=' + document.readyState) }, 1500)
})()
