-- CreateTable
CREATE TABLE "payment_button_accounts" (
    "id" SERIAL NOT NULL,
    "companyId" INTEGER NOT NULL,
    "programa" TEXT NOT NULL,
    "medio" TEXT NOT NULL,
    "accountId" INTEGER NOT NULL,

    CONSTRAINT "payment_button_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_button_accounts_companyId_programa_medio_key" ON "payment_button_accounts"("companyId", "programa", "medio");

-- AddForeignKey
ALTER TABLE "payment_button_accounts" ADD CONSTRAINT "payment_button_accounts_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "chart_of_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
