<p align="center">
  <a href="https://github.com/k03mad/pi-cmd-btw">btw</a> · <a href="https://github.com/k03mad/pi-cmd-context">context</a>
  │ <a href="https://github.com/k03mad/pi-tool-background">background</a> · <a href="https://github.com/k03mad/pi-tool-recall">recall</a> · <a href="https://github.com/k03mad/pi-tool-todo">todo</a> · <strong><code>web</code></strong>
  │ <a href="https://github.com/k03mad/pi-ui-bell">bell</a> · <a href="https://github.com/k03mad/pi-ui-clean-copy">copy</a> · <a href="https://github.com/k03mad/pi-ui-edit">edit</a> · <a href="https://github.com/k03mad/pi-ui-footer">footer</a> · <a href="https://github.com/k03mad/pi-ui-timer">timer</a>
  │ <a href="https://github.com/k03mad/pi-session-name">name</a> · <a href="https://github.com/k03mad/pi-session-temp">temp</a>
  │ <a href="https://github.com/k03mad/pi-openai-fast">fast</a>
  │ <a href="https://github.com/k03mad/pi-config-backup">backup</a>
  │ <a href="https://github.com/k03mad/pi-prompt-code-audit">audit</a> · <a href="https://github.com/k03mad/pi-prompt-codex-image">image</a>
</p>

# Pi Tool Web

Search the web and read pages, PDFs and GitHub repositories in [Pi](https://pi.dev). Both tools run requests in parallel and return content in the same call. Long results are saved locally so the agent can read the rest without repeating the request.

![Pi runs two web searches and fetches three URLs, showing provider fallback, a cache hit and a GitHub clone](./screenshot.png)

## Install

```bash
pi install npm:@k03mad/pi-tool-web
```

No API key or browser is required. Git is needed for shallow clones. The GitHub CLI is optional.

## Usage

Ask Pi to search for a topic or give it URLs to read. For example:

> Find the latest Node.js release notes and compare them with the previous release. Cite the official docs.

### `web_search`

Search up to five `queries` per call. Each returns a cited answer from OpenAI or a list of links and snippets. The compact view shows which providers were tried and how long each query took.

- `numResults`: 1–20 per query, default 5.
- `recency`: `day`, `week`, `month` or `year`. Support varies by provider.
- `domains`: include domains or prefix them with `-` to exclude them, e.g. `["nodejs.org", "-github.com"]`.
- `provider`: `auto` tries the configured providers in order. Naming one provider disables fallback.

### `web_fetch`

Read up to ten `urls` per call. `auto` requests Markdown first and extracts the main content from HTML. Use `full` for the whole page as Markdown, `raw` for the original text or `jina` for a public page that needs JavaScript.

- PDFs are processed locally. Set `pages` to a range such as `"1-3, 15"` to read selected pages.
- GitHub repository, directory and file links return a shallow clone path and a preview. Issues and pull requests return the discussion. Use `raw` to skip GitHub handling.
- Images and other binaries are saved to disk. Set `refresh: true` to bypass and update the session cache.

Both tools share `maxChars` across the results of one call: 30,000 characters for search and 50,000 for fetch by default. Files stay under `$PI_SESSION_TEMP/tool-web/` when [pi-session-temp](https://github.com/k03mad/pi-session-temp) is active, otherwise in a session-specific directory under the system temp directory. The extension does not clean up saved files automatically.

## Configuration

No configuration is required. To change the defaults, edit `~/.pi/agent/ext-config.json` and run `/reload`:

```json
{
  "tool-web": {
    "providers": ["openai", "exa", "you", "tinyfish", "tavily", "duckduckgo"],
    "jinaBlockedDomains": []
  }
}
```

`providers` sets the search order and limits which providers the agent can select. OpenAI requires a supported ChatGPT sign-in in Pi and uses that subscription, even if the current chat uses another provider. Exa uses `EXA_API_KEY` when set. Failed requests can send the same query to multiple providers. Keep sensitive data out of searches.

Only `mode: "jina"` sends the URL to Jina Reader. Use it only for public, non-sensitive URLs. Set `jinaBlockedDomains` to `["example.com"]` to block that domain and all its subdomains from Jina. This list does not restrict direct fetches or search queries.

## Acknowledgments

Inspired by [@awesamarth](https://github.com/awesamarth)’s [pi-lean-webaccess](https://github.com/awesamarth/pi-lean-webaccess).
