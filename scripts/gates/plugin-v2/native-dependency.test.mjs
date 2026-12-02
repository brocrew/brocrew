// Bounded source controls, UNRUN. No native executable, child, app, SDK or network call.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {
  readDependency,
  materializeNative,
  prepareNativeEsbuild,
  NATIVE_DIGESTS,
} from './native-dependency.mjs'
import { readFile, hash } from './contract.mjs'
function scratch(work) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-native-copy-')))
  try {
    return work(root)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}
function fakePE() {
  const b = Buffer.alloc(134)
  b.write('MZ')
  b.writeUInt32LE(128, 0x3c)
  b.write('PE\0\0', 128)
  b.writeUInt16LE(0x8664, 132)
  return b
}
test('stable owned hardlink input and linked metadata become verified singlelink copy only', () =>
  scratch((root) => {
    const inputPath = path.join(root, 'native-input'),
      alias = path.join(root, 'input-alias'),
      bytes = fakePE()
    fs.writeFileSync(inputPath, bytes, { flag: 'wx', mode: 0o600 })
    fs.linkSync(inputPath, alias)
    const input = readDependency(inputPath, root, 1024)
    assert.equal(input.identity.nlink, '2')
    const meta = path.join(root, 'metadata.json')
    fs.writeFileSync(meta, '{"version":"0.28.1"}')
    fs.linkSync(meta, path.join(root, 'metadata-alias'))
    assert.equal(JSON.parse(readDependency(meta, root, 1024).bytes).version, '0.28.1')
    const copy = materializeNative(root, input, hash(bytes), 'win32', 'x64')
    assert.equal(copy.inputIdentity.nlink, '2')
    assert.equal(copy.copyIdentity.nlink, '1')
    assert.equal(fs.lstatSync(copy.program, { bigint: true }).nlink, 1n)
    assert.equal(hash(readFile(copy.program)), hash(bytes))
    assert.equal(copy.recheck(), copy.program)
    assert.throws(() => materializeNative(root, input, '0'.repeat(64), 'win32', 'x64'))
    assert.throws(() => materializeNative(root, input, hash(bytes), 'darwin', 'arm64'))
    assert.throws(() => materializeNative(root, input, hash(bytes), 'win32', 'x64')) // No overwrite/reuse.
    fs.writeFileSync(copy.program, 'changed')
    assert.throws(() => copy.recheck())
    assert.equal(
      NATIVE_DIGESTS['darwin/arm64'],
      'e2dc9a52440a2a34f09434a2f4843cb1e30f84e40dcf238976ec61ef8cd7f36a',
    )
    assert.equal(
      NATIVE_DIGESTS['win32/x64'],
      'ec02ee9b14ab332416fedd10614dfb80eed5304d94f67745067c011934a8c3c3',
    )
  }))
test('linked dependency reader refuses before/after FD, path, parent and nlink mutations', () =>
  scratch((root) => {
    const file = path.join(root, 'input')
    fs.writeFileSync(file, 'short')
    fs.linkSync(file, path.join(root, 'alias'))
    for (const sabotage of ['fd', 'path', 'parent', 'nlink']) {
      let read = false
      const mutated = (s, changes) =>
        Object.assign(Object.create(Object.getPrototypeOf(s)), s, changes)
      const io = {
        ...fs,
        readSync(...args) {
          const n = fs.readSync(...args)
          read = true
          return n
        },
        fstatSync(...args) {
          const s = fs.fstatSync(...args)
          return read && sabotage === 'fd' ? mutated(s, { ctimeNs: s.ctimeNs + 1n }) : s
        },
        lstatSync(p, ...args) {
          const s = fs.lstatSync(p, ...args)
          if (read && sabotage === 'path' && p === file) return mutated(s, { ino: s.ino + 1n })
          if (read && sabotage === 'parent' && p === root) return mutated(s, { ino: s.ino + 1n })
          if (read && sabotage === 'nlink' && p === file) return mutated(s, { nlink: s.nlink + 1n })
          return s
        },
      }
      assert.throws(() => readDependency(file, root, 64, io), sabotage)
    }
    assert.throws(() => readDependency(file, root, 2))
  }))
test('a package.json outside the repo copy still fails and the message names both paths', () =>
  scratch((root) => {
    const repo = path.join(root, 'repo'),
      outside = path.join(root, 'store')
    fs.mkdirSync(repo)
    fs.mkdirSync(outside)
    const esbuild = path.join(outside, 'package.json')
    fs.writeFileSync(esbuild, '{}')
    assert.throws(
      () =>
        prepareNativeEsbuild({
          root,
          repo,
          manifest: esbuild,
          resolveNative: () => assert.fail('not reached'),
          platform: 'darwin',
          arch: 'arm64',
        }),
      (error) => error.message.includes(repo) && error.message.includes(esbuild),
    )
    const inside = path.join(repo, 'package.json')
    fs.writeFileSync(
      inside,
      JSON.stringify({
        version: '0.28.1',
        optionalDependencies: { '@esbuild/darwin-arm64': '0.28.1' },
      }),
    )
    const native = path.join(outside, 'native.json')
    fs.writeFileSync(native, '{}')
    assert.throws(
      () =>
        prepareNativeEsbuild({
          root,
          repo,
          manifest: inside,
          resolveNative: () => native,
          platform: 'darwin',
          arch: 'arm64',
        }),
      (error) => error.message.includes(repo) && error.message.includes(native),
    )
    // The message also says how the file was reached: not a symbolic link, one link.
    assert.throws(
      () =>
        prepareNativeEsbuild({
          root,
          repo,
          manifest: inside,
          resolveNative: () => native,
          platform: 'darwin',
          arch: 'arm64',
        }),
      (error) =>
        error.message.includes(`resolver-path=${native} symlink=false links=1`) &&
        error.message.includes('folder-real-path='),
    )
    // A symbolic link standing in for the file is still refused: the reader will not hold a link.
    const via = path.join(repo, 'via.json')
    try {
      fs.symlinkSync(native, via)
    } catch {
      return // Creating a symbolic link is not allowed here; the plain cases above stand.
    }
    assert.throws(() =>
      prepareNativeEsbuild({
        root,
        repo,
        manifest: inside,
        resolveNative: () => via,
        platform: 'darwin',
        arch: 'arm64',
      }),
    )
  }))
test('a hard-linked file whose real path answers its other name is still held by its folder name', () =>
  scratch((root) => {
    const repo = path.join(root, 'repo'),
      store = path.join(root, 'store')
    fs.mkdirSync(path.join(repo, 'pkg'), { recursive: true })
    fs.mkdirSync(store)
    const inRepo = path.join(repo, 'pkg', 'package.json'),
      otherName = path.join(store, 'f7-hash')
    fs.writeFileSync(inRepo, '{"name":"@esbuild/darwin-arm64","version":"0.28.1"}')
    fs.linkSync(inRepo, otherName)
    // On hosted Windows the real-path call answered the store's name for the node_modules name.
    const native = fs.realpathSync.native
    const quirk = Object.assign((p, ...rest) => fs.realpathSync(p, ...rest), {
      native: (p, ...rest) => (p === inRepo ? otherName : native(p, ...rest)),
    })
    const io = { ...fs, realpathSync: quirk }
    // The reader checks the folder, which has one name, so it holds the file under that quirk.
    assert.equal(
      JSON.parse(readDependency(inRepo, path.dirname(inRepo), 1024, io).bytes).version,
      '0.28.1',
    )
    assert.equal(path.join(native(path.dirname(inRepo)), path.basename(inRepo)), inRepo)
    // A symbolic link standing in for the file is refused even when its target is a valid file in the repo.
    const target = path.join(repo, 'pkg', 'target.json')
    fs.writeFileSync(target, '{}')
    const link = path.join(repo, 'pkg', 'link.json')
    try {
      fs.symlinkSync(target, link)
      assert.throws(() => readDependency(link, path.dirname(link), 1024))
    } catch (error) {
      if (error?.code !== 'EPERM') throw error
    }
    // A folder that is itself a link is still refused.
    const alias = path.join(root, 'alias')
    try {
      fs.symlinkSync(path.join(repo, 'pkg'), alias)
    } catch {
      return // Creating a symbolic link is not allowed here.
    }
    assert.throws(() => readDependency(path.join(alias, 'package.json'), alias, 1024))
  }))
test('prepareNativeEsbuild passes both under-the-repo checks when the real path answers the store name', () =>
  scratch((root) => {
    const repo = path.join(root, 'repo'),
      store = path.join(root, 'store')
    fs.mkdirSync(path.join(repo, 'tool'), { recursive: true })
    fs.mkdirSync(path.join(repo, 'native'))
    fs.mkdirSync(store)
    const tool = path.join(repo, 'tool', 'package.json'),
      nativeInRepo = path.join(repo, 'native', 'package.json'),
      storeName = path.join(store, 'f7-hash')
    fs.writeFileSync(
      tool,
      JSON.stringify({
        version: '0.28.1',
        optionalDependencies: { '@esbuild/darwin-arm64': '0.28.1' },
        'esbuild.binaryHashes': {
          '@esbuild/darwin-arm64/bin/esbuild': NATIVE_DIGESTS['darwin/arm64'],
        },
      }),
    )
    fs.writeFileSync(nativeInRepo, '{"name":"@esbuild/darwin-arm64","version":"0.28.1"}')
    fs.linkSync(nativeInRepo, storeName)
    const reachedTheBinary = 'reached the binary resolver'
    const real = fs.realpathSync.native
    fs.realpathSync.native = (p, ...rest) => (p === nativeInRepo ? storeName : real(p, ...rest))
    try {
      assert.throws(
        () =>
          prepareNativeEsbuild({
            root,
            repo,
            manifest: tool,
            resolveNative: (name) => {
              if (name.endsWith('/package.json')) return nativeInRepo
              throw new Error(reachedTheBinary)
            },
            platform: 'darwin',
            arch: 'arm64',
          }),
        // Both under-the-repo checks, the native package.json read, its name and version and the
        // pinned digest all passed: only the sentinel at the binary resolver call ends it.
        (error) => error.message === reachedTheBinary,
      )
    } finally {
      fs.realpathSync.native = real
    }
  }))
