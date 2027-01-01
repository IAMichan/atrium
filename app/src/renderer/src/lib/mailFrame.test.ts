import { describe, expect, it, vi } from 'vitest'
import type { AtriumClient } from '@/api/client'
import { mailHtml } from './mailFrame'

const client = (html: string, type = 'image/png') => {
  const file = vi.fn(async (_id: string, _part: string) => new Blob(['abc'], { type }))
  return { file, client: { mail: { frame: async () => html, file } } as unknown as AtriumClient }
}

describe('a mail in the browser version', () => {
  it('puts its own pictures in the HTML, each asked for once', async () => {
    const at = 'http:///v1/mail/messages/m1/files/2.1?token='
    const { client: c, file } = client(`<img src="${at}"><p style="background:url(${at})">hi</p>`)
    expect(await mailHtml(c, 'm1')).toBe(
      '<img src="data:image/png;base64,YWJj"><p style="background:url(data:image/png;base64,YWJj)">hi</p>',
    )
    expect(file.mock.calls).toEqual([['m1', '2.1']])
  })
  it('skips an oversized picture before reading it and still shows the next one', async () => {
    const fileUrl = 'http:///v1/mail/messages/m1/files/'
    const { client: c, file } = client(
      `<img src="${fileUrl}1?token="><img src="${fileUrl}2?token=">`,
    )
    const large = new Blob([], { type: 'image/png' })
    Object.defineProperty(large, 'size', { value: 31 * 1024 * 1024 })
    const read = vi.spyOn(large, 'arrayBuffer')
    file.mockResolvedValueOnce(large)
    expect(await mailHtml(c, 'm1')).toBe('<img src="data:,"><img src="data:image/png;base64,YWJj">')
    expect(read).not.toHaveBeenCalled()
  })

  it('leaves files of another mail alone, and what is not a picture out', async () => {
    const other = '<img src="http:///v1/mail/messages/m2/files/1?token=">'
    const one = client(other)
    expect(await mailHtml(one.client, 'm1')).toBe(other)
    expect(one.file).not.toHaveBeenCalled()
    const svg = client('<img src="http:///v1/mail/messages/m1/files/1?token=">', 'image/svg+xml')
    expect(await mailHtml(svg.client, 'm1')).toBe('<img src="data:,">')
  })
})
