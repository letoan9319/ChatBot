import type { StudyDocument } from "./types";

export const normalizeSearch = (text: string) => text.normalize("NFD").toLowerCase()
  .replace(/\p{M}/gu, "").replace(/đ/g, "d")
  .replace(/([\p{L}])(\d)/gu, "$1 $2").replace(/(\d)([\p{L}])/gu, "$1 $2")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function catalogSearch(query: string, matchPages = true) {
  const plain = query.normalize("NFD").toLowerCase().replace(/\p{M}/gu, "");
  const page = /\btrang\s+(\d+)(?:\s*[-–]\s*(\d+))?\b/u.exec(matchPages ? plain : "");
  const keywords = normalizeSearch(plain.replace(page?.[0] ?? "", ""));
  const numberedWords = [...keywords.matchAll(/(?:^| )([a-z]+ \d+)(?= |$)/g)].map((match) => match[1]);
  const terms = keywords.split(" ").filter(Boolean);
  const firstPage = Number(page?.[1]);
  const lastPage = Number(page?.[2] ?? page?.[1]);
  return {
    page: page && !page[2] ? firstPage : undefined,
    matches(document: StudyDocument, subject: string): boolean {
      const haystack = normalizeSearch([document.name, subject, document.description ?? ""].join(" "));
      if (!numberedWords.every((phrase) => (" " + haystack + " ").includes(" " + phrase + " "))) return false;
      if (!terms.every((term) => /^\d+$/.test(term) ? haystack.split(" ").includes(term) : haystack.includes(term))) {
        return false;
      }
      if (!page) return true;
      return document.file_type === "pdf" && firstPage > 0 && firstPage <= lastPage
        && lastPage <= (document.page_count ?? 100000);
    },
  };
}

export function documentReaderHref(id: string, page?: number, conversation?: string): string {
  const params = new URLSearchParams();
  if (page) params.set("page", String(page));
  if (conversation) params.set("conversation", conversation);
  return "/study/documents/" + id + (params.size ? "?" + params.toString() : "");
}
