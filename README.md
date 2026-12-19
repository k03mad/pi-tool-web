<p align="center">
  <a href="https://github.com/k03mad/pi-cmd-btw">cmd-btw</a> · <a href="https://github.com/k03mad/pi-cmd-context">cmd-context</a><br>
  <a href="https://github.com/k03mad/pi-prompt-code-audit">prompt-code-audit</a> · <a href="https://github.com/k03mad/pi-prompt-codex-image">prompt-codex-image</a> · <a href="https://github.com/k03mad/pi-prompt-deps-rollout">prompt-deps-rollout</a><br>
  <a href="https://github.com/k03mad/pi-tool-background">tool-background</a> · <a href="https://github.com/k03mad/pi-tool-recall">tool-recall</a> · <a href="https://github.com/k03mad/pi-tool-reload">tool-reload</a> · <a href="https://github.com/k03mad/pi-tool-todo">tool-todo</a> · <strong><code>tool-web</code></strong><br>
  <a href="https://github.com/k03mad/pi-ui-bell">ui-bell</a> · <a href="https://github.com/k03mad/pi-ui-clean-copy">ui-clean-copy</a> · <a href="https://github.com/k03mad/pi-ui-edit">ui-edit</a> · <a href="https://github.com/k03mad/pi-ui-footer">ui-footer</a> · <a href="https://github.com/k03mad/pi-ui-rounded">ui-rounded</a> · <a href="https://github.com/k03mad/pi-ui-shell">ui-shell</a> · <a href="https://github.com/k03mad/pi-ui-sidebar">ui-sidebar</a> · <a href="https://github.com/k03mad/pi-ui-timer">ui-timer</a><br>
  <a href="https://github.com/k03mad/pi-session-name">session-name</a> · <a href="https://github.com/k03mad/pi-session-temp">session-temp</a><br>
  <a href="https://github.com/k03mad/pi-agents-md">agents-md</a> · <a href="https://github.com/k03mad/pi-config-backup">config-backup</a> · <a href="https://github.com/k03mad/pi-openai-fast">openai-fast</a>
</p>

# Pi Tool Web

Search the web and read pages, PDFs and GitHub repositories in [Pi](https://pi.dev).

![Pi runs two web searches and fetches three URLs, showing provider fallback, a cache hit and a GitHub clone](./screenshot.svg)

## Install

```bash
pi install npm:@k03mad/pi-tool-web
```

No API key or browser is required. Git enables local clones. The GitHub CLI (`gh`) is optional.

## Usage

Ask Pi to search for a topic or give it URLs to read. For example:

> Find the latest Node.js release notes and compare them with the previous release. Cite the official docs.

Pi can run up to five searches or fetch up to ten URLs per call. It saves long results locally so it can read the rest without repeating the request.

<details>
<summary>Options for <code>web_search</code> and <code>web_fetch</code></summary>

### `web_search`

Each entry in `queries` returns a cited answer from OpenAI or a list of links and snippets.

- `numResults`: 1–20 per query, default 5.
- `recency`: `day`, `week`, `month` or `year`. Support varies by provider.
- `domains`: include domains or prefix them with `-` to exclude them, e.g. `["nodejs.org", "-github.com"]`.
- `provider`: `auto` tries the configured providers in order. Naming one provider disables fallback.

### `web_fetch`

For each entry in `urls`, `mode` controls how Pi reads web pages:

- `clean` (default) prefers Markdown and tries to remove menus and footers from HTML.
- `full` converts the entire page to Markdown, including menus and footers.
- `raw` returns the original text, including HTML markup.
- `jina` uses an external service to render JavaScript. Use it only for public, non-sensitive URLs.
- `clone` creates a shallow checkout for GitHub repository, directory or file links. Pi returns a local path and preview, and reuses the checkout within the session.

For GitHub links, `clean` and `full` read files, directory listings with a README, and issue or pull request discussions via the GitHub API. Only `clone` runs Git.

- PDFs are processed locally. Set `pages` to a range such as `"1-3, 15"` to read selected pages.
- Images and other binaries are saved to disk. Set `refresh: true` to bypass and update the session cache.

`maxChars` limits the combined results of one call. It defaults to 30,000 characters for search and 50,000 for fetch.

</details>

With [pi-session-temp](https://github.com/k03mad/pi-session-temp), files stay in `$PI_SESSION_TEMP/tool-web/`. Otherwise, Pi uses a session folder in the system temp directory. The extension does not delete saved files automatically.

## Configuration

To override the defaults, add this section to `~/.pi/agent/ext-config.json`:

```json
{
  "tool-web": {
    "providers": ["openai", "exa", "you", "tinyfish", "duckduckgo", "tavily"],
    "openaiFamilies": ["luna", "terra", "sol", "astra"],
    "jinaBlockedDomains": []
  }
}
```

`providers` sets the search order and limits which providers the agent can select. OpenAI requires a supported ChatGPT sign-in in Pi and uses that subscription, even if the current chat uses another provider. Failed requests can send the same query to multiple providers. Keep sensitive data out of searches.

`openaiFamilies` sets the model family priority. Pi selects the newest available model from the first matching family.

### Optional API keys

Set these optional environment variables before starting Pi. Anonymous access may be rate-limited.

| Service     | Environment variable |
| ----------- | -------------------- |
| Exa         | `EXA_API_KEY`        |
| You.com     | `YDC_API_KEY`        |
| TinyFish    | `TINYFISH_API_KEY`   |
| Tavily      | `TAVILY_API_KEY`     |
| Jina Reader | `JINA_API_KEY`       |

Only `mode: "jina"` sends the URL to Jina Reader. Use it only for public, non-sensitive URLs. Set `jinaBlockedDomains` to `["example.com"]` to block that domain and all its subdomains from Jina. This list does not restrict direct fetches or search queries.

## Acknowledgments

Inspired by [@awesamarth](https://github.com/awesamarth)’s [pi-lean-webaccess](https://github.com/awesamarth/pi-lean-webaccess).
