import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { AuthProvider } from "@/lib/auth";
import { ToastProvider } from "@/components/ui/Toast";
import { ConfirmProvider } from "@/components/ui/ConfirmDialog";

// Fuentes guardadas en el proyecto (src/app/fonts, subconjunto latin de Google
// Fonts, licencia OFL): el build no depende de descargarlas de Google, que fallaba
// de forma intermitente en el servidor.
const firaSans = localFont({
  src: [
    { path: "./fonts/FiraSans-300.woff2", weight: "300", style: "normal" },
    { path: "./fonts/FiraSans-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/FiraSans-500.woff2", weight: "500", style: "normal" },
    { path: "./fonts/FiraSans-600.woff2", weight: "600", style: "normal" },
    { path: "./fonts/FiraSans-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-fira-sans",
  display: "swap",
});

const firaCode = localFont({
  src: "./fonts/FiraCode-variable.woff2",
  weight: "300 700",
  style: "normal",
  variable: "--font-fira-code",
  display: "swap",
});

export const metadata: Metadata = {
  title: "ERP Electrodomesticos",
  description: "Sistema de gestion modular",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className={`${firaSans.variable} ${firaCode.variable}`}>
      <body className="font-sans antialiased">
        <ToastProvider>
          <ConfirmProvider>
            <AuthProvider>{children}</AuthProvider>
          </ConfirmProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
