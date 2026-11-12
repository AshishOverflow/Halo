export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-8 text-center">
      <div className="max-w-2xl space-y-6">
        <div className="inline-flex items-center gap-2 px-3 py-1 text-xs font-semibold rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
          <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
          Post-Quantum Security Envelope Active
        </div>
        <h1 className="text-4xl sm:text-6xl font-extrabold tracking-tight bg-gradient-to-r from-white via-zinc-200 to-zinc-400 bg-clip-text text-transparent">
          Halo
        </h1>
        <p className="text-lg text-zinc-400">
          Peer-to-peer file transfer directly between browsers, secured with ML-KEM-768 and ML-DSA-65. Zero storage, zero intermediaries.
        </p>
      </div>
    </main>
  );
}
