// Utilidades compartidas por los scripts de línea de comandos
import 'dotenv/config';
import mongoose from 'mongoose';

export async function conectarMongo() {
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/motor_monitor';
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  return mongoose;
}

export function leerCsv(texto) {
  const [encabezado, ...lineas] = texto.trim().split(/\r?\n/);
  const columnas = encabezado.split(',');
  return lineas.map((linea) => {
    const valores = linea.split(',');
    return Object.fromEntries(columnas.map((c, i) => [c, valores[i]]));
  });
}
