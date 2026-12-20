import { afterEach, expect, it, vi } from "vitest";
import { xAdapter } from "./x.js";

const parsed = {
  platform: "x" as const, sourceUrl: "https://x.com/alice/status/42", externalId: "42",
  xsecToken: null, shareTitle: null, fixture: false
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("keeps the post and all three context reads on one origin", async () => {
  vi.stubEnv("TWITTER_API_KEY", "legacy");
  vi.stubEnv("X_READ_ORIGIN", "https://read.example/");
  vi.stubEnv("X_READ_KEY", "separate");
  const request = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    expect(url.origin).toBe("https://read.example");
    expect(new Headers(init?.headers).get("X-API-Key")).toBe("separate");
    expect(init?.redirect).toBe("error");
    if (url.pathname === "/twitter/tweets") {
      return Response.json({ tweets: [{ id: "42", text: "#news", author: { userName: "alice" } }] });
    }
    if (url.pathname === "/twitter/user/last_tweets") {
      expect(url.searchParams.get("userName")).toBe("alice");
      return Response.json({ data: { tweets: [{ id: "42" }, { id: "43", text: "related" }] } });
    }
    if (url.pathname === "/twitter/tweet/replies") {
      return Response.json({ tweets: [{ id: "44", text: "reply" }] });
    }
    return new Response(null, { status: 429 });
  });
  vi.stubGlobal("fetch", request);
  const result = await xAdapter.collect(parsed, "test");
  expect(request).toHaveBeenCalledTimes(4);
  expect(result.source?.comments[0]?.text).toBe("reply");
  expect(result.context.authorPosts.map(p => p.title)).toEqual(["related"]);
  expect(result.context.status).toBe("partial");
  expect(result.context.notes).toEqual(["同主题搜索未取得。"]);
});

it.each([["https://read.example", ""], ["", "key"], ["http://read.example", "key"]])(
  "blocks invalid overrides without using the legacy key (%s)", async (origin, key) => {
    vi.stubEnv("TWITTER_API_KEY", "legacy");
    vi.stubEnv("X_READ_ORIGIN", origin);
    vi.stubEnv("X_READ_KEY", key);
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    expect((await xAdapter.collect(parsed, "test")).state).toBe("blocked");
    expect(request).not.toHaveBeenCalled();
  }
);

it("reports a retired legacy lookup before requesting context", async () => {
  vi.stubEnv("TWITTER_API_KEY", "legacy");
  vi.stubEnv("X_READ_ORIGIN", "");
  vi.stubEnv("X_READ_KEY", "");
  const request = vi.fn().mockResolvedValueOnce(new Response(null, { status: 410 }));
  vi.stubGlobal("fetch", request);
  const result = await xAdapter.collect(parsed, "test");
  expect(request).toHaveBeenCalledTimes(1);
  expect(result.state).toBe("blocked");
  expect(result.message).toContain("410");
  expect(request.mock.calls[0]?.[0]).toBe("https://api.twitterapi.io/twitter/tweets?tweet_ids=42");
});
