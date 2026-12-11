export const g: any = globalThis as any;

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => g.setTimeout(resolve, ms));
}
