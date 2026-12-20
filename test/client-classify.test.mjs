/**
 * dsh-link-peek 客户端按钮分类回归（不启动 DSH；用最小 DOM/React Fiber 假节点）
 * 跑：node test/client-classify.test.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const source = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
const sandbox = {
  __DSH_LINK_PEEK_TEST__: true,
  addEventListener() {},
  setTimeout() { return 0 },
  document: { readyState: 'complete', addEventListener() {} },
}
sandbox.window = sandbox
vm.runInNewContext(source, sandbox)
const { classify, pathFromReactFiber } = sandbox.__dshLinkPeekInternals
assert.ok(classify && pathFromReactFiber, 'client test hooks should be available')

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

const full = 'D:/ui_work_space/shots/acc-context-dock/dark.png'
const imageButton = {
  tagName: 'BUTTON',
  textContent: 'dark.png',
  parentElement: null,
  getAttribute(name) { return name === 'title' ? '查看原图' : null },
}
imageButton['__reactFiber$test'] = {
  memoizedProps: {},
  return: {
    memoizedProps: { file: { path: full } },
    return: null,
  },
}

console.log('classify BUTTON')
check('图片预览型文件按钮从 React Fiber 恢复完整路径', () => {
  const got = classify(imageButton)
  assert.equal(got?.kind, 'file')
  assert.equal(got?.raw, full)
})
check('普通文件按钮仍优先从 title 读取完整路径', () => {
  const button = {
    tagName: 'BUTTON', textContent: 'readme.md', parentElement: null,
    getAttribute(name) { return name === 'title' ? 'D:/repo/readme.md' : null },
  }
  const got = classify(button)
  assert.equal(got?.kind, 'file')
  assert.equal(got?.raw, 'D:/repo/readme.md')
})
check('没有 title 路径且没有 Fiber 路径时安全降级，不提交裸文件名', () => {
  const button = {
    tagName: 'BUTTON', textContent: 'dark.png', parentElement: null,
    getAttribute() { return null },
  }
  assert.equal(pathFromReactFiber(button), null)
  assert.equal(classify(button), null)
})
check('Fiber 中只有裸 basename 时不采信', () => {
  const button = {
    tagName: 'BUTTON', textContent: 'dark.png', parentElement: null,
    getAttribute() { return null },
  }
  button['__reactFiber$test'] = { memoizedProps: { file: { path: 'dark.png' } }, return: null }
  assert.equal(classify(button), null)
})
check('按钮文字本身含完整相对路径时仍可识别', () => {
  const button = {
    tagName: 'BUTTON', textContent: 'tools/film/film.py', parentElement: null,
    getAttribute() { return null },
  }
  const got = classify(button)
  assert.equal(got?.kind, 'file')
  assert.equal(got?.raw, 'tools/film/film.py')
})

console.log('\n通过 ' + pass + ' 项')
