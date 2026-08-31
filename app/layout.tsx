import type { Metadata } from 'next';
import './globals.css';

const siteUrl = 'https://pokeyard-d1-manager.reltilucario.chatgpt.site';
const description = '面向 Cloudflare D1 的图形化与 SQL 数据库管理工具';

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: 'POKÉYARD DB',
  description,
  openGraph: {
    type: 'website',
    url: siteUrl,
    title: 'POKÉYARD DB',
    description,
    images: [{ url: `${siteUrl}/og.png`, width: 1200, height: 630, alt: 'POKÉYARD DB 怀旧数据库工作台' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'POKÉYARD DB',
    description,
    images: [`${siteUrl}/og.png`],
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
