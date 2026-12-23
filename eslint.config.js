import js from '@eslint/js';

/**
 * ESLint 扁平配置。
 * - 只检查源码 / 脚本 / Electron 主进程；构建产物与原生工程不参与。
 * - 规则刻意放宽：本项目是浏览器 + Node 混合环境，先作为「渐进式护栏」，
 *   默认以 warn 提示而不是阻断（`npm run lint` 不会因历史代码而失败）。
 */
const GLOBALS = {
  // 浏览器
  window: 'readonly',
  document: 'readonly',
  navigator: 'readonly',
  localStorage: 'readonly',
  sessionStorage: 'readonly',
  indexedDB: 'readonly',
  fetch: 'readonly',
  Response: 'readonly',
  Request: 'readonly',
  Headers: 'readonly',
  URL: 'readonly',
  URLSearchParams: 'readonly',
  console: 'readonly',
  performance: 'readonly',
  requestAnimationFrame: 'readonly',
  cancelAnimationFrame: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  AbortController: 'readonly',
  AbortSignal: 'readonly',
  Blob: 'readonly',
  File: 'readonly',
  FileReader: 'readonly',
  Image: 'readonly',
  CustomEvent: 'readonly',
  Event: 'readonly',
  HTMLElement: 'readonly',
  Node: 'readonly',
  ResizeObserver: 'readonly',
  IntersectionObserver: 'readonly',
  matchMedia: 'readonly',
  devicePixelRatio: 'readonly',
  getComputedStyle: 'readonly',
  structuredClone: 'readonly',
  TextEncoder: 'readonly',
  TextDecoder: 'readonly',
  crypto: 'readonly',
  btoa: 'readonly',
  atob: 'readonly',
  // Cloudflare Workers（worker/src 里的代理）
  caches: 'readonly',
  // Node / 构建期
  process: 'readonly',
  Buffer: 'readonly',
  __dirname: 'readonly',
  __filename: 'readonly',
  module: 'writable',
  require: 'readonly',
  global: 'readonly',
  // Vite 注入
  __APP_VERSION__: 'readonly'
};

export default [
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'release/**',
      'site/**',
      'android/**',
      'ios/**',
      '.tmp/**',
      '.video/**',
      'public/**',
      'docs/**'
    ]
  },
  js.configs.recommended,
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: GLOBALS
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': 'warn',
      'no-undef': 'off',
      'no-empty': 'off',
      'no-console': 'off',
      'no-useless-escape': 'off',
      'no-prototype-builtins': 'off',
      'no-control-regex': 'off',
      // 台账生成的 Markdown 里刻意使用全角空格（U+3000）做视觉留白
      'no-irregular-whitespace': [
        'error',
        { skipStrings: true, skipComments: true, skipTemplates: true }
      ]
    }
  },
  {
    files: ['**/*.cjs', 'scripts/**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs'
    }
  }
];
