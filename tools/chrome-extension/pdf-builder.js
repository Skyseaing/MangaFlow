// 生成一个最小可用的 PDF（PDF 1.4）：每页一张 JPEG（DCTDecode）。
// 不依赖任何第三方库，可在扩展的 Service Worker 里直接跑。
// pages: [{ data: Uint8Array (JPEG 字节), w: number, h: number }]
;(function () {
  const PX_TO_PT = 72 / 96

  function buildPdf(pages) {
    if (!pages || !pages.length) throw new Error('没有可写入 PDF 的图片')

    const enc = new TextEncoder()
    const out = []
    let pos = 0
    const offsets = [] // 对象号 -> 字节偏移

    const putStr = (s) => {
      const b = enc.encode(s)
      out.push(b)
      pos += b.length
    }
    const putBytes = (b) => {
      out.push(b)
      pos += b.length
    }
    const startObj = (n) => {
      offsets[n] = pos
      putStr(n + ' 0 obj\n')
    }
    const endObj = () => putStr('endobj\n')

    putStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')

    const n = pages.length

    // 1: Catalog
    startObj(1)
    putStr('<< /Type /Catalog /Pages 2 0 R >>\n')
    endObj()

    // 2: Pages
    startObj(2)
    const kids = []
    for (let i = 0; i < n; i++) kids.push(3 + i * 3 + ' 0 R')
    putStr('<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + n + ' >>\n')
    endObj()

    for (let i = 0; i < n; i++) {
      const p = pages[i]
      const pageNo = 3 + i * 3
      const contentNo = pageNo + 1
      const imgNo = pageNo + 2
      const pageW = Math.max(1, p.w * PX_TO_PT)
      const pageH = Math.max(1, p.h * PX_TO_PT)
      const content = 'q ' + pageW + ' 0 0 ' + pageH + ' 0 0 cm /Im0 Do Q'
      const contentLen = enc.encode(content).length

      // Page
      startObj(pageNo)
      putStr(
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' +
          pageW +
          ' ' +
          pageH +
          '] /Resources << /XObject << /Im0 ' +
          imgNo +
          ' 0 R >> >> /Contents ' +
          contentNo +
          ' 0 R >>\n'
      )
      endObj()

      // Content stream
      startObj(contentNo)
      putStr('<< /Length ' + contentLen + ' >>\nstream\n' + content + '\nendstream\n')
      endObj()

      // Image XObject（JPEG 用 DCTDecode 直接嵌入）
      startObj(imgNo)
      putStr(
        '<< /Type /XObject /Subtype /Image /Width ' +
          p.w +
          ' /Height ' +
          p.h +
          ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' +
          p.data.length +
          ' >>\nstream\n'
      )
      putBytes(p.data)
      putStr('\nendstream\n')
      endObj()
    }

    // 对象编号：1 = Catalog，2 = Pages，之后每页 3 个（Page / Content / Image）
    const objectCount = 2 + n * 3
    const size = objectCount + 1
    const xrefStart = pos
    putStr('xref\n0 ' + size + '\n')
    putStr('0000000000 65535 f \n')
    for (let i = 1; i <= objectCount; i++) {
      putStr(String(offsets[i]).padStart(10, '0') + ' 00000 n \n')
    }
    putStr('trailer\n<< /Size ' + size + ' /Root 1 0 R >>\nstartxref\n' + xrefStart + '\n%%EOF\n')

    const len = out.reduce((sum, b) => sum + b.length, 0)
    const buf = new Uint8Array(len)
    let o = 0
    for (const b of out) {
      buf.set(b, o)
      o += b.length
    }
    return buf
  }

  self.ComicPDF = { buildPdf }
})()
