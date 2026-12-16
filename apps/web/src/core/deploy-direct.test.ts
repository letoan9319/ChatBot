import { afterEach, describe, expect, it, vi } from "vitest";
import {
  callDeployDirect,
  DEPLOY_STRUCTURED_MAX_TOKENS,
  DeployDirectError,
  isStructuredStudyPrompt,
  selectRelevantChunks,
  validateImageAttachment,
} from "./deploy-direct";

const originalKey = process.env.DEPLOY_API_KEY;
const originalEffort = process.env.DEPLOY_REASONING_EFFORT;

afterEach(() => {
  if (originalKey === undefined) delete process.env.DEPLOY_API_KEY;
  else process.env.DEPLOY_API_KEY = originalKey;
  if (originalEffort === undefined) delete process.env.DEPLOY_REASONING_EFFORT;
  else process.env.DEPLOY_REASONING_EFFORT = originalEffort;
});

describe("deploy-direct helpers", () => {
  it("validates raster image magic bytes and rejects spoofing", () => {
    const validPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(24, 1),
    ]).toString("base64");
    expect(() => validateImageAttachment({ base64: validPng, mime: "image/png" })).not.toThrow();

    expect(() =>
      validateImageAttachment({ base64: validPng, mime: "image/jpeg" }),
    ).toThrowError(DeployDirectError);

    expect(() =>
      validateImageAttachment({ base64: "not-base64!", mime: "image/png" }),
    ).toThrowError(DeployDirectError);
  });

  it("detects structured study prompts and scores matching chunks", () => {
    expect(isStructuredStudyPrompt("Tạo 10 thẻ:\nThẻ 1\nMặt trước: A\nMặt sau: B")).toBe(true);
    expect(isStructuredStudyPrompt("Giải thích tích phân từng phần")).toBe(false);

    const chunks = Array.from({ length: 10 }, (_, idx) => ({
      id: `chunk-${idx}`,
      document_id: "doc-1",
      document_name: "Giải tích.pdf",
      content: idx === 7 ? "Định lý Lagrange và đạo hàm cấp hai liên tục." : `Đoạn văn số ${idx}`,
      page: idx + 1,
      section: null,
      paragraph: idx,
    }));
    const picked = selectRelevantChunks("Giải thích định lý Lagrange", chunks, 3);
    expect(picked).toHaveLength(3);
    expect(picked[0].id).toBe("chunk-7");
  });

  it("sends multimodal image_url payload directly to Deploy API and handles citations", async () => {
    process.env.DEPLOY_API_KEY = "deploy-secret";
    process.env.DEPLOY_REASONING_EFFORT = "medium";

    const capturedBodies: Array<{
      messages?: Array<{ role: string; content: unknown }>;
      reasoning_effort?: string;
    }> = [];
    const mockFetch: typeof fetch = vi.fn(async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: { content: "Từ ảnh và tài liệu [S1], giá trị $x = 3$." },
              finish_reason: "stop",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const pngBase64 = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(24, 1),
    ]).toString("base64");

    const result = await callDeployDirect({
      question: "Giải phương trình trong ảnh",
      history: [
        { id: "prev-1", role: "user", content: "Chào bạn", sequence: 1 },
        { id: "curr-1", role: "user", content: "Giải phương trình trong ảnh", sequence: 2 },
      ],
      chunks: [
        {
          id: "c-1",
          document_id: "d-1",
          document_name: "Toán 1.pdf",
          content: "Quy tắc chuyển vế đổi dấu",
          page: 5,
          section: null,
          paragraph: 1,
        },
      ],
      subject: "calculus",
      image: { base64: pngBase64, mime: "image/png" },
      excludeMessageId: "curr-1",
      fetchImpl: mockFetch,
    });

    expect(result.content).toContain("$x = 3$");
    expect(result.usedSources).toEqual([{ label: "S1", chunk_id: "c-1", document_id: "d-1" }]);
    const sentMessages = capturedBodies[0]?.messages ?? [];
    // System + 1 prior user message (curr-1 excluded) + 1 current multimodal user message.
    expect(sentMessages).toHaveLength(3);
    expect(Array.isArray(sentMessages[2].content)).toBe(true);
    expect((sentMessages[2].content as Array<{ type: string }>)[1].type).toBe("image_url");
    expect(capturedBodies[0]?.reasoning_effort).toBe("medium");
  });

  it("uses low reasoning and high token budget for structured study prompts", async () => {
    process.env.DEPLOY_API_KEY = "deploy-secret";
    const capturedBodies: Array<{ reasoning_effort?: string; max_completion_tokens?: number }> = [];
    const mockFetch: typeof fetch = vi.fn(async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "Thẻ 1\nMặt trước: A\nMặt sau: B" }, finish_reason: "stop" }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    await callDeployDirect({
      question: "Tạo 5 thẻ:\nThẻ 1\nMặt trước: ...\nMặt sau: ...",
      history: [],
      chunks: [],
      fetchImpl: mockFetch,
    });

    expect(capturedBodies[0]?.reasoning_effort).toBe("low");
    expect(capturedBodies[0]?.max_completion_tokens).toBe(DEPLOY_STRUCTURED_MAX_TOKENS);
  });
});
