"use client";

import Link from "next/link";

export function Brand({ workspace = false, onWorkspaceHome }: {
  workspace?: boolean;
  onWorkspaceHome?: () => void;
}) {
  return (
    <Link
      className="brand"
      href={workspace ? "/study" : "/"}
      prefetch={workspace ? false : undefined}
      aria-label={workspace ? "LearnStep - Tổng quan học tập" : "LearnStep - Trang chủ"}
      onClick={onWorkspaceHome ? (event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onWorkspaceHome();
      } : undefined}
    >
      LearnStep
      <span>{workspace ? "GÓC HỌC TẬP" : "HIỂU THÊM MỖI NGÀY"}</span>
    </Link>
  );
}
