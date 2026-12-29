// WiX can compress separate cabinets in parallel. Keep its highest compression
// and embed every cabinet so the installer is still a single file.
const { readFileSync, writeFileSync } = require('node:fs')

exports.default = function splitCabinets(project) {
  const xml = readFileSync(project, 'utf8')
  const template = '<MediaTemplate CompressionLevel="high" EmbedCab="yes"'
  if (!xml.includes(template + '/>')) throw new Error('The WiX cabinet settings have changed')
  writeFileSync(project, xml.replace(template, template + ' MaximumUncompressedMediaSize="64"'))
}
