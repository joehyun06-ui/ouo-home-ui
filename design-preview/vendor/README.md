# Markdown parser

`markdown-it-15.0.2.min.js` is the unmodified UMD browser bundle from
`markdown-it@15.0.2`, published 2026-09-11. Its MIT license is included.

- Source: https://github.com/markdown-it/markdown-it
- Package: https://registry.npmjs.org/markdown-it/-/markdown-it-15.0.2.tgz
- Package SHA-512: `q4IGxMv56jCqT4OCRCADBoDP3LO4MhmTXjFbphHPXs4g3j9Xg5RDnxqN8IF/3vIWEU+VCnUq+7JUg/cfy2E6Qw==`
- Browser bundle SHA-256: `635972b985228e8af9f0143647c68616b7a3bb09f6946e7e4a52e43dcf5e7be5`

Reproduce with `npm pack markdown-it@15.0.2 --ignore-scripts`, then extract
`package/dist/browser/markdown-it.umd.min.js` and `package/LICENSE`.
The source map is not required or shipped. No runtime CDN or installation is
needed. The PWA precaches this pinned bundle with the renderer and stylesheet.

`message-markdown.js` uses parser tokens, never its HTML renderer. Raw HTML is
disabled; allowed DOM tags and attributes are defined locally. Images in model
Markdown are click-to-open links, not automatic image requests.
