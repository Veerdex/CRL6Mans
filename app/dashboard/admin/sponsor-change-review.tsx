"use client";

import { useState, useTransition } from "react";
import { approveSponsorChangeRequest, rejectSponsorChangeRequest } from "./sponsor-change-request-actions";

export function ChangeRequestReviewButtons({ requestId }: { requestId: string }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const run = (action: () => Promise<{ ok: true } | { ok: false; error: string }>) => {
    setError(null);
    startTransition(async () => {
      const res = await action();
      if (!res.ok) setError(res.error);
    });
  };

  return (
    <div className="space-y-2 border-t border-zinc-800 pt-4">
      {rejecting ? (
        <div className="space-y-2">
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
            rows={2}
            placeholder="Why it's being rejected (the sponsor sees this in their sponsor page)"
            className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-zinc-600"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={pending || !reason.trim()}
              onClick={() => run(() => rejectSponsorChangeRequest(requestId, reason))}
              className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-on-accent hover:bg-red-500 disabled:opacity-50"
            >
              {pending ? "Rejecting…" : "Reject"}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => setRejecting(false)}
              className="rounded-lg px-4 py-2 text-sm text-zinc-400 hover:text-white"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => approveSponsorChangeRequest(requestId))}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-on-accent hover:bg-emerald-500 disabled:opacity-50"
          >
            {pending ? "Applying…" : "Approve and apply"}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => setRejecting(true)}
            className="rounded-lg border border-zinc-700 px-4 py-2 text-sm text-zinc-300 hover:border-zinc-500 hover:text-white"
          >
            Reject…
          </button>
        </div>
      )}
      {error && <p className="text-sm text-red-400">{error}</p>}
    </div>
  );
}
