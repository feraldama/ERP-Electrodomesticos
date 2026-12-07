-- CreateTable
CREATE TABLE "cost_layers" (
    "id" SERIAL NOT NULL,
    "articleId" INTEGER NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cantidadInicial" DECIMAL(18,4) NOT NULL,
    "cantidadRestante" DECIMAL(18,4) NOT NULL,
    "costoUnitario" DECIMAL(18,4) NOT NULL,
    "origenTipo" TEXT NOT NULL,
    "origenId" INTEGER,

    CONSTRAINT "cost_layers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cost_layer_consumptions" (
    "id" SERIAL NOT NULL,
    "layerId" INTEGER NOT NULL,
    "articleId" INTEGER NOT NULL,
    "cantidad" DECIMAL(18,4) NOT NULL,
    "costoUnitario" DECIMAL(18,4) NOT NULL,
    "origenTipo" TEXT NOT NULL,
    "origenId" INTEGER,
    "revertido" BOOLEAN NOT NULL DEFAULT false,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cost_layer_consumptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cost_layers_articleId_fecha_id_idx" ON "cost_layers"("articleId", "fecha", "id");

-- CreateIndex
CREATE INDEX "cost_layers_origenTipo_origenId_idx" ON "cost_layers"("origenTipo", "origenId");

-- CreateIndex
CREATE INDEX "cost_layer_consumptions_origenTipo_origenId_idx" ON "cost_layer_consumptions"("origenTipo", "origenId");

-- CreateIndex
CREATE INDEX "cost_layer_consumptions_layerId_idx" ON "cost_layer_consumptions"("layerId");

-- AddForeignKey
ALTER TABLE "cost_layers" ADD CONSTRAINT "cost_layers_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "articles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_layer_consumptions" ADD CONSTRAINT "cost_layer_consumptions_layerId_fkey" FOREIGN KEY ("layerId") REFERENCES "cost_layers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Apertura FIFO (S10): cada articulo con existencia total positiva arranca con una
-- capa por esa cantidad al costo vigente (costoActual, que hasta ahora era el PMP).
INSERT INTO "cost_layers" ("articleId", "cantidadInicial", "cantidadRestante", "costoUnitario", "origenTipo")
SELECT s."articleId", SUM(s."cantidad"), SUM(s."cantidad"), a."costoActual", 'APERTURA'
  FROM "stock_by_warehouse" s
  JOIN "articles" a ON a."id" = s."articleId"
 GROUP BY s."articleId", a."costoActual"
HAVING SUM(s."cantidad") > 0;
