import { listEvents, loadTask } from "@/lib/action-platform/coding-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string; taskId: string }> };

/** SSE stream of agent events. Polls the file-backed event log. */
export async function GET(request: Request, { params }: Params) {
  const { projectId, taskId } = await params;
  const task = await loadTask(taskId);
  if (!task || task.projectId !== projectId) {
    return new Response("Task not found", { status: 404 });
  }

  const url = new URL(request.url);
  let afterId = url.searchParams.get("after") ?? undefined;
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      };
      send({ type: "hello", taskId, status: task.status });

      let ticks = 0;
      while (ticks < 120) {
        if (request.signal.aborted) break;
        const events = await listEvents(taskId, afterId);
        for (const event of events) {
          send(event);
          afterId = event.id;
        }
        const latest = await loadTask(taskId);
        if (latest && ["completed", "failed", "cancelled"].includes(latest.status)) {
          send({ type: "terminal", status: latest.status, message: latest.message });
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 400));
        ticks += 1;
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
