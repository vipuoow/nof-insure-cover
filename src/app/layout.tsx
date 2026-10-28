import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "보험 보장 확인",
  description: "보험 약관을 읽고 보장 여부를 근거와 함께 알려 드립니다",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
