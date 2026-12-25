// The text of a file dropped on the Scope box: a PDF's words, else the file as it is (.md, .txt, .eml).

export const readable = /\.(pdf|md|markdown|txt|eml)$/i;

export async function fileText(file) {
  if (!/\.pdf$/i.test(file.name)) return file.text();
  // Loaded only when a PDF is dropped.
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdf.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();
  const task = pdf.getDocument({ data: await file.arrayBuffer() });
  const document = await task.promise;
  const pages = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const content = await (await document.getPage(number)).getTextContent();
    pages.push(content.items.map((item) => `${item.str ?? ''}${item.hasEOL ? '\n' : ''}`).join(''));
  }
  await task.destroy();
  return pages.join('\n\n');
}
