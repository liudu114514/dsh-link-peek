/**
 * dsh-link-peek 解析层单测（不需要 DSH 启动、不碰任何用户文件）
 * 跑：node test/resolve.test.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { normalizeRaw, resolveLocal, extensionOf, EXEC_EXT, shouldConfirm } from '../lib/index.js'

let pass = 0
const check = (name, fn) => {
  try {
    fn()
    pass++
    console.log('  ok   ' + name)
  } catch (err) {
    console.error('  FAIL ' + name + ' —— ' + err.message)
    process.exitCode = 1
  }
}

console.log('normalizeRaw')
check('剥落反引号', () => assert.equal(normalizeRaw('`C:\\a\\b.txt`'), 'C:\\a\\b.txt'))
check('剥落尖括号包裹的 URL', () => assert.equal(normalizeRaw('<https://x.com/a>'), 'https://x.com/a'))
check('剥掉 #L 行号', () => assert.equal(normalizeRaw('tools/film/film.py#L24'), 'tools/film/film.py'))
check('剥掉 #L 行号区间', () => assert.equal(normalizeRaw('tools/film/film.py#L24-L30'), 'tools/film/film.py'))
check('剥掉冒号行号', () => assert.equal(normalizeRaw('D:\\a.txt:12'), 'D:\\a.txt'))
check('盘符不被误剥', () => assert.equal(normalizeRaw('D:\\x\\y.txt'), 'D:\\x\\y.txt'))
check('剥掉 Windows 盘符前由浏览器补的前导斜杠', () => assert.equal(normalizeRaw('/D:/x/y.txt'), 'D:/x/y.txt'))
check('前导斜杠 + 反斜杠盘符也归一', () => assert.equal(normalizeRaw('/D:\\x\\y.txt'), 'D:\\x\\y.txt'))
check('POSIX 绝对路径保持不变', () => assert.equal(normalizeRaw('/home/u/a.txt'), '/home/u/a.txt'))
check('剥掉中文尾标点', () => assert.equal(normalizeRaw('a/b.txt，'), 'a/b.txt'))
check('控制字符整条拒绝', () => assert.equal(normalizeRaw('a\u0001b.txt'), ''))
check('超长拒绝', () => assert.equal(normalizeRaw('a'.repeat(5000)), ''))
check('空串拒绝', () => assert.equal(normalizeRaw('   '), ''))

console.log('resolveLocal')
check('绝对路径命中', () => {
  // 用当前 node 可执行文件当靶子：任何机器上都真实存在，且不依赖目录结构
  assert.equal(resolveLocal(process.execPath), path.resolve(process.execPath))
})
if (process.platform === 'win32') {
  check('浏览器形式 /D:/... 的绝对路径命中', () => {
    const browserHref = '/' + process.execPath.replace(/\\/g, '/')
    assert.equal(resolveLocal(browserHref), path.resolve(process.execPath))
  })
}
check('相对路径按根解析', () => {
  const probe = path.join(os.homedir(), '.dsh-link-peek-selftest-' + process.pid + '.txt')
  fs.writeFileSync(probe, 'probe')
  try {
    const r = resolveLocal(path.basename(probe))
    assert.ok(r !== null, '应当解析到主目录下的同名文件')
    assert.equal(path.resolve(r), path.resolve(probe))
  } finally {
    try { fs.unlinkSync(probe) } catch (err) { /* 清理失败不影响结论 */ }
  }
})
check('相对路径带行号也能解析', () => {
  const probe = path.join(os.homedir(), '.dsh-link-peek-selftest-' + process.pid + '.txt')
  fs.writeFileSync(probe, 'probe')
  try {
    const r = resolveLocal(path.basename(probe) + '#L1-L3')
    assert.ok(r !== null && path.basename(r) === path.basename(probe))
  } finally {
    try { fs.unlinkSync(probe) } catch (err) { /* 同上 */ }
  }
})
check('不存在的路径返回 null', () => assert.equal(resolveLocal('no-such-file-xyz.txt'), null))
check('越权穿越不落地', () => assert.equal(resolveLocal('..\\..\\..\\..\\no-such-xyz.txt'), null))
check('URL 不做本地解析', () => assert.equal(resolveLocal('https://example.com/a.txt'), null))

console.log('extensionOf / EXEC_EXT')
check('小写扩展名', () => assert.equal(extensionOf('C:\\x\\a.CMD'), 'cmd'))
check('无扩展名', () => assert.equal(extensionOf('C:\\x\\a'), ''))
check('执行类被标记', () => {
  for (const ext of ['exe', 'cmd', 'bat', 'ps1', 'lnk', 'msi', 'vbs']) {
    assert.ok(EXEC_EXT.has(ext), ext + ' 应当在执行类集合里')
  }
})
check('文档类不在执行集合', () => {
  for (const ext of ['md', 'pdf', 'txt', 'png', 'docx', 'py']) {
    assert.ok(!EXEC_EXT.has(ext), ext + ' 不该被执行确认拦下')
  }
})

console.log('shouldConfirm（默认要确认，confirmExec=false 可关）')
check('默认配置：cmd 要确认', () => assert.equal(shouldConfirm('cmd', undefined), true))
check('默认配置：bat 要确认', () => assert.equal(shouldConfirm('bat', {}), true))
check('confirmExec=false：exe 直开', () => assert.equal(shouldConfirm('exe', { confirmExec: false }), false))
check('confirmExec=true：cmd 要确认', () => assert.equal(shouldConfirm('cmd', { confirmExec: true }), true))
check('confirmExec=true：exe 要确认', () => assert.equal(shouldConfirm('exe', { confirmExec: true }), true))
check('confirmExec=true：md 仍直开', () => assert.equal(shouldConfirm('md', { confirmExec: true }), false))
check('confirmExec=false：md 直开', () => assert.equal(shouldConfirm('md', { confirmExec: false }), false))

console.log('\n通过 ' + pass + ' 项')
