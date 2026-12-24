import { describe, it, expect } from "vitest";
import { buildNewsArticleJsonLd } from "./newsarticle-jsonld";

const base = { url: "https://exemple.test/quinte-plus", headline: "Quinté+", datePublished: "2026-12-24T08:00:00.000Z" };

describe("buildNewsArticleJsonLd", () => {
  it("page entièrement ouverte : déclarée en accès libre", () => {
    expect(buildNewsArticleJsonLd(base).isAccessibleForFree).toBe(true);
    expect(buildNewsArticleJsonLd({ ...base, partieReservee: false }).isAccessibleForFree).toBe(true);
  });
  it("sélection réservée aux abonnés : ni « gratuit », ni « payant »", () => {
    expect("isAccessibleForFree" in buildNewsArticleJsonLd({ ...base, partieReservee: true })).toBe(false);
  });
});
