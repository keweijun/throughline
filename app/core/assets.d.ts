declare module '*.sql' {
  const text: string;
  export default text;
}

// A file imported `with { type: 'file' }` is its path (inside a compiled binary, an embedded file's path).
declare module '*.wasm' {
  const path: string;
  export default path;
}

// Text files read whole (`with { type: 'text' }`): the skill setup installs.
declare module '*.md' {
  const text: string;
  export default text;
}
declare module '*.yaml' {
  const text: string;
  export default text;
}
// Icons setup installs with the launcher (`with { type: 'file' }`: a path).
declare module '*.icns' {
  const path: string;
  export default path;
}
declare module '*.png' {
  const path: string;
  export default path;
}
declare module '*.ico' {
  const path: string;
  export default path;
}
