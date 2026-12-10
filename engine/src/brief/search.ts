/**
 * Web search for the facts an owner asks to show but does not give: a chart of a country's solar
 * capacity, the key numbers about a public scheme. What comes back is a source like the owner's own
 * text: the brief may use only figures and words found in it, and the design credits it.
 */

export interface SearchResult {
  title: string;
  url: string;
  /** The parts of the page that answer the query. */
  content: string;
  published?: string;
}

export interface SearchTool {
  readonly name: string;
  search(query: string): Promise<SearchResult[]>;
}

export class SearchError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

export type SearchFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<Response>;

/** Tavily's search API: the page chunks that answer a query, from up to five sources. */
export class TavilySearch implements SearchTool {
  readonly name = "Tavily";
  constructor(
    private readonly apiKey: string,
    private readonly fetcher: SearchFetch = fetch,
  ) {}

  async search(query: string): Promise<SearchResult[]> {
    const res = await this.fetcher("https://api.tavily.com/search", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({
        query: query.slice(0, 400),
        topic: "general",
        // Advanced depth returns the passages that answer the query, where the figures are.
        search_depth: "advanced",
        chunks_per_source: 3,
        max_results: 5,
        include_answer: false,
        include_raw_content: false,
        include_published_date: true,
      }),
    });
    if (res.status === 401 || res.status === 403) throw new SearchError("The web search key was refused: check TAVILY_API_KEY in engine/.env", 401);
    if (res.status === 429 || res.status === 432 || res.status === 433) throw new SearchError("Web search is over its limit for now; try again later, or give the figures yourself", 429);
    if (!res.ok) throw new SearchError(`Web search failed (${res.status})`);
    const body = (await res.json()) as { results?: { title?: string; url?: string; content?: string; published_date?: string | null }[] };
    return (body.results ?? [])
      .filter((r) => r.url && r.content)
      .map((r) => ({ title: (r.title ?? r.url!).trim(), url: r.url!, content: r.content!.trim(), ...(r.published_date ? { published: r.published_date } : {}) }));
  }
}

/** A short name for a source, for the credit line: the site, without "www.". */
export function siteName(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Searches each query, keeps each page once, and numbers them for the model to cite. */
export async function gather(tool: SearchTool, queries: string[], limit = 3): Promise<SearchResult[]> {
  const seen = new Set<string>();
  const found: SearchResult[] = [];
  for (const query of queries.slice(0, limit)) {
    for (const r of await tool.search(query)) {
      if (seen.has(r.url)) continue;
      seen.add(r.url);
      found.push(r);
    }
  }
  return found;
}

/** The sources as the model reads them: numbered, with site, title, date and the passages. */
export function sourcesText(results: SearchResult[]): string {
  return results
    .map((r, i) => `[${i + 1}] ${siteName(r.url)}: ${r.title}${r.published ? ` (${r.published.slice(0, 10)})` : ""}\n${r.url}\n${r.content}`)
    .join("\n\n");
}
