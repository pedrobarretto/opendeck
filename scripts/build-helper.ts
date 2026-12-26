import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const source = fileURLToPath(new URL('../helper/', import.meta.url))
const name = 'OpenDeck Helper'
const universal = ['arm64', 'x86_64']

/** Builds `OpenDeck Helper.app` into `outDir` and resolves to its path. Needs the Xcode command line tools. */
export const buildHelper = async (outDir: string, architectures = universal) => {
  const app = join(outDir, `${name}.app`)
  const binary = join(app, 'Contents/MacOS', name)
  const files = (await readdir(join(source, 'Sources'))).filter((file) => file.endsWith('.swift')).sort()
  const work = await mkdtemp(join(tmpdir(), 'opendeck-helper-'))
  try {
    const slices = await Promise.all(
      architectures.map(async (arch) => {
        const slice = join(work, arch)
        await run('/usr/bin/xcrun', [
          'swiftc', '-O', '-swift-version', '5', '-warnings-as-errors', '-module-name', 'OpenDeckHelper',
          '-target', `${arch}-apple-macosx13.0`, '-o', slice,
          ...files.map((file) => join(source, 'Sources', file)),
        ])
        return slice
      }),
    )
    await rm(app, { recursive: true, force: true })
    await mkdir(join(app, 'Contents/MacOS'), { recursive: true })
    await copyFile(join(source, 'Info.plist'), join(app, 'Contents/Info.plist'))
    await run('/usr/bin/lipo', ['-create', '-output', binary, ...slices])
    // Local signature: enough for macOS to remember a permission, but only for this exact build.
    await run('/usr/bin/codesign', ['--force', '--sign', '-', app])
  } finally {
    await rm(work, { recursive: true, force: true })
  }
  return app
}

if (import.meta.main) {
  const outDir = process.argv[2]
  if (!outDir) throw new Error('Usage: node scripts/build-helper.ts <outDir>')
  console.log(await buildHelper(outDir))
}
