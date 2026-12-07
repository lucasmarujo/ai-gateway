import type { Metadata } from "next";
import "./style.css";

export const metadata: Metadata = {
  title: "AI Gateway | Playground de inferência",
  description: "Converse com a Groq e acompanhe cada etapa da execução do gateway.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="pt-BR"><body>{children}</body></html>;
}
