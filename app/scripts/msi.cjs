// WiX otherwise spends over two minutes compressing the cabinet at its highest
// level. A smaller LZX window keeps the cabinet compressed and embedded.
const { readFileSync, writeFileSync } = require('node:fs')

exports.default = function compressCabinet(project) {
  const xml = readFileSync(project, 'utf8')
  const fast = xml.replace(/(<MediaTemplate\b[^>]*\bCompressionLevel=)"high"/, '$1"low"')
  if (fast === xml) throw new Error('The WiX cabinet settings have changed')
  writeFileSync(project, fast)
}
