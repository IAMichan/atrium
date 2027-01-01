import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, constants, crc32, deflateSync, gzip } from 'node:zlib'
import react from '@vitejs/plugin-react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { build, defineConfig, type HtmlTagDescriptor, type Rollup } from 'vite'
import { frontPage } from './front.mts'
import { fonts } from './fonts.mts'
import { i18n } from './i18n/plugin.mts'
import { scanFiles, scanNames } from './pdf-scans.mts'
import { LogoLoading } from './src/renderer/src/components/LogoLoading'
import { languages, type Language } from './src/shared/languages'
import { SHORTCUTS, shortcuts, START_HASH } from './src/shared/shortcuts'
import { PICTURE, pictureFile, SCREENS, sizesOf } from './src/renderer/src/web/startScreen'

const brotli = promisify(brotliCompress)
const gz = promisify(gzip)

/** Start the largest files first and keep at most four Brotli encoders in memory. */
async function compressAssets(dir: string, extra: string[] = []) {
  const files = [
    ...readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(js|css|svg)$/.test(entry.name))
      .map(({ name }) => join(dir, name)),
    ...extra,
  ]
    .map((path) => ({ path, source: readFileSync(path) }))
    .filter(({ source }) => source.length >= 1024)
    .sort((a, b) => a.source.length - b.source.length)
  async function compress() {
    for (let file = files.pop(); file; file = files.pop()) {
      const { path, source } = file
      const params = { [constants.BROTLI_PARAM_SIZE_HINT]: source.length }
      writeFileSync(`${path}.br`, await brotli(source, { params }))
      writeFileSync(`${path}.gz`, await gz(source, { level: 9 }))
    }
  }
  await Promise.all(Array.from({ length: Math.min(availableParallelism(), 4) }, compress))
}

/** The name of a file in /assets, with its content in it: those are kept for a year. */
const named = (name: string, ending: string, source: string | Buffer) => ({
  fileName: `assets/${name}-${createHash('sha256').update(source).digest('hex').slice(0, 8)}.${ending}`,
  source,
})
const buildId = (files: string[]) =>
  createHash('sha256').update(files.sort().join()).digest('hex').slice(0, 12)
const icon = (size: number) =>
  named(
    `icon-${size}`,
    'png',
    readFileSync(resolve(__dirname, `src/renderer/web-icons/icon-${size}.png`)),
  )
const touchIcon = icon(180)
const icons = [192, 512].map((size) => ({ size, ...icon(size) }))
/** Under a link to the page in a chat (front.mts). */
const sharePicture = named(
  'share',
  'jpg',
  readFileSync(resolve(__dirname, 'src/renderer/web-icons/share.jpg')),
)
const ABOUT = 'One calm inbox for all your chats and mail.'
/** Makes Atrium an app of its own on the home screen of a phone. */
const manifestOf = (language: Language, colour: string) =>
  JSON.stringify({
    id: '/',
    name: 'Atrium',
    short_name: 'Atrium',
    description: ABOUT,
    lang: 'en',
    categories: ['social', 'productivity'],
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: colour,
    theme_color: colour,
    // Android, and Edge on Windows, then show Atrium in their share menu. sw.js takes the form.
    share_target: {
      action: '/share',
      method: 'POST',
      enctype: 'multipart/form-data',
      params: {
        title: 'title',
        text: 'text',
        url: 'url',
        files: [
          {
            name: 'files',
            accept: ['image/*', 'video/*', 'audio/*', 'text/*', 'application/*', '*/*'],
          },
        ],
      },
    },
    // Behind the icon on Android and on computers. An iPhone has no such thing for web apps.
    shortcuts: shortcuts.map((id) => ({
      name: SHORTCUTS[id][language],
      url: `/${START_HASH}${id}`,
      icons: icons.slice(0, 1).map(({ size, fileName }) => ({
        src: `/${fileName}`,
        sizes: `${size}x${size}`,
        type: 'image/png',
      })),
    })),
    icons: icons.map(({ size, fileName }) => ({
      src: `/${fileName}`,
      sizes: `${size}x${size}`,
      type: 'image/png',
      purpose: 'any maskable',
    })),
  })
/** The page in every theme (styles/tokens.css), the standard light one first. */
const colours = [
  ...new Set(
    readFileSync(resolve(__dirname, 'src/renderer/src/styles/tokens.css'), 'utf8').match(
      /(?<=--bg: )#[0-9a-f]{6}(?=;)/g,
    ),
  ),
]
/** One for each language and colour, with the same name up to those: startScreen.ts takes yours. */
const looks = languages.flatMap((language) =>
  colours.map((colour) => ({
    name: `${language}-${colour.slice(1)}`,
    source: manifestOf(language, colour),
  })),
)
const manifestName = named('atrium', '', looks.map((l) => l.source).join()).fileName.slice(0, -1)
const manifests = looks.map(({ name, source }) => ({
  fileName: `${manifestName}-${name}.webmanifest`,
  source,
}))

/** A picture of one colour: a few hundred bytes, whatever its size. */
function plainPicture(colour: string, size: string): Buffer {
  const [width = 0, height = 0] = size.split('x').map(Number)
  const part = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    length.writeUInt32BE(data.length)
    sum.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([1, 3], 8) // one bit for each pixel, which all have the first colour of the palette
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    part('IHDR', header),
    part('PLTE', Buffer.from(colour.slice(1), 'hex')),
    part('IDAT', deflateSync(Buffer.alloc((Math.ceil(width / 8) + 1) * height), { level: 9 })),
    part('IEND', Buffer.alloc(0)),
  ])
}
const pictures = (['light', 'dark'] as const).flatMap((scheme) =>
  SCREENS.flatMap((screen) => Object.values(sizesOf(screen))).map((size) => ({
    fileName: pictureFile(scheme, size),
    source: plainPicture(PICTURE[scheme], size),
  })),
)

/** A script and everything it cannot start without. */
function needs(bundle: Rollup.OutputBundle, file: string, found = new Set<string>()): Set<string> {
  const chunk = bundle[file]
  if (chunk?.type === 'chunk' && !found.has(file)) {
    found.add(file)
    for (const next of chunk.imports) needs(bundle, next, found)
  }
  return found
}

/** A script of src/web in one file. Taken out of the app it would wait for half of the app. */
async function ownScript(name: string, file: string) {
  const built = (await build({
    configFile: false,
    logLevel: 'warn',
    resolve: { alias },
    build: {
      write: false,
      target: 'es2022',
      rollupOptions: {
        input: resolve(__dirname, `src/renderer/src/web/${file}.ts`),
        output: { format: 'iife' },
      },
    },
  })) as Rollup.RollupOutput
  return named(name, 'js', built.output[0].code)
}

/** Texts and emoji names that only one language needs. */
const ONE_LANGUAGE =
  /\/(?:locales(?=\/\w+\.json)|emojibase-data(?=\/\w+\/(?:compact|messages)\.json))\/(\w+)/
const languageOf = (file: Rollup.OutputAsset | Rollup.OutputChunk): string | undefined =>
  file.type === 'chunk'
    ? file.moduleIds.map((id) => ONE_LANGUAGE.exec(id.replaceAll('\\', '/'))?.[1]).find(Boolean)
    : undefined

/** The words of the own keyboard: more than all other files together, and few people use it. */
const WORDS = /\/features\/keyboard\/data\/\w+\.json/
const isWords = (file: Rollup.OutputAsset | Rollup.OutputChunk): boolean =>
  file.type === 'chunk' && file.moduleIds.some((id) => WORDS.test(id.replaceAll('\\', '/')))

/**
 * What the service worker keeps so that the next visit opens without the network (sw.js), split into
 * `critical` (needed to boot `/` right away) and `all` (lazy screens), plus per-language and `keyboard`.
 */
function keptFiles(bundle: Rollup.OutputBundle, criticalSet: Set<string>) {
  const files: Record<string, string[]> = {
    critical: [start.fileName, look.fileName],
    all: [],
  }
  for (const file of Object.values(bundle)) {
    if (!/\.(js|css|svg)$|-latin-wght-normal-[\w-]+\.woff2$/.test(file.fileName)) continue
    if (file.fileName === start.fileName || file.fileName === look.fileName) continue
    // The PDF reader is 2 MB, and only for a chat with a PDF of which nobody saw the first page yet.
    if (/\/pdf[\w.]*-[\w-]+\.js$/.test(file.fileName)) continue
    if (criticalSet.has(file.fileName)) {
      files.critical!.push(file.fileName)
      continue
    }
    ;(files[isWords(file) ? 'keyboard' : (languageOf(file) ?? 'all')] ??= []).push(file.fileName)
  }
  for (const list of Object.values(files)) list.sort()
  return named('files', 'json', JSON.stringify(files))
}

const alias = {
  '@shared': resolve(__dirname, 'src/shared'),
  '@': resolve(__dirname, 'src/renderer/src'),
}
let start: ReturnType<typeof named>
let look: ReturnType<typeof named>
let kept: ReturnType<typeof named>

const HEAD = [
  // The server says so too, for everything it has (syncserver/server.go).
  '<meta name="robots" content="noindex" />',
  // Also under a link to this page in a chat. No Open Graph picture or canonical address: those need
  // the full address of the server, which a build does not know. For the one address that may be found
  // front.mts makes another head.
  `<meta name="description" content="${ABOUT} Sign in to open yours in this browser." />`,
  '<meta name="theme-color" content="#ffffff" />',
  '<meta name="mobile-web-app-capable" content="yes" />',
  '<meta name="apple-mobile-web-app-capable" content="yes" />',
  '<meta name="apple-mobile-web-app-title" content="Atrium" />',
  '<link rel="icon" type="image/svg+xml" href="/src/components/atrium.svg" />',
]

/** Without scripts the logo would stay for ever. */
const NO_SCRIPT =
  '<noscript><p>Atrium needs JavaScript. Turn it on for this page and open it again.</p></noscript>'

/** What the page shows until the scripts are there. React puts the app in its place. */
const START = `<div class="page-start"><div class="stage">${renderToStaticMarkup(createElement(LogoLoading))}${NO_SCRIPT}</div></div>`

/**
 * Atrium in the browser: the renderer, started by src/web instead of by the desktop app. The
 * sync server serves the result (ATRIUM_SYNC_WEB) with its own content security policy. It only
 * serves "/" (index.html, or front.html on its public address), "/sw.js" and "/assets/*", so nothing
 * else may come out of this.
 */
export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  publicDir: resolve(__dirname, 'src/renderer/web-public'),
  plugins: [
    i18n(),
    fonts(),
    react(),
    scanFiles,
    {
      name: 'atrium-web-head',
      transformIndexHtml: {
        order: 'pre',
        handler: (html) =>
          html
            .replace('<!--csp-->', HEAD.join('\n    '))
            .replace('<div id="root"></div>', `<div id="root">${START}</div>`),
      },
    },
    {
      name: 'atrium-web-install',
      apply: 'build',
      async buildStart() {
        ;[start, look] = await Promise.all([
          ownScript('start', 'start'),
          ownScript('look', 'look-first'),
        ])
      },
      generateBundle() {
        for (const { fileName, source } of [
          start,
          look,
          ...manifests,
          ...pictures,
          touchIcon,
          ...icons,
          sharePicture,
        ])
          this.emitFile({ type: 'asset', fileName, source })
      },
      // After Vite, which would look for these files in the source.
      transformIndexHtml: {
        order: 'post',
        handler: (html, { bundle }) => {
          const allBundle = bundle ?? {}
          const interFonts = Object.keys(allBundle).filter((file) =>
            /\/inter-latin-wght-normal-[\w-]+\.woff2$/.test(file),
          )
          const webAppNeeds = Object.values(allBundle)
            .filter((c) => c.type === 'chunk' && (c.name === 'WebApp' || c.isEntry))
            .flatMap((c) => [...needs(allBundle, c.fileName)])
          const criticalSet = new Set<string>([
            ...interFonts,
            ...webAppNeeds,
            ...Object.keys(allBundle).filter((f) => html.includes(`/${f}`)),
          ])
          kept = keptFiles(allBundle, criticalSet)
          const manifestTag = `<link rel="manifest" href="/${manifests[0]?.fileName}" data-colours="${colours.map((c) => c.slice(1)).join(' ')}">`
          const tags: HtmlTagDescriptor[] = [
            // Which build this is (src/lib/webUpdate.ts). The names have the content of the files in them.
            {
              tag: 'meta',
              attrs: {
                name: 'atrium-build',
                content: `${buildId([start.fileName, look.fileName, ...Object.keys(allBundle)])} ${Date.now()}`,
              },
            },
            { tag: 'meta', attrs: { name: 'atrium-files', content: `/${kept.fileName}` } },
            // Known here already, or the texts change their letters after the first picture.
            ...interFonts.map((file) => ({
              tag: 'link',
              attrs: {
                rel: 'preload',
                as: 'font',
                type: 'font/woff2',
                crossorigin: true,
                href: `/${file}`,
              },
            })),
            { tag: 'link', attrs: { rel: 'apple-touch-icon', href: `/${touchIcon.fileName}` } },
            // For the tab in a Safari that does not take the drawing above.
            ...icons.slice(0, 1).map(({ size, fileName }) => ({
              tag: 'link',
              attrs: {
                rel: 'icon',
                type: 'image/png',
                sizes: `${size}x${size}`,
                href: `/${fileName}`,
              },
            })),
          ]
          return {
            // Put manifest + look.js BEFORE the stylesheet so theme/colors + early WS start immediately.
            html: html.replace(
              '<link rel="stylesheet"',
              `${manifestTag}\n    <script src="/${look.fileName}"></script>\n    <link rel="stylesheet"`,
            ),
            tags: [
              ...tags.map((tag) => ({ ...tag, injectTo: 'head' as const })),
              // The list of last time and the connection. After the page, which it draws in.
              {
                tag: 'script',
                attrs: { src: `/${start.fileName}` },
                injectTo: 'body' as const,
              },
            ],
          }
        },
      },
    },
    {
      name: 'atrium-web-pack',
      apply: 'build',
      // The sync server gives these copies to every browser that takes them (syncserver/web.go).
      async writeBundle({ dir }) {
        writeFileSync(join(dir ?? '', kept.fileName), kept.source)
        const indexPath = join(dir ?? '', 'index.html')
        const index = readFileSync(indexPath, 'utf8')
        const front = await frontPage(index, { picture: sharePicture.fileName, alias })
        writeFileSync(join(dir ?? '', 'front.html'), front)
        await compressAssets(join(dir ?? '', 'assets'), [indexPath, join(dir ?? '', 'sw.js')])
      },
    },
  ],
  worker: { plugins: () => [scanNames] },
  define: { 'import.meta.env.VITE_ATRIUM_WEB': 'true' },
  // Read as JSON: much faster than as a script, and every other language than English waits for it.
  json: { namedExports: false, stringify: true },
  resolve: { alias },
  build: {
    outDir: resolve(__dirname, 'out-web'),
    emptyOutDir: true,
    target: 'es2022',
  },
})
