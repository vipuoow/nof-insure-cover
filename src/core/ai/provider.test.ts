import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getProvider } from './provider';
import { FakeProvider } from './fake';
import { ClaudeCodeProvider } from './claude-code';

describe('getProvider', () => {
  it('api는 비용 승인 전 거부', () => {
    expect(() => getProvider('api')).toThrow('비용 승인');
  });
  it('알 수 없는 값은 오류', () => {
    expect(() => getProvider('뭔가')).toThrow();
  });
  it('fake는 FakeProvider', () => {
    expect(getProvider('fake')).toBeInstanceOf(FakeProvider);
  });
});

describe('FakeProvider', () => {
  it('준비된 답을 돌려준다', async () => {
    expect(await new FakeProvider({ judge: '{"a":1}' }).run('judge', 'x')).toBe('{"a":1}');
  });
});

describe('ClaudeCodeProvider', () => {
  it('답 파일이 생기면 내용을 돌려준다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ai-inbox-'));
    const p = new ClaudeCodeProvider(dir, 10);
    const result = p.run('judge', '프롬프트');
    let req: string | undefined;
    while (!(req = readdirSync(dir).find((f) => f.endsWith('-judge.request.md')))) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(readFileSync(join(dir, req), 'utf8')).toContain('프롬프트');
    writeFileSync(join(dir, req.replace('.request.md', '.answer.json')), '{"ok":true}');
    expect(await result).toBe('{"ok":true}');
  });

  const waitReq = async (dir: string) => {
    let req: string | undefined;
    while (!(req = readdirSync(dir).find((f) => f.endsWith('.request.md')))) {
      await new Promise((r) => setTimeout(r, 5));
    }
    return req;
  };

  it('잘린 JSON은 무시하고 완성될 때까지 기다린다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ai-inbox-'));
    const result = new ClaudeCodeProvider(dir, 10).run('judge', 'x');
    const ans = join(dir, (await waitReq(dir)).replace('.request.md', '.answer.json'));
    writeFileSync(ans, '{"ok":');
    await new Promise((r) => setTimeout(r, 50));
    writeFileSync(ans, '{"ok":true}');
    expect(await result).toBe('{"ok":true}');
  });

  it('ENOENT 외 오류는 바로 던진다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ai-inbox-'));
    const result = new ClaudeCodeProvider(dir, 10).run('judge', 'x');
    const ans = join(dir, (await waitReq(dir)).replace('.request.md', '.answer.json'));
    mkdirSync(ans);
    await expect(result).rejects.toThrow();
  });

  it('울타리로 감싼 답도 받아들인다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ai-inbox-'));
    const result = new ClaudeCodeProvider(dir, 10).run('judge', 'x');
    writeFileSync(join(dir, (await waitReq(dir)).replace('.request.md', '.answer.json')), '```json\n{"ok":true}\n```');
    expect(await result).toContain('"ok":true');
  });

  it('다 쓴 답이 JSON이 아니면 30분 기다리지 않고 바로 알린다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ai-inbox-'));
    const result = new ClaudeCodeProvider(dir, 10, 50).run('judge', 'x');
    writeFileSync(join(dir, (await waitReq(dir)).replace('.request.md', '.answer.json')), '보장됩니다');
    await expect(result).rejects.toThrow('AI 답이 JSON 형식이 아닙니다');
  });

  it('같은 밀리초에 두 번 불려도 요청 파일이 겹치지 않는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ai-inbox-'));
    const p = new ClaudeCodeProvider(dir, 10);
    void p.run('judge', 'a').catch(() => {});
    void p.run('judge', 'b').catch(() => {});
    await new Promise((r) => setTimeout(r, 100));
    expect(readdirSync(dir)).toHaveLength(2);
  });
});
