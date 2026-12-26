import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { initRenderer, renderSvg } from '../src/render/index.ts'

/** Base width of each manifest image; every one also gets an `@2x` copy. */
const widths = { plugin: 72, category: 28, action: 20, key: 72 }

/** Writes `<name>.png` and `<name>@2x.png` for every brand image and resolves to the file names. */
export const writeIcons = async (outDir: string) => {
  await initRenderer()
  await mkdir(outDir, { recursive: true })
  const written = Object.entries(widths).map(async ([name, width]) => {
    const svg = await readFile(new URL(`../assets/brand/${name}.svg`, import.meta.url), 'utf8')
    const files = [[`${name}.png`, width], [`${name}@2x.png`, width * 2]] as const
    await Promise.all(files.map(([file, pixels]) => writeFile(join(outDir, file), renderSvg(svg, pixels))))
    return files.map(([file]) => file)
  })
  return (await Promise.all(written)).flat()
}

if (import.meta.main) {
  const outDir = process.argv[2]
  if (!outDir) throw new Error('Usage: node scripts/icons.ts <outDir>')
  console.log((await writeIcons(outDir)).join('\n'))
}
