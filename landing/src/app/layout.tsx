import type { Metadata } from "next";
// 自托管 Geist / Geist Mono（SIL OFL 1.1，见 src/fonts/OFL.txt），构建时不依赖 Google Fonts
import localFont from "next/font/local";
import "./globals.css";

const geistSans = localFont({
  src: "../fonts/Geist.woff2",
  variable: "--font-geist-sans",
  weight: "100 900",
});

const geistMono = localFont({
  src: "../fonts/GeistMono.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
});

export const metadata: Metadata = {
  title: "Every answer opens the source it came from.",
  description: "Research Chat — read every source, evaluate all research, check honestly.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // 宿主（Tern 的 WebView / 浏览器扩展）会在 hydration 前给 <html> 加 style（scrollbar-color 等）。
  // 那不是我们渲染的，所以只对 html 这一层关掉 hydration 警告，别让整页报错。
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
