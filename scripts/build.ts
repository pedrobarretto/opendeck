import { cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { PLUGIN_FOLDER } from '../src/core/ids.ts'
import { assetNames, assetSource } from '../src/render/index.ts'
import { buildHelper } from './build-helper.ts'
import { writeIcons } from './icons.ts'

const root = fileURLToPath(new URL('..', import.meta.url))

/** Builds the complete plugin folder and resolves to its path. */
export const buildPlugin = async (options: { outDir?: string; helper?: boolean } = {}) => {
  const final = join(options.outDir ?? join(root, 'dist'), PLUGIN_FOLDER)
  // A failed build must not leave a folder that looks complete.
  const out = `${final}.partial`
  const code = join(out, 'plugin')
  await rm(out, { recursive: true, force: true })
  await mkdir(code, { recursive: true })
  await cp(join(root, 'plugin-files'), out, { recursive: true })

  const pkg: { version: string } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const manifestFile = join(out, 'manifest.json')
  const manifest = await readFile(manifestFile, 'utf8')
  await writeFile(manifestFile, manifest.replace('"Version": "0.0.0"', `"Version": "${pkg.version}"`))

  await build({
    entryPoints: [join(root, 'src/plugin/main.ts')],
    outfile: join(code, 'index.mjs'),
    bundle: true,
    platform: 'node',
    // The deck app brings its own Node 20.11.
    target: 'node20.11',
    format: 'esm',
    minifySyntax: true,
    legalComments: 'inline',
    // `ws` is CommonJS and asks for Node's own modules with require().
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    logLevel: 'warning',
  })
  for (const name of assetNames) {
    const target = join(code, 'assets', name)
    await mkdir(dirname(target), { recursive: true })
    await cp(assetSource(name), target)
  }
  await writeIcons(join(out, 'images'))
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) await cp(join(root, file), join(out, file))
  if (options.helper !== false) await buildHelper(code)
  await rm(final, { recursive: true, force: true })
  await rename(out, final)
  return final
}

if (import.meta.main) console.log(await buildPlugin({ helper: !process.argv.includes('--no-helper') }))
