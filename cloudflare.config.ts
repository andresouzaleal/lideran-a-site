import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.js" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "lideranca-site",
    entrypoint,
    compatibilityDate: "2026-12-01",
    assets: {
      // A API passa pelo Worker antes dos arquivos estáticos.
      runWorkerFirst: ["/api/*", "/health"],
    },
    env: {
      DB: bindings.d1({ name: "lideranca-db" }),
      // Fotos e áudios no R2 (10 GB/mês grátis, egress grátis).
      // Ativar o R2 pede um meio de pagamento na conta, mesmo no tier
      // gratuito. Se o André não quiser cadastrar cartão, remova esta
      // linha: o Worker passa a guardar os arquivos em partes no D1.
      ARQUIVOS: bindings.r2({ name: "lideranca-arquivos" }),
      ASSETS: bindings.assets(),
      // Senha do painel admin (/admin.html). O valor é definido fora do
      // código, como secret na Cloudflare — nunca entra no repositório.
      ADMIN_PASSWORD: bindings.secret(),
      PUBLIC_BASE_URL: bindings.text("https://lideranca.familiapenha.com.br"),
    },
  },
});
