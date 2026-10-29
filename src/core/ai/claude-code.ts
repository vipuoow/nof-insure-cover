import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AiProvider, AiTask } from './provider';
import { parseAiJson } from './json';

const MAX_WAIT_MS = 30 * 60 * 1000;
let seq = 0; // 같은 밀리초에 두 번 불려도 파일 이름이 겹치지 않게 한다

// 요청 파일(.request.md)을 쓰고, Claude Code가 .answer.json을 만들어 줄 때까지 기다린다.
// 프롬프트 내용은 로그에 남기지 않는다.
export class ClaudeCodeProvider implements AiProvider {
  // settleMs: 읽히지 않는 답이 이 시간 동안 그대로면 다 쓴 것으로 보고 바로 알린다
  constructor(private dir = '.ai-inbox', private pollMs = 2000, private settleMs = 5000) {}

  async run(task: AiTask, prompt: string): Promise<string> {
    await mkdir(this.dir, { recursive: true });
    const base = join(this.dir, `${Date.now()}-${seq++}-${task}`);
    await writeFile(`${base}.request.md`, prompt);
    const deadline = Date.now() + MAX_WAIT_MS;
    let last: string | null = null;
    let since = 0;
    while (Date.now() < deadline) {
      let text: string | null = null;
      try {
        text = await readFile(`${base}.answer.json`, 'utf8');
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; // 파일 없음만 기다린다
      }
      if (text !== null) {
        try {
          parseAiJson(text);
          return text;
        } catch {
          // 쓰는 중이면 내용이 바뀐다. 그대로 settleMs가 지나면 JSON이 아닌 답이다
          if (text !== last) [last, since] = [text, Date.now()];
          else if (Date.now() - since >= this.settleMs) throw new Error('AI 답이 JSON 형식이 아닙니다');
        }
      }
      await new Promise((r) => setTimeout(r, this.pollMs));
    }
    throw new Error('AI 답을 30분 안에 받지 못했습니다');
  }
}
