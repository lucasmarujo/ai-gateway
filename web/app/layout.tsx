import type { Metadata } from "next";
import "@xyflow/react/dist/style.css";
import "./style.css";

export const metadata: Metadata = {
  title: "AI Gateway | Playground de inferência",
  description: "Converse com a Groq e acompanhe cada etapa da execução do gateway.",
  icons: `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/gateway-icon.webp`,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="pt-BR"><body>{children}</body></html>;
}
