import { trackOrder } from "@/lib/commerce";
import { handle, requireUser } from "@/lib/http";

export const maxDuration = 300;

// GET /api/orders/ORD-XXXX/events   Server-Sent Events: one message each time the status changes.
// The chat page listens to this to show live order tracking.
export const GET = handle<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const user = await requireUser(req);
  const orderId = (await params).id;
  await trackOrder(user, orderId); // 404 early if it is not this user's order

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let last = "";
      const deadline = Date.now() + 280_000;
      while (!req.signal.aborted && Date.now() < deadline) {
        const order = await trackOrder(user, orderId);
        if (order.status !== last) {
          last = order.status;
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(order)}\n\n`));
        }
        if (order.status === "DELIVERED" || order.status === "CANCELLED") break;
        await new Promise((r) => setTimeout(r, 2000));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" },
  });
});
