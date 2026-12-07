-- Costeo FIFO: renombra la consulta STKC030 (antes "Costo promedio con existencias").
UPDATE "programs" SET "nombre" = 'Costo FIFO con existencias' WHERE "codigo" = 'STKC030';
