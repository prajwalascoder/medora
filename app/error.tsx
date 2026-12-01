"use client";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="standalone panel">
      <h1>Workspace unavailable</h1>
      <p>The database or application service could not be reached.</p>
      <button onClick={reset}>Try again</button>
    </main>
  );
}
