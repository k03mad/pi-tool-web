# Changelog

## [0.2.10]

### Fixed

- `web_search` now sends queries to OpenAI only when the current chat uses `openai` or `openai-codex` with ChatGPT sign-in, even when OpenAI is explicitly requested.

## [0.2.9]

### Changed

- Shortened search queries and URLs now end with a single ellipsis (`…`) in the same color as the text.

## [0.2.8]

### Changed

- Updated development dependencies.

## [0.2.7]

### Changed

- `web_search` and `web_fetch` now use the current Pi rendering API for tool calls, results and execution errors.

## [0.2.6]

### Fixed

- `web_search` now skips empty DuckDuckGo links instead of listing the search page itself as a result.

## [0.2.5]

### Fixed

- `web_fetch` now respects `Cache-Control: no-store` for direct downloads and stops reusing older cached results after a refresh returns that directive.
- When using the GitHub REST API without `gh`, `web_fetch` now warns if the first 100 comments, reviews or files may not be the full list.

## [0.2.4]

### Fixed

- Prevented HTML parser errors from printing stack traces over Pi’s terminal interface during `web_fetch`.

## [0.2.3]

### Changed

- Added Samarth Saxena’s copyright notice to the MIT license and clarified the README credit for `pi-lean-webaccess`.

## [0.2.2]

### Changed

- Shortened the README guidance on GitHub links and reduced the screenshot size.

## [0.2.1]

### Changed

- Updated the README menu, package link and screenshot, and made tool options visible without expanding a section.

## [0.2.0]

### Changed

- **Breaking:** `web_fetch` now defaults to `clean` instead of `auto`. GitHub links use the API by default. Set `mode: "clone"` to get a local checkout of a repository, directory or file. Clone failures no longer fall back to the API.
- Use arrays for `queries`, `urls` and `domains`, and `mode: "raw"` for source text. The tools no longer translate `query`, `url` or `raw` aliases.
- GitHub requests now retry anonymously only when the GitHub CLI is missing or requires login.

## [0.1.8]

### Changed

- Pi’s default system prompt now lists `web_search` and `web_fetch` alongside the built-in tools.

## [0.1.7]

### Changed

- Updated development dependencies.

## [0.1.6]

### Changed

- Shortened the descriptions of `web_search`, `web_fetch` and their parameters to use less context.

## [0.1.5]

### Changed

- The README menu now links to npm packages on npm and repositories on GitHub.

## [0.1.4]

### Changed

- The README and Pi package gallery now share the same SVG screenshot.

## [0.1.3]

### Added

- GitHub clones show progress. If Git is missing, fails or times out, the GitHub API supplies the requested file or directory preview without a local checkout.
- You.com, TinyFish, Tavily and Jina Reader accept optional API keys.
- `openaiFamilies` sets the model family order for searches using a ChatGPT subscription.

### Changed

- Automatic search now tries Tavily last by default.

### Fixed

- Long URLs and search queries no longer clear the card background after the ellipsis.

## [0.1.2]

### Changed

- Simplified search requests and removed redundant copies when processing arguments and results.
- Unified handling of missing settings and GitHub cache files.

## [0.1.1]

### Changed

- Updated development dependencies.

## [0.1.0]

- Initial release.
