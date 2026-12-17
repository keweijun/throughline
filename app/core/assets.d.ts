declare module '*.sql' {
  const text: string;
  export default text;
}

// A file imported `with { type: 'file' }` is its path (inside a compiled binary, an embedded file's path).
declare module '*.wasm' {
  const path: string;
  export default path;
}
