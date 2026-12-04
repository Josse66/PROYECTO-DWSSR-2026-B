import mongoose from 'mongoose';

const { Schema } = mongoose;

const readingSchema = new Schema(
  { value: { type: Number, required: true }, unit: { type: String, required: true } },
  { _id: false },
);

// Resultado de cada detector para esta muestra (trazabilidad: qué algoritmo,
// con qué versión de configuración y qué decidió)
const detectionSchema = new Schema(
  {
    algorithm: { type: String, required: true },
    params: Schema.Types.Mixed,
    decision: { type: String, enum: ['normal', 'anomalia', 'sin-decision'], required: true },
    score: Number,
    variables: [String],
    isAnomaly: { type: Boolean, required: true },
  },
  { _id: false },
);

const measurementSchema = new Schema({
  deviceId: { type: String, required: true },
  runId: { type: String, required: true },
  seq: { type: Number, required: true },
  ts: { type: Date, required: true },
  // true si el dispositivo no mandó hora y se usó la del servidor
  tsServidor: { type: Boolean, default: false },
  readings: { type: Map, of: readingSchema, required: true },
  faults: [String],
  meta: {
    pwm: Number,
    n: Number,
    rssi: Number,
    via: String,
    fw: String,
    simulado: Boolean,
    reproduccion: Boolean,
  },
  detections: [detectionSchema],
  receivedAt: { type: Date, default: Date.now },
});

measurementSchema.index({ deviceId: 1, runId: 1, ts: 1 });
measurementSchema.index({ runId: 1, ts: 1 });

export default mongoose.model('Measurement', measurementSchema);
