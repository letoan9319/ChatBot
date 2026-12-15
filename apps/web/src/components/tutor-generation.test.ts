import { afterEach, describe, expect, it, vi } from "vitest";
import { GenerationCancelled, generateWithTutor } from "./tutor-generation";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("generateWithTutor polling resilience", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("tolerates transient poll failures, reports live progress, and cleans up temporary conversation", async () => {
    vi.useFakeTimers();
    const partials: string[] = [];
    const statuses: string[] = [];
    const calls: string[] = [];
    let pollCount = 0;

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url}`);
      if (url === "/api/conversations" && method === "POST") {
        return jsonResponse({ id: "conv-temp-1" }, 201);
      }
      if (url === "/api/conversations/conv-temp-1/messages" && method === "POST") {
        return jsonResponse({ id: "job-1" }, 202);
      }
      if (url === "/api/conversations/conv-temp-1/messages" && method === "GET") {
        pollCount += 1;
        if (pollCount === 1) return jsonResponse([{ id: "m1", role: "assistant", content: "Thẻ 1:\nHỏi: A\nĐáp: B", status: "generating" }]);
        if (pollCount === 2) return jsonResponse({ error: "Gateway timeout" }, 503);
        if (pollCount === 3) throw new TypeError("network reset");
        return jsonResponse([{ id: "m1", role: "assistant", content: "Thẻ 1:\nHỏi: A\nĐáp: B\nThẻ 2:\nHỏi: C\nĐáp: D", status: "completed" }]);
      }
      if (url === "/api/conversations/conv-temp-1" && method === "DELETE") {
        return jsonResponse({ deleted: 1 });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    }));

    const promise = generateWithTutor({
      question: "Soạn thẻ",
      onPartial: text => partials.push(text),
      onStatus: status => statuses.push(status),
    });

    await vi.advanceTimersByTimeAsync(2500);
    await vi.advanceTimersByTimeAsync(2500);
    await vi.advanceTimersByTimeAsync(2500);
    await vi.advanceTimersByTimeAsync(2500);

    const result = await promise;
    expect(result.status).toBe("completed");
    expect(partials).toHaveLength(2);
    expect(statuses).toEqual(["generating", "completed"]);
    expect(calls).toContain("DELETE /api/conversations/conv-temp-1");
  });

  it("fails immediately on non-transient poll errors such as 401 and still cleans up", async () => {
    vi.useFakeTimers();
    const calls: string[] = [];

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url}`);
      if (url === "/api/conversations" && method === "POST") return jsonResponse({ id: "conv-temp-2" }, 201);
      if (url === "/api/conversations/conv-temp-2/messages" && method === "POST") return jsonResponse({ id: "job-2" }, 202);
      if (url === "/api/conversations/conv-temp-2/messages" && method === "GET") {
        return jsonResponse({ error: "Vui lòng đăng nhập." }, 401);
      }
      if (url === "/api/conversations/conv-temp-2" && method === "DELETE") return jsonResponse({ deleted: 1 });
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    }));

    const promise = generateWithTutor({ question: "Soạn thẻ" });
    const assertion = expect(promise).rejects.toThrow("Vui lòng đăng nhập.");
    await vi.advanceTimersByTimeAsync(2500);
    await assertion;
    expect(calls.filter(item => item === "GET /api/conversations/conv-temp-2/messages")).toHaveLength(1);
    expect(calls).toContain("DELETE /api/conversations/conv-temp-2");
    expect(GenerationCancelled).toBeDefined();
  });

  it("stops the backend job and cleans up if cancelled immediately after message submission", async () => {
    const calls: string[] = [];
    let cancelled = false;

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url}`);
      if (url === "/api/conversations" && method === "POST") return jsonResponse({ id: "conv-temp-3" }, 201);
      if (url === "/api/conversations/conv-temp-3/messages" && method === "POST") {
        cancelled = true;
        return jsonResponse({ id: "job-3" }, 202);
      }
      if (url === "/api/jobs/job-3/stop" && method === "POST") return jsonResponse({ status: "stopped" });
      if (url === "/api/conversations/conv-temp-3" && method === "DELETE") return jsonResponse({ deleted: 1 });
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    }));

    await expect(
      generateWithTutor({ question: "Soạn bài", isCancelled: () => cancelled }),
    ).rejects.toBeInstanceOf(GenerationCancelled);
    expect(calls).toContain("POST /api/jobs/job-3/stop");
    expect(calls).toContain("DELETE /api/conversations/conv-temp-3");
  });
});
