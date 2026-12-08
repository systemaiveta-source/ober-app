declare module "bun:test" { export const describe: (n: string, f: () => void) => void; export const test: (n: string, f: () => unknown) => void; export const expect: (v: unknown) => any; }
