import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "lideranca-site",
    entrypoint,
    compatibilityDate: "2026-12-01",
    assets: {
      // A API e as páginas passam pelo Worker antes dos arquivos
      // estáticos: é o Worker que separa os dois endereços (v26) e
      // barra o /admin.html no endereço dos membros.
      runWorkerFirst: ["/api/*", "/health", "/admin.html", "/admin"],
    },
    env: {
      DB: bindings.d1({ name: "lideranca-db" }),
      // Fotos e áudios no R2 (10 GB/mês grátis, egress grátis).
      // Ativar o R2 pede um meio de pagamento na conta, mesmo no tier
      // gratuito. Se o André não quiser cadastrar cartão, remova esta
      // linha: o Worker passa a guardar os arquivos em partes no D1.
      ARQUIVOS: bindings.r2({ name: "lideranca-arquivos" }),
      ASSETS: bindings.assets(),
      // Senhas do painel admin (/admin.html), uma por perfil: Geral
      // (tudo), Secretária (só reembolsos) e Mídias (só NO FRONT).
      // Os valores são definidos fora do código, como secrets na
      // Cloudflare — nunca entram no repositório. Os três secrets
      // precisam existir antes do deploy, senão a build falha.
      ADMIN_PASSWORD: bindings.secret(),
      SECRETARIA_PASSWORD: bindings.secret(),
      MIDIAS_PASSWORD: bindings.secret(),
      // Dois endereços, um Worker só (v26): custom domains do MESMO
      // Worker na Cloudflare — lideranca.familiapenha.com.br (líderes +
      // painel admin; já ligado) e aplicativo.familiapenha.com.br
      // (membros; ligar como custom domain deste Worker na publicação
      // da v26 — a zona familiapenha.com.br já está na Cloudflare).
      PUBLIC_BASE_URL: bindings.text("https://lideranca.familiapenha.com.br"),
      APLICATIVO_BASE_URL: bindings.text("https://aplicativo.familiapenha.com.br"),
    },
  },
});
