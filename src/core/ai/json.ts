// AI 답에서 JSON을 꺼낸다. ```json … ``` 울타리로 감싸 와도 읽는다.
export function parseAiJson(text: string): unknown {
  const t = text.trim();
  const fenced = /^```[a-zA-Z]*\s*\n([\s\S]*?)\n?```$/.exec(t);
  try {
    return JSON.parse(fenced ? fenced[1] : t);
  } catch {
    throw new Error('AI 응답 형식 오류');
  }
}
