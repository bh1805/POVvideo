import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "POV Video Ops",
  description:
    "Egocentric robotics video data collection, auto-QA, annotation, and payout operations.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-zinc-950 font-sans text-zinc-100">
        {children}
      </body>
    </html>
  );
}
