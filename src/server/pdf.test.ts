import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { openPdf, PdfError } from './pdf';

const load = (name: string) => new Uint8Array(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url)));
const codeOf = (p: Promise<unknown>) => p.then(() => 'ok', (e) => (e instanceof PdfError ? e.code : `other:${e}`));

describe('openPdf', () => {
  it('opens with password and returns pages', async () => {
    const pages = await openPdf(load('locked-sample.pdf'), '900101');
    expect(pages).toHaveLength(3);
    expect(pages[0]).toContain('청 약 서');
    expect(pages[0]).toContain('골절진단담보');
    expect(pages[0].split('\n').length).toBeGreaterThan(1);
  });
  it('NEED_PASSWORD without password', async () => {
    expect(await codeOf(openPdf(load('locked-sample.pdf')))).toBe('NEED_PASSWORD');
  });
  it('WRONG_PASSWORD and message has no password', async () => {
    const err = await openPdf(load('locked-sample.pdf'), '123456').catch((e) => e);
    expect(err).toBeInstanceOf(PdfError);
    expect(err.code).toBe('WRONG_PASSWORD');
    expect(err.message).not.toContain('123456');
  });
  it('NO_TEXT for scanned pdf', async () => {
    expect(await codeOf(openPdf(load('scan-sample.pdf')))).toBe('NO_TEXT');
  });
  it('BROKEN for non-pdf bytes', async () => {
    expect(await codeOf(openPdf(new TextEncoder().encode('not a pdf')))).toBe('BROKEN');
  });
});
