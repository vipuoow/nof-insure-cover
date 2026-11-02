import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { getDocument, PasswordResponses } from 'pdfjs-dist/legacy/build/pdf.mjs';

// 한글 글꼴 글자표(CMap)가 있어야 한글이 빠지지 않는다
const PDFJS_DIR = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const CMAP_URL = join(PDFJS_DIR, 'cmaps') + '/';
const FONT_URL = join(PDFJS_DIR, 'standard_fonts') + '/';

export type PdfErrorCode = 'NEED_PASSWORD' | 'WRONG_PASSWORD' | 'NO_TEXT' | 'BROKEN';
const MESSAGES: Record<PdfErrorCode, string> = {
  NEED_PASSWORD: '비밀번호가 필요한 파일이에요',
  WRONG_PASSWORD: '비밀번호가 맞지 않아요',
  NO_TEXT: '글자가 없는 파일이에요 (사진으로 찍은 파일)',
  BROKEN: 'PDF 파일을 열지 못했어요',
};
export class PdfError extends Error {
  constructor(public code: PdfErrorCode) { super(MESSAGES[code]); }
}

// PDF를 열어 쪽마다 글자를 돌려준다. 비밀번호는 어디에도 남기지 않는다
export async function openPdf(bytes: Uint8Array, password?: string): Promise<string[]> {
  // pdf.js가 받은 배열을 넘겨받아 비우므로 복사본을 준다
  const task = getDocument({ data: bytes.slice(), password, verbosity: 0, isEvalSupported: false, cMapUrl: CMAP_URL, cMapPacked: true, standardFontDataUrl: FONT_URL });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    const code = (e as { name?: string; code?: number }).name === 'PasswordException'
      ? ((e as { code?: number }).code === PasswordResponses.INCORRECT_PASSWORD ? 'WRONG_PASSWORD' : 'NEED_PASSWORD')
      : 'BROKEN';
    await task.destroy();
    throw new PdfError(code);
  }
  try {
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const { items } = await (await doc.getPage(i)).getTextContent();
      pages.push(items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : '') : '')).join(''));
    }
    if (pages.join('').replace(/\s/g, '').length < 20) throw new PdfError('NO_TEXT');
    return pages;
  } finally {
    await task.destroy();
  }
}
