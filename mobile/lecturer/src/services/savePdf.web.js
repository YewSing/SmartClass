// Browser: downloads the attendance PDF through a temporary link, like saveCsv.web.js does for CSVs.
export async function savePdf(bytes, filename) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
  return `Downloaded ${filename}`
}
