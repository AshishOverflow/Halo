import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Halo | Post-Quantum Peer-to-Peer File Transfer",
  description: "A simple, high-performance, post-quantum-secured peer-to-peer file transfer protocol and web application.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased min-h-screen flex flex-col justify-between">
        {children}
      </body>
    </html>
  );
}
