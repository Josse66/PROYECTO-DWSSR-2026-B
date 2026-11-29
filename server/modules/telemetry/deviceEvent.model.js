import mongoose from 'mongoose';

// Bitácora de conexión: evidencia de las pruebas de desconexión y recuperación
const deviceEventSchema = new mongoose.Schema({
  deviceId: { type: String, required: true },
  ts: { type: Date, default: Date.now },
  // online | offline | perdida (huecos en seq) | reinicio (seq volvió a empezar)
  // broker-conectado | broker-desconectado (conexión del backend con Mosquitto)
  type: { type: String, required: true },
  detail: String,
});

deviceEventSchema.index({ ts: -1 });

export default mongoose.model('DeviceEvent', deviceEventSchema);
