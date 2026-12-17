import { afterEach, describe, expect, it, vi } from "vitest";
import {
  callDeployDirect,
  DEPLOY_STRUCTURED_MAX_TOKENS,
  DeployDirectError,
  isConceptRequest,
  isExerciseRequest,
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

  it("detects structured study prompts and scores matching chunks", async () => {
    const { cardPrompt, quizPrompt } = await import("./self-study-ai");
    expect(isStructuredStudyPrompt("Tạo 10 thẻ:\nThẻ 1\nMặt trước: A\nMặt sau: B")).toBe(true);
    expect(isStructuredStudyPrompt(cardPrompt("Ôn tập cuối kỳ", "", 30, false, [], "hard"))).toBe(true);
    expect(isStructuredStudyPrompt(quizPrompt("Đạo hàm và vi phân", "calculus", 15, false, "easy"))).toBe(true);
    expect(isStructuredStudyPrompt("Giải giúp mình câu này: cho hàm số y = x^3 - 3x")).toBe(false);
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

  it("scales reasoning effort by difficulty, keeps selected document chunks, and uses expanded token budget for structured study prompts", async () => {
    process.env.DEPLOY_API_KEY = "deploy-secret";
    const capturedBodies: Array<{
      reasoning_effort?: string;
      max_completion_tokens?: number;
      messages?: Array<{ role: string; content: string }>;
    }> = [];
    const mockFetch: typeof fetch = vi.fn(async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "Thẻ 1:\nHỏi: A\nĐáp: B" }, finish_reason: "stop" }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const sampleChunks = [
      {
        id: "chunk-1",
        document_id: "doc-1",
        document_name: "AI_Notes.pdf",
        content: "Cơ chế Self-Attention tính trọng số giữa các token bằng Q, K, V.",
        page: 12,
        section: "Transformer",
        paragraph: 1,
      },
    ];

    await callDeployDirect({
      question: "Soạn 10 thẻ ghi nhớ về chủ đề Transformer.\nMức độ: Dễ.\nThẻ 1:\nHỏi: ...\nĐáp: ...",
      history: [],
      chunks: sampleChunks,
      fetchImpl: mockFetch,
    });
    expect(capturedBodies[0]?.reasoning_effort).toBe("none");
    expect(capturedBodies[0]?.max_completion_tokens).toBe(16384);
    expect(capturedBodies[0]?.messages?.[1]?.content).toContain("AI_Notes.pdf");

    await callDeployDirect({
      question: "Soạn 10 thẻ ghi nhớ về chủ đề Transformer.\nMức độ: Trung bình.\nThẻ 1:\nHỏi: ...\nĐáp: ...",
      history: [],
      chunks: [],
      fetchImpl: mockFetch,
    });
    expect(capturedBodies[1]?.reasoning_effort).toBe("low");
    expect(capturedBodies[1]?.max_completion_tokens).toBe(16384);

    await callDeployDirect({
      question: "Soạn 15 câu trắc nghiệm về chủ đề Transformer.\nMức độ: Khó.\nCâu 1: ...",
      history: [],
      chunks: [],
      fetchImpl: mockFetch,
    });
    expect(capturedBodies[2]?.reasoning_effort).toBe("medium");
    expect(capturedBodies[2]?.max_completion_tokens).toBe(16384);
  });

  it("enforces non-spoiler guidance for exercise help requests and image problems while keeping concept prompts concise", async () => {
    process.env.DEPLOY_API_KEY = "deploy-secret";
    expect(isExerciseRequest("Làm cho tôi câu này")).toBe(true);
    expect(isConceptRequest("Làm cho tôi câu này")).toBe(false);
    expect(isConceptRequest("Định nghĩa đạo hàm là gì?")).toBe(true);

    const bodies: Array<{ messages: Array<{ role: string; content: unknown }> }> = [];
    const mockFetch: typeof fetch = vi.fn(async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "Gợi ý bước 1." }, finish_reason: "stop" }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const pngBase64 = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(24, 1),
    ]).toString("base64");

    await callDeployDirect({
      question: "Làm cho tôi câu này",
      history: [],
      chunks: [],
      image: { base64: pngBase64, mime: "image/png" },
      fetchImpl: mockFetch,
    });
    const exSys = String(bodies[0].messages[0].content);
    const exUser = (bodies[0].messages[1].content as Array<{ text: string }>)[0].text;
    expect(exSys).toContain("tuyệt đối không giải trọn bài, không tiết lộ giá trị cuối");
    expect(exUser).toContain("tuyệt đối không tính ra kết quả cuối");

    await callDeployDirect({
      question: "Định nghĩa đạo hàm là gì?",
      history: [],
      chunks: [],
      fetchImpl: mockFetch,
    });
    const conceptSys = String(bodies[1].messages[0].content);
    expect(conceptSys).toContain("Đây là câu hỏi khái niệm");
    expect(conceptSys).not.toContain("không giải trọn bài");
  });

  it("retries structured generation with reasoning_effort=none and 8192 tokens when Deploy returns empty content + reasoning_content", async () => {
    process.env.DEPLOY_API_KEY = "deploy-secret";
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const capturedBodies: Array<{ reasoning_effort?: string; max_completion_tokens?: number }> = [];
    const mockFetch: typeof fetch = vi.fn(async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body)));
      if (capturedBodies.length === 1) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: { content: null, reasoning_content: "Thinking for too long..." },
                finish_reason: "length",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: { content: "Câu 1: Ma trận đơn vị là gì?\nA. ...\nB. ...\nC. ...\nD. ...\nĐáp án: A\nGiải thích: ..." },
              finish_reason: "stop",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    try {
      const result = await callDeployDirect({
        question: "Soạn 20 câu trắc nghiệm về \"Ôn tập chương 2 đại số\", môn Đại số tuyến tính.\nMức độ: Trung bình.\nCâu 1: ...",
        history: [],
        chunks: [],
        fetchImpl: mockFetch,
      });

      expect(result.content).toContain("Câu 1: Ma trận đơn vị là gì?");
      expect(capturedBodies).toHaveLength(2);
      expect(capturedBodies[0]).toMatchObject({ reasoning_effort: "low", max_completion_tokens: 16384 });
      expect(capturedBodies[1]).toMatchObject({ reasoning_effort: "none", max_completion_tokens: 8192 });
      expect(warnSpy).toHaveBeenCalledTimes(1);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("extracts array-of-parts content and surfaces inline HTTP 200 upstream error messages", async () => {
    process.env.DEPLOY_API_KEY = "deploy-secret";
    const partsFetch: typeof fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: { content: [{ type: "text", text: "Câu 1: Định thức cấp 2?" }] },
              finish_reason: "stop",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const okResult = await callDeployDirect({
      question: "Soạn 5 câu trắc nghiệm về Định thức.\nMức độ: Dễ.\nCâu 1: ...",
      history: [],
      chunks: [],
      fetchImpl: partsFetch,
    });
    expect(okResult.content).toBe("Câu 1: Định thức cấp 2?");

    const upstreamErrFetch: typeof fetch = vi.fn(async () =>
      new Response(JSON.stringify({ error: { message: "Upstream busy" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    await expect(
      callDeployDirect({
        question: "Soạn 5 câu trắc nghiệm về Định thức.\nMức độ: Dễ.\nCâu 1: ...",
        history: [],
        chunks: [],
        fetchImpl: upstreamErrFetch,
      }),
    ).rejects.toThrow("Upstream busy");
  });
});
