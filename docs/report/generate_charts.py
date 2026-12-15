"""Generate publication-quality Vietnamese benchmark charts for the LearnStep LaTeX report."""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np


REPO_ROOT = Path(__file__).resolve().parents[2]
EVAL_DIR = REPO_ROOT / ".evaluation"
FIGURES_DIR = Path(__file__).resolve().parent / "figures"

plt.rcParams.update({
    "font.family": "DejaVu Sans",
    "font.size": 10,
    "axes.titlesize": 11.5,
    "axes.titleweight": "bold",
    "axes.labelsize": 10,
    "xtick.labelsize": 9.2,
    "ytick.labelsize": 9.2,
    "legend.fontsize": 9,
    "figure.facecolor": "white",
    "axes.facecolor": "white",
    "axes.edgecolor": "#cbd5e1",
    "axes.linewidth": 0.8,
})

COLOR_BASELINE = "#94a3b8"
COLOR_V2 = "#2563eb"
COLOR_FINETUNE = "#0d9488"
COLOR_TARGET = "#dc2626"
COLOR_WARN = "#ea580c"


def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def load_jsonl(path: Path) -> list[dict]:
    return [
        json.loads(line)
        for line in path.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]


def compute_quality_metrics(run_name: str) -> dict[str, float]:
    summary = load_json(EVAL_DIR / run_name / "benchmark_summary.json")
    graded = load_jsonl(EVAL_DIR / run_name / "graded_results.jsonl")
    results = load_jsonl(EVAL_DIR / run_name / "full_eval_results.jsonl")

    recall_meta = summary["qa_suite_summary"]["recall_at_5"] * 100.0
    content_rows = [r for r in graded if r.get("category") != "question_image" and r.get("content_in_top5") is not None and r.get("recall_at_5") is not None]
    recall_content = (
        100.0 * sum(1 for r in content_rows if r["content_in_top5"]) / len(content_rows)
    )
    ans_rows = [r for r in graded if r.get("answer_correct") is not None]
    ans_pct = 100.0 * sum(1 for r in ans_rows if r["answer_correct"]) / len(ans_rows)

    cit_rows = [r for r in graded if r.get("citation_supported") is not None]
    cit_pct = 100.0 * sum(1 for r in cit_rows if r["citation_supported"]) / len(cit_rows)

    abs_rows = [r for r in graded if r.get("appropriate_abstention") is not None]
    abs_pct = 100.0 * sum(1 for r in abs_rows if r["appropriate_abstention"]) / len(abs_rows)

    qa_rows = [r for r in results if r.get("category") != "question_image"]
    pass1_pct = 100.0 * sum(1 for r in qa_rows if not r.get("citation_review_triggered")) / len(qa_rows)

    return {
        "recall_meta": recall_meta,
        "recall_content": recall_content,
        "answer_correct": ans_pct,
        "citation_supported": cit_pct,
        "abstention": abs_pct,
        "pass1_native": pass1_pct,
    }


def make_rag_quality_chart() -> None:
    v1 = compute_quality_metrics("baseline_before_p0_p1")
    v2 = compute_quality_metrics("after_p0_p1")

    labels = [
        "Recall@5\n(metadata)",
        "Recall@5\n(nội dung)",
        "Đúng nội dung\n(25 ca có đáp án)",
        "Trích dẫn hợp lệ\n(toàn bộ 30 ca)",
        "Từ chối đúng\n(5 ca ngoài phạm vi)",
        "Gắn nguồn lượt 1\n(28 ca QA)",
    ]
    keys = [
        "recall_meta",
        "recall_content",
        "answer_correct",
        "citation_supported",
        "abstention",
        "pass1_native",
    ]
    targets = [80.0, 80.0, 80.0, 90.0, 90.0, None]

    vals_v1 = [v1[k] for k in keys]
    vals_v2 = [v2[k] for k in keys]

    x = np.arange(len(labels))
    width = 0.35

    fig, ax = plt.subplots(figsize=(10.5, 5.2), dpi=300)
    bars1 = ax.bar(x - width / 2, vals_v1, width, label="Baseline v1 (Trước P0/P1)", color=COLOR_BASELINE, edgecolor="#64748b", linewidth=0.6)
    bars2 = ax.bar(x + width / 2, vals_v2, width, label="Pipeline v2 (Sau P0/P1)", color=COLOR_V2, edgecolor="#1d4ed8", linewidth=0.6)

    for idx, tgt in enumerate(targets):
        if tgt is not None:
            ax.plot(
                [idx - 0.44, idx + 0.44],
                [tgt, tgt],
                color=COLOR_TARGET,
                linestyle="--",
                linewidth=1.5,
                label="Mục tiêu nghiệm thu (docs/evaluation.md)" if idx == 0 else None,
            )

    for bar in bars1:
        h = bar.get_height()
        ax.annotate(
            f"{h:.1f}%",
            xy=(bar.get_x() + bar.get_width() / 2, h),
            xytext=(0, 3),
            textcoords="offset points",
            ha="center",
            va="bottom",
            fontsize=8.3,
            color="#334155",
        )
    for bar in bars2:
        h = bar.get_height()
        ax.annotate(
            f"{h:.1f}%",
            xy=(bar.get_x() + bar.get_width() / 2, h),
            xytext=(0, 3),
            textcoords="offset points",
            ha="center",
            va="bottom",
            fontsize=8.3,
            fontweight="bold",
            color="#1e3a8a",
        )

    ax.set_ylabel("Tỷ lệ đạt (%)")
    ax.set_title("Đối chứng chất lượng RAG trước và sau tối ưu hóa P0/P1 (30 ca chuẩn hóa)", pad=32)
    ax.set_xticks(x)
    ax.set_xticklabels(labels)
    ax.set_ylim(0, 112)
    ax.yaxis.grid(True, linestyle=":", color="#cbd5e1", alpha=0.8)
    ax.set_axisbelow(True)
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.legend(
        loc="lower center",
        bbox_to_anchor=(0.5, 1.01),
        ncol=3,
        frameon=True,
        facecolor="white",
        edgecolor="#e2e8f0",
        fontsize=8.8,
    )

    fig.tight_layout()
    fig.savefig(FIGURES_DIR / "chart-rag-quality.png", dpi=300)
    plt.close(fig)


def make_latency_chart() -> None:
    s_v1 = load_json(EVAL_DIR / "baseline_before_p0_p1" / "benchmark_summary.json")["qa_suite_summary"]
    s_v2 = load_json(EVAL_DIR / "after_p0_p1" / "benchmark_summary.json")["qa_suite_summary"]
    s_ft = load_json(EVAL_DIR / "finetuned_qwen35_4b_v2" / "benchmark_summary.json")["qa_suite_summary"]

    metric_labels = ["TTFT p50", "TTFT p95", "Gen p50", "Gen p95", "E2E p50", "E2E p95"]
    metric_keys = [
        "first_token_seconds_p50",
        "first_token_seconds_p95",
        "generation_seconds_p50",
        "generation_seconds_p95",
        "total_seconds_p50",
        "total_seconds_p95",
    ]
    m_v1 = [s_v1[k] for k in metric_keys]
    m_v2 = [s_v2[k] for k in metric_keys]
    m_ft = [s_ft[k] for k in metric_keys]

    cat_keys = [
        "concept_grounded",
        "exercise_tutor",
        "confusable_retrieval",
        "out_of_scope",
        "follow_up",
    ]
    cat_labels = [
        "Khái niệm\n(7 ca)",
        "Gia sư bài tập\n(7 ca)",
        "Truy xuất chéo\n(6 ca)",
        "Ngoài phạm vi\n(5 ca)",
        "Hỏi tiếp nối\n(3 ca)",
    ]
    c_v1 = [s_v1["by_category"][k]["total_seconds_p50"] for k in cat_keys]
    c_v2 = [s_v2["by_category"][k]["total_seconds_p50"] for k in cat_keys]
    c_ft = [s_ft["by_category"][k]["total_seconds_p50"] for k in cat_keys]

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(12.2, 5.0), dpi=300)
    w = 0.26

    x1 = np.arange(len(metric_labels))
    b11 = ax1.bar(x1 - w, m_v1, w, label="Baseline v1", color=COLOR_BASELINE)
    b12 = ax1.bar(x1, m_v2, w, label="Pipeline v2 (P0/P1)", color=COLOR_V2)
    b13 = ax1.bar(x1 + w, m_ft, w, label="SFT v2 (qwen3.5:4b-learnstep)", color=COLOR_FINETUNE)

    for bars, color in [(b11, "#334155"), (b12, "#1e3a8a"), (b13, "#115e59")]:
        for bar in bars:
            h = bar.get_height()
            ax1.annotate(
                f"{h:.1f}",
                xy=(bar.get_x() + bar.get_width() / 2, h),
                xytext=(0, 2),
                textcoords="offset points",
                ha="center",
                va="bottom",
                fontsize=7.3,
                color=color,
                rotation=0,
            )

    ax1.set_title("Độ trễ QA văn bản theo phân vị p50 và p95 (28 ca)")
    ax1.set_ylabel("Thời gian (giây)")
    ax1.set_xticks(x1)
    ax1.set_xticklabels(metric_labels)
    ax1.set_ylim(0, 94)
    ax1.yaxis.grid(True, linestyle=":", color="#cbd5e1", alpha=0.8)
    ax1.set_axisbelow(True)
    ax1.spines["top"].set_visible(False)
    ax1.spines["right"].set_visible(False)
    ax1.legend(loc="upper left", frameon=True, facecolor="white", edgecolor="#e2e8f0", fontsize=8.3)

    x2 = np.arange(len(cat_labels))
    b21 = ax2.bar(x2 - w, c_v1, w, label="Baseline v1", color=COLOR_BASELINE)
    b22 = ax2.bar(x2, c_v2, w, label="Pipeline v2 (P0/P1)", color=COLOR_V2)
    b23 = ax2.bar(x2 + w, c_ft, w, label="SFT v2 (qwen3.5:4b-learnstep)", color=COLOR_FINETUNE)

    for bars, color in [(b21, "#334155"), (b22, "#1e3a8a"), (b23, "#115e59")]:
        for bar in bars:
            h = bar.get_height()
            ax2.annotate(
                f"{h:.1f}",
                xy=(bar.get_x() + bar.get_width() / 2, h),
                xytext=(0, 2),
                textcoords="offset points",
                ha="center",
                va="bottom",
                fontsize=7.5,
                color=color,
            )

    ax2.set_title("Độ trễ đầu-cuối trung vị (E2E p50) theo nhóm câu hỏi")
    ax2.set_ylabel("Thời gian (giây)")
    ax2.set_xticks(x2)
    ax2.set_xticklabels(cat_labels)
    ax2.set_ylim(0, 35)
    ax2.yaxis.grid(True, linestyle=":", color="#cbd5e1", alpha=0.8)
    ax2.set_axisbelow(True)
    ax2.spines["top"].set_visible(False)
    ax2.spines["right"].set_visible(False)

    fig.tight_layout()
    fig.savefig(FIGURES_DIR / "chart-latency-compare.png", dpi=300)
    plt.close(fig)


def make_vram_chart() -> None:
    s_v2 = load_json(EVAL_DIR / "after_p0_p1" / "benchmark_summary.json")
    s_ft = load_json(EVAL_DIR / "finetuned_qwen35_4b_v2" / "benchmark_summary.json")

    vram_v2 = s_v2["gpu_vram"]
    peak_qi_v2 = max(
        c["vram_after_chat"]["memory_used_mib"]
        for c in s_v2["question_image_benchmark"]["cases"]
    )
    peak_ft = s_ft["gpu_vram"]["end_of_run"]["memory_used_mib"]
    total_mib = vram_v2["baseline"]["memory_total_mib"]

    stages = [
        "Nền hệ điều hành\n(Idle desktop)",
        "Sau nạp BGE-M3\n(689 MB resident)",
        "Nạp Qwen 3.5 4B gốc\n(ctx=7.168, Q4_K_M)",
        "Đỉnh luồng ảnh đề bài\n(v2, 0 lần swap BGE)",
        "Đỉnh Qwen 3.5 4B SFT\n(3.422 MB resident)",
    ]
    values = [
        vram_v2["baseline"]["memory_used_mib"],
        vram_v2["after_bge_m3_embed"]["memory_used_mib"],
        vram_v2["after_qwen35_chat_load"]["memory_used_mib"],
        peak_qi_v2,
        peak_ft,
    ]
    colors = ["#94a3b8", "#38bdf8", COLOR_V2, "#1d4ed8", COLOR_FINETUNE]

    fig, ax = plt.subplots(figsize=(9.5, 4.6), dpi=300)
    y = np.arange(len(stages))
    bars = ax.barh(y, values, height=0.56, color=colors, edgecolor="#334155", linewidth=0.5)

    ax.axvline(total_mib, color=COLOR_TARGET, linestyle="--", linewidth=1.8, label=f"Ngưỡng vật lý GPU: {total_mib:,} MiB (6 GiB)")

    for bar, val in zip(bars, values):
        pct = 100.0 * val / total_mib
        ax.annotate(
            f"{val:,} MiB ({pct:.1f}%)",
            xy=(val, bar.get_y() + bar.get_height() / 2),
            xytext=(6, 0),
            textcoords="offset points",
            ha="left",
            va="center",
            fontsize=8.6,
            fontweight="bold" if val > 5000 else "normal",
            color="#0f172a",
        )

    ax.set_yticks(y)
    ax.set_yticklabels(stages)
    ax.invert_yaxis()
    ax.set_xlabel("VRAM tiêu thụ thực đo qua nvidia-smi (MiB)")
    ax.set_title("Hồ sơ tiêu thụ VRAM trên NVIDIA GeForce RTX 3060 Laptop GPU (6.144 MiB)")
    ax.set_xlim(0, 7100)
    ax.xaxis.grid(True, linestyle=":", color="#cbd5e1", alpha=0.8)
    ax.set_axisbelow(True)
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.legend(loc="upper right", frameon=True, facecolor="white", edgecolor="#e2e8f0")

    fig.tight_layout()
    fig.savefig(FIGURES_DIR / "chart-vram-profile.png", dpi=300)
    plt.close(fig)


def main() -> None:
    FIGURES_DIR.mkdir(parents=True, exist_ok=True)
    make_rag_quality_chart()
    make_latency_chart()
    make_vram_chart()
    print("Generated 3 charts successfully in", FIGURES_DIR)


if __name__ == "__main__":
    main()
