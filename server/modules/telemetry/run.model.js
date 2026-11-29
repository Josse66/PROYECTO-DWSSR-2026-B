import mongoose from 'mongoose';

// Segmento etiquetado: intervalo en el que se aplicó la condición anómala
const segmentSchema = new mongoose.Schema({
  inicio: { type: Date, required: true },
  fin: { type: Date, required: true },
  condicion: { type: String, required: true },
});

const runSchema = new mongoose.Schema(
  {
    runId: { type: String, required: true, unique: true },
    deviceId: { type: String, required: true, index: true },
    // normal | valvula50 | valvula75 | entrada | pwm_bajo | otra
    condition: { type: String, required: true },
    label: { type: String, enum: ['normal', 'anomalo'], required: true },
    // Distingue la condición inducida a propósito de una anomalía observada o de una falla real
    origin: {
      type: String,
      enum: ['normal', 'inducida', 'observada', 'falla-real'],
      default: 'normal',
    },
    // Las corridas de entrenamiento solo sirven para calibrar; las de evaluación para medir
    split: { type: String, enum: ['entrenamiento', 'evaluacion'], default: 'evaluacion' },
    // real (ESP32) | simulada (simulador) | reproduccion (plan B con datos grabados)
    source: { type: String, enum: ['real', 'simulada', 'reproduccion'], default: 'real' },
    status: { type: String, enum: ['activa', 'finalizada'], default: 'activa', index: true },
    segments: [segmentSchema],
    // segmento marcado en vivo con "inicio de anomalía" que aún no tiene fin
    openSegment: { inicio: Date, condicion: String },
    configVersion: Number,
    notes: String,
    startedAt: { type: Date, default: Date.now },
    endedAt: Date,
  },
  { timestamps: true },
);

export default mongoose.model('Run', runSchema);
