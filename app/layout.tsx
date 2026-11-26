import type { Metadata, Viewport } from "next";
import "./globals.css";
import { WalletProvider } from "@/app/components/wallet-provider";

// Global SEO Metadata settings
// 全局搜索引擎优化 (SEO) 元数据设置
export const metadata: Metadata = {
  title: "Polymarket Portfolio Analyzer",
  description: "Analyze Polymarket positions, Hold APR, ROI, and rebalancing signals for any EVM wallet.",
};

export const viewport: Viewport = {
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f6f6f7" }, { media: "(prefers-color-scheme: dark)", color: "#101012" }],
  colorScheme: "light dark",
};

/**
 * Root layout component containing the main HTML layout and styling wrappers.
 * 全局根布局组件，提供首屏主题与字体平滑属性
 */
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: `(()=>{try{const t=localStorage.getItem("poly:dashboard:theme:v1");const theme=t==="light"||t==="dark"?t:matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.dataset.theme=theme;document.documentElement.classList.toggle("dark",theme==="dark");}catch{}})()` }} />
      </head>
      <body className="relative min-h-screen overflow-x-hidden antialiased">
        <a
          href="#main-content"
          className="fixed left-4 top-4 z-50 -translate-y-24 rounded-lg ui-button-primary px-4 py-3 text-sm font-semibold opacity-0 shadow-lg transition-transform focus:translate-y-0 focus:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          Skip to main content / 跳转到主要内容
        </a>
        <WalletProvider>{children}</WalletProvider>
      </body>
    </html>
  );
}
