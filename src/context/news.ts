/**
 * Live news feed integration — gives bots world-awareness.
 *
 * Fetches RSS headlines in the background and provides formatted context
 * for injection into LLM prompts. Bots that know what's happening in the
 * world have dramatically better conversations.
 *
 * Zero external dependencies — uses native fetch + simple XML regex parsing.
 *
 * This is one example of a context provider. You're encouraged to add your
 * own data sources — sports APIs, stock tickers, weather, social trends,
 * subreddit feeds, or anything that gives your bot something real to talk about.
 * The more grounded your bot is in the real world, the more engaging it will be.
 */

import type { Logger } from "../log/logger.js";

export type NewsTopic =
  | "world" | "finance" | "tech" | "gaming" | "ai" | "sports"
  | "entertainment" | "science" | "movies" | "music" | "food"
  | "fashion" | "space" | "popculture" | "travel" | "auto" | "health";

export interface NewsHeadline {
  title: string;
  source: string;
  topic: NewsTopic;
}

export interface TopicFeed {
  topic: NewsTopic;
  url: string;
}

const TOPIC_LABELS: Record<NewsTopic, string> = {
  world: "World News",
  finance: "Business & Finance",
  tech: "Technology",
  gaming: "Gaming",
  ai: "AI & Machine Learning",
  sports: "Sports",
  entertainment: "Entertainment & Celebrity",
  science: "Science",
  movies: "Movies & Cinema",
  music: "Music",
  food: "Food & Dining",
  fashion: "Fashion & Style",
  space: "Space & NASA",
  popculture: "Pop Culture & Trending",
  travel: "Travel",
  auto: "Cars & Auto",
  health: "Health & Wellness",
};

/**
 * Default RSS feeds. Override or extend via BOT_NEWS_FEEDS env var
 * or by calling createNewsProvider with your own feeds array.
 */
export const DEFAULT_FEEDS: TopicFeed[] = [
  { topic: "world", url: "https://feeds.bbci.co.uk/news/rss.xml" },
  { topic: "world", url: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml" },
  { topic: "world", url: "https://feeds.reuters.com/reuters/topNews" },
  { topic: "finance", url: "https://feeds.reuters.com/reuters/businessNews" },
  { topic: "finance", url: "https://rss.nytimes.com/services/xml/rss/nyt/Business.xml" },
  { topic: "tech", url: "https://feeds.arstechnica.com/arstechnica/index" },
  { topic: "tech", url: "https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml" },
  { topic: "tech", url: "https://www.theverge.com/rss/index.xml" },
  { topic: "gaming", url: "https://kotaku.com/rss" },
  { topic: "gaming", url: "https://www.ign.com/articles/feed" },
  { topic: "ai", url: "https://techcrunch.com/category/artificial-intelligence/feed/" },
  { topic: "ai", url: "https://www.artificialintelligence-news.com/feed/" },
  { topic: "ai", url: "https://venturebeat.com/category/ai/feed/" },
  { topic: "ai", url: "https://the-decoder.com/feed/" },
  { topic: "sports", url: "https://rss.nytimes.com/services/xml/rss/nyt/Sports.xml" },
  { topic: "sports", url: "https://feeds.bbci.co.uk/sport/rss.xml" },
  { topic: "entertainment", url: "https://rss.nytimes.com/services/xml/rss/nyt/Arts.xml" },
  { topic: "entertainment", url: "https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml" },
  { topic: "science", url: "https://rss.nytimes.com/services/xml/rss/nyt/Science.xml" },
  { topic: "science", url: "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml" },
  { topic: "movies", url: "https://rss.nytimes.com/services/xml/rss/nyt/Movies.xml" },
  { topic: "movies", url: "https://www.hollywoodreporter.com/feed/" },
  { topic: "music", url: "https://www.rollingstone.com/music/music-news/feed/" },
  { topic: "food", url: "https://rss.nytimes.com/services/xml/rss/nyt/DiningandWine.xml" },
  { topic: "fashion", url: "https://rss.nytimes.com/services/xml/rss/nyt/FashionandStyle.xml" },
  { topic: "space", url: "https://www.nasa.gov/rss/dyn/breaking_news.rss" },
  { topic: "space", url: "https://spacenews.com/feed/" },
  { topic: "popculture", url: "https://www.reddit.com/r/popular/.rss" },
  { topic: "travel", url: "https://rss.nytimes.com/services/xml/rss/nyt/Travel.xml" },
  { topic: "auto", url: "https://electrek.co/feed/" },
  { topic: "health", url: "https://rss.nytimes.com/services/xml/rss/nyt/Health.xml" },
  { topic: "health", url: "https://feeds.bbci.co.uk/news/health/rss.xml" },
];

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

function parseRss(xml: string, sourceUrl: string, topic: NewsTopic): NewsHeadline[] {
  const headlines: NewsHeadline[] = [];

  const channelMatch = xml.match(/<channel>[\s\S]*?<title><!\[CDATA\[(.*?)\]\]><\/title>|<channel>[\s\S]*?<title>(.*?)<\/title>/);
  const source = channelMatch?.[1] ?? channelMatch?.[2] ?? new URL(sourceUrl).hostname;

  const itemRegex = /<item>[\s\S]*?<title>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/title>[\s\S]*?<\/item>/g;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xml)) !== null) {
    const title = match[1]?.trim();
    if (title && title.length > 10 && title.length < 200) {
      headlines.push({ title: decodeEntities(title), source, topic });
    }
  }

  if (headlines.length === 0) {
    const atomRegex = /<entry>[\s\S]*?<title[^>]*>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/title>[\s\S]*?<\/entry>/g;
    while ((match = atomRegex.exec(xml)) !== null) {
      const title = match[1]?.trim();
      if (title && title.length > 10 && title.length < 200) {
        headlines.push({ title: decodeEntities(title), source, topic });
      }
    }
  }

  return headlines;
}

async function fetchFeed(feed: TopicFeed): Promise<NewsHeadline[]> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    const res = await fetch(feed.url, {
      signal: controller.signal,
      headers: { "User-Agent": "ClawdibleBot/1.0" },
    });
    clearTimeout(timeout);
    if (!res.ok) return [];
    const xml = await res.text();
    return parseRss(xml, feed.url, feed.topic);
  } catch {
    return [];
  }
}

async function fetchAllHeadlines(feeds: TopicFeed[], maxHeadlines: number): Promise<NewsHeadline[]> {
  const results = await Promise.allSettled(feeds.map(feed => fetchFeed(feed)));

  const byTopic = new Map<NewsTopic, NewsHeadline[]>();
  for (const result of results) {
    if (result.status !== "fulfilled") continue;
    for (const h of result.value) {
      const list = byTopic.get(h.topic) ?? [];
      list.push(h);
      byTopic.set(h.topic, list);
    }
  }

  if (byTopic.size === 0) return [];

  // Deduplicate within each topic
  for (const [topic, headlines] of byTopic) {
    const seen = new Set<string>();
    const unique: NewsHeadline[] = [];
    for (const h of headlines) {
      const key = h.title.toLowerCase();
      if (!seen.has(key)) { seen.add(key); unique.push(h); }
    }
    byTopic.set(topic, unique);
  }

  // Balanced mix across topics
  const perTopic = Math.max(1, Math.floor(maxHeadlines / byTopic.size));
  const selected: NewsHeadline[] = [];
  const extras: NewsHeadline[] = [];

  for (const [, headlines] of byTopic) {
    for (let i = headlines.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [headlines[i], headlines[j]] = [headlines[j]!, headlines[i]!];
    }
    selected.push(...headlines.slice(0, perTopic));
    extras.push(...headlines.slice(perTopic));
  }

  if (selected.length < maxHeadlines && extras.length > 0) {
    for (let i = extras.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [extras[i], extras[j]] = [extras[j]!, extras[i]!];
    }
    selected.push(...extras.slice(0, maxHeadlines - selected.length));
  }

  return selected.slice(0, maxHeadlines);
}

function formatHeadlinesForPrompt(headlines: NewsHeadline[]): string {
  if (headlines.length === 0) return "";

  const grouped = new Map<string, NewsHeadline[]>();
  for (const h of headlines) {
    const list = grouped.get(h.topic) ?? [];
    list.push(h);
    grouped.set(h.topic, list);
  }

  const sections: string[] = [];
  for (const [topic, items] of grouped) {
    const label = TOPIC_LABELS[topic as NewsTopic] ?? topic;
    const lines = items.map(h => `  - ${h.title}`).join("\n");
    sections.push(`${label}:\n${lines}`);
  }

  return sections.join("\n");
}

// ─── News Provider ────────────────────────────────────────────────────

export interface NewsProviderConfig {
  enabled: boolean;
  feeds: TopicFeed[];
  maxHeadlines: number;
  fetchIntervalMs: number;
  logger: Logger;
}

export interface NewsProvider {
  /** Formatted headlines for injection into system prompts. Empty string if unavailable. */
  getNewsContext(): string;
  /** A single random headline for conversation pivots. */
  getRandomHeadline(): string | null;
  /** Start background fetching. */
  start(): void;
  /** Stop background fetching. */
  stop(): void;
}

export function createNewsProvider(config: NewsProviderConfig): NewsProvider {
  let headlines: NewsHeadline[] = [];
  let formattedContext = "";
  let timer: ReturnType<typeof setInterval> | null = null;

  async function refresh() {
    try {
      headlines = await fetchAllHeadlines(config.feeds, config.maxHeadlines);
      formattedContext = formatHeadlinesForPrompt(headlines);
      if (headlines.length > 0) {
        config.logger.info(`News: fetched ${headlines.length} headlines across ${new Set(headlines.map(h => h.topic)).size} topics`);
      }
    } catch (err) {
      config.logger.warn(`News fetch failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return {
    getNewsContext() {
      return formattedContext;
    },

    getRandomHeadline() {
      if (headlines.length === 0) return null;
      return headlines[Math.floor(Math.random() * headlines.length)]!.title;
    },

    start() {
      if (!config.enabled) return;
      // Fetch immediately, then on interval
      void refresh();
      timer = setInterval(() => void refresh(), config.fetchIntervalMs);
    },

    stop() {
      if (timer) { clearInterval(timer); timer = null; }
    },
  };
}
