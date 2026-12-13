"use client";

import Link from "next/link";
import { PlatformNav } from "@/components/action-platform/platform-nav";
import { DataPoolVerifiedQuery } from "@/components/action-platform/data-pool/DataPoolVerifiedQuery";

export function DataPoolExplorer() {
  return (
    <div className="flex min-h-dvh flex-col bg-zinc-50 text-zinc-900">
      <PlatformNav active="data" />
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Data Pool</h1>
          <p className="mt-1 text-sm text-zinc-500">
            업로드·그리드·ingest 파이프라인은{" "}
            <Link href="/platform/studio" className="text-violet-700 underline">
              Studio 데이터 작업장
            </Link>
            에서 사용합니다. 이 페이지는 검증된 사실 조회용입니다.
          </p>
        </div>
        <DataPoolVerifiedQuery />
      </main>
    </div>
  );
}
