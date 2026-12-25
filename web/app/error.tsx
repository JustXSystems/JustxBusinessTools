"use client";

import { BosRoot, Button, Card } from "@/components/bos";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <BosRoot canvas skin="bos">
      <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: "32px 20px" }}>
        <Card style={{ width: "min(420px, 100%)", display: "grid", gap: 12 }}>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 650 }}>Something went wrong</h1>
          <p className="bos-text-muted" style={{ margin: 0, fontSize: 13 }}>
            {error.message || "Unexpected client error"}
          </p>
          {error.digest ? (
            <p className="bos-text-muted" style={{ margin: 0, fontSize: 12 }}>
              Ref: {error.digest}
            </p>
          ) : null}
          <div>
            <Button variant="primary" onClick={() => reset()}>
              Try again
            </Button>
          </div>
        </Card>
      </main>
    </BosRoot>
  );
}
