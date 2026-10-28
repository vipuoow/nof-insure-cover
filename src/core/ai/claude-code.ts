import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AiProvider, AiTask } from './provider';

const MAX_WAIT_MS = 30 * 60 * 1000;
let seq = 0; // 같은 밀리초에 두 번 불려도 파일 이름이 겹치지 않게 한다

// 요청 파일(.request.md)을 쓰고, Claude Code가 .answer.json을 만들어 줄 때까지 기다린다.
// 프롬프트 내용은 로그에 남기지 않는다.
export class ClaudeCodeProvider implements AiProvider {
  constructor(private dir = '.ai-inbox', private pollMs = 2000) {}

  async run(task: AiTask, prompt: string): Promise<string> {
    await mkdir(this.dir, { recursive: true });
    const base = join(this.dir, `${Date.now()}-${seq++}-${task}`);
    await writeFile(`${base}.request.md`, prompt);
    const deadline = Date.now() + MAX_WAIT_MS;
    while (Date.now() < deadline) {
      try {
        const text = await readFile(`${base}.answer.json`, 'utf8');
        JSON.parse(text); // 아직 쓰는 중이라 잘린 내용이면 오류 -> 계속 기다림
        return text;
      } catch (e) {
        // 파일 없음(ENOENT)과 쓰는 중(JSON 오류)만 무시, 나머지는 바로 알린다
        if (!(e instanceof SyntaxError) && (e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        await new Promise((r) => setTimeout(r, this.pollMs));
      }
    }
    throw new Error('AI 답을 30분 안에 받지 못했습니다');
  }
}
