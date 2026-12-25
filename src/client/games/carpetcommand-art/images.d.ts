// Carpet Command sprites are PNG files; this tells TypeScript that importing one gives its URL.
declare module '*.png' {
  const src: string;
  export default src;
}
