[cmd-btw](https://github.com/k03mad/pi-cmd-btw/blob/master/README.md) · [cmd-context](https://github.com/k03mad/pi-cmd-context/blob/master/README.md)\
[prompt-code-audit](https://github.com/k03mad/pi-prompt-code-audit/blob/master/README.md) · [prompt-codex-image](https://github.com/k03mad/pi-prompt-codex-image/blob/master/README.md) · [prompt-deps-rollout](https://github.com/k03mad/pi-prompt-deps-rollout/blob/master/README.md)\
[tool-background](https://github.com/k03mad/pi-tool-background/blob/master/README.md) · [tool-reload](https://github.com/k03mad/pi-tool-reload/blob/master/README.md) · [tool-subagent](https://github.com/k03mad/pi-tool-subagent/blob/master/README.md) · [tool-todo](https://github.com/k03mad/pi-tool-todo/blob/master/README.md) · **`tool-web`**\
[ui-bell](https://github.com/k03mad/pi-ui-bell/blob/master/README.md) · [ui-clean-copy](https://github.com/k03mad/pi-ui-clean-copy/blob/master/README.md) · [ui-edit](https://github.com/k03mad/pi-ui-edit/blob/master/README.md) · [ui-editor](https://github.com/k03mad/pi-ui-editor/blob/master/README.md) · [ui-footer](https://github.com/k03mad/pi-ui-footer/blob/master/README.md) · [ui-rounded](https://github.com/k03mad/pi-ui-rounded/blob/master/README.md) · [ui-shell](https://github.com/k03mad/pi-ui-shell/blob/master/README.md) · [ui-sidebar](https://github.com/k03mad/pi-ui-sidebar/blob/master/README.md)\
[session-memory](https://github.com/k03mad/pi-session-memory/blob/master/README.md) · [session-name](https://github.com/k03mad/pi-session-name/blob/master/README.md) · [session-temp](https://github.com/k03mad/pi-session-temp/blob/master/README.md)\
[agents-md](https://github.com/k03mad/pi-agents-md/blob/master/README.md) · [config-backup](https://github.com/k03mad/pi-config-backup/blob/master/README.md) · [openai-fast](https://github.com/k03mad/pi-openai-fast/blob/master/README.md)

# [Pi Tool Web](https://pi.dev/packages/@k03mad/pi-tool-web)

Search the web and read pages, PDFs and GitHub repositories in [Pi](https://pi.dev).

![Pi runs two web searches and fetches three URLs, showing provider fallback, a cache hit and a GitHub repository](https://raw.githubusercontent.com/k03mad/pi-tool-web/master/screenshot.svg)

## Install

```bash
pi install npm:@k03mad/pi-tool-web
```

No API key or browser is required. Git enables local clones. The GitHub CLI (`gh`) is optional.

## Usage

Ask Pi to search for a topic or give it URLs to read. For example:

> Find the latest Node.js release notes and compare them with the previous release. Cite the official docs.

Pi can run up to five searches or fetch up to ten URLs per call. It saves long results locally so it can read the rest without repeating the request.

## Tool options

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

For GitHub links, `clean` and `full` read files, directory listings with a README, and issue or pull request discussions via the GitHub API.

- PDFs are processed locally. Set `pages` to a range such as `"1-3, 15"` to read selected pages.
- Images and other binaries are saved to disk. Set `refresh: true` to bypass and update the session cache.

`maxChars` limits the combined results of one call. It defaults to 30,000 characters for search and 50,000 for fetch.

With [pi-session-temp](https://github.com/k03mad/pi-session-temp/blob/master/README.md), files stay in `$PI_SESSION_TEMP/tool-web/`. Otherwise, Pi uses a session folder in the system temp directory. The extension does not delete saved files automatically.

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

`providers` sets the search order and limits which providers the agent can select. OpenAI search requires an `openai` or `openai-codex` chat with ChatGPT sign-in. It can use either provider’s subscription for the search. Failed requests can send the same query to multiple providers. Keep sensitive data out of searches.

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

Based in part on [@awesamarth](https://github.com/awesamarth)’s [pi-lean-webaccess](https://github.com/awesamarth/pi-lean-webaccess).
