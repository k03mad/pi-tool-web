<p align="center">
  <a href="https://github.com/k03mad/pi-cmd-btw">btw</a>
  <a href="https://github.com/k03mad/pi-cmd-context">context</a>&thinsp;│&thinsp;<a href="https://github.com/k03mad/pi-tool-background">background</a>
  <a href="https://github.com/k03mad/pi-tool-recall">recall</a>
  <a href="https://github.com/k03mad/pi-tool-todo">todo</a>
  <strong><code>web</code></strong>&thinsp;│&thinsp;<a href="https://github.com/k03mad/pi-ui-bell">bell</a>
  <a href="https://github.com/k03mad/pi-ui-clean-copy">copy</a>
  <a href="https://github.com/k03mad/pi-ui-edit">edit</a>
  <a href="https://github.com/k03mad/pi-ui-footer">footer</a>
  <a href="https://github.com/k03mad/pi-ui-timer">timer</a>&thinsp;│&thinsp;<a href="https://github.com/k03mad/pi-session-name">name</a>
  <a href="https://github.com/k03mad/pi-session-temp">temp</a>&thinsp;│&thinsp;<a href="https://github.com/k03mad/pi-openai-fast">fast</a>&thinsp;│&thinsp;<a href="https://github.com/k03mad/pi-config-backup">backup</a>&thinsp;│&thinsp;<a href="https://github.com/k03mad/pi-prompt-code-audit">audit</a>
  <a href="https://github.com/k03mad/pi-prompt-codex-image">image</a>
</p>

# Pi Tool Web

Search the web and read pages, PDFs and GitHub repositories in [Pi](https://pi.dev).

![Pi runs two web searches and fetches three URLs, showing provider fallback, a cache hit and a GitHub clone](./screenshot.png)

## Install

```bash
pi install npm:@k03mad/pi-tool-web
```

No API key or browser is required. Git is needed for shallow clones. The GitHub CLI is optional.

## Usage

Ask Pi to search for a topic or give it URLs to read. For example:

> Find the latest Node.js release notes and compare them with the previous release. Cite the official docs.

Pi can run up to five searches or fetch up to ten URLs in parallel. It saves long results locally so it can read the rest without repeating the request.

<details>
<summary>Options for <code>web_search</code> and <code>web_fetch</code></summary>

### `web_search`

Each entry in `queries` returns a cited answer from OpenAI or a list of links and snippets.

- `numResults`: 1–20 per query, default 5.
- `recency`: `day`, `week`, `month` or `year`. Support varies by provider.
- `domains`: include domains or prefix them with `-` to exclude them, e.g. `["nodejs.org", "-github.com"]`.
- `provider`: `auto` tries the configured providers in order. Naming one provider disables fallback.

### `web_fetch`

For each entry in `urls`, `auto` requests Markdown first and extracts the main content from HTML. Use `full` for the whole page as Markdown, `raw` for the original text or `jina` for a public page that needs JavaScript.

- PDFs are processed locally. Set `pages` to a range such as `"1-3, 15"` to read selected pages.
- GitHub repository, directory and file links return a shallow clone path and a preview. Issues and pull requests return the discussion. Use `raw` to skip GitHub handling.
- Images and other binaries are saved to disk. Set `refresh: true` to bypass and update the session cache.

`maxChars` limits the combined results of one call. It defaults to 30,000 characters for search and 50,000 for fetch.

</details>

With [pi-session-temp](https://github.com/k03mad/pi-session-temp), files stay in `$PI_SESSION_TEMP/tool-web/`. Otherwise, Pi uses a session folder in the system temp directory. The extension does not delete saved files automatically.

## Configuration

To override the defaults, add this section to `~/.pi/agent/ext-config.json`:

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
