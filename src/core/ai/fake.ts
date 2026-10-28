import type { AiProvider, AiTask } from './provider';

// 시험·기본값용: 미리 정한 답을 그대로 돌려준다
export class FakeProvider implements AiProvider {
  constructor(private answers: Partial<Record<AiTask, string>>) {}
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async run(task: AiTask, _prompt?: string): Promise<string> {
    const a = this.answers[task];
    if (a === undefined) throw new Error(`준비된 답이 없습니다: ${task}`);
    return a;
  }
}
