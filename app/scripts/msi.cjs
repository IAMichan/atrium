// WiX otherwise spends over two minutes compressing the cabinet at its highest
// level. MSZIP keeps it compressed, embedded and readable by Windows Installer.
const { readFileSync, writeFileSync } = require('node:fs')

exports.default = function compressCabinet(project) {
  const xml = readFileSync(project, 'utf8')
  const fast = xml.replace(/(<MediaTemplate\b[^>]*\bCompressionLevel=)"high"/, '$1"mszip"')
  if (fast === xml) throw new Error('The WiX cabinet settings have changed')
  writeFileSync(project, fast)
}
