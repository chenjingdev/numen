// A deliberately small presentation helper. Runtime status never depends on
// this heuristic; it is used only for the compact Node preview.
const ANSI = /[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d\/#&.:=?%@~_]+)*)?\u0007)|(?:(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g

export function lastMeaningfulLine(data: string): string {
  const clean = data
    .replace(ANSI, '')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1)
  return (clean || '출력을 기다리는 중…').slice(-180)
}
