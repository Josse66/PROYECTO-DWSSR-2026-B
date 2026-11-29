import mongoose from 'mongoose';

// Una alerta: desde que un detector declara anomalía hasta que vuelve a normal
const anomalyEventSchema = new mongoose.Schema({
  deviceId: { type: String, required: true },
  runId: { type: String, required: true },
  ts: { type: Date, required: true },
  endedAt: Date,
  algorithm: { type: String, required: true },
  params: mongoose.Schema.Types.Mixed,
  score: Number,
  maxScore: Number,
  variables: [String],
  measurementId: { type: mongoose.Schema.Types.ObjectId, ref: 'Measurement' },
});

anomalyEventSchema.index({ deviceId: 1, ts: -1 });
anomalyEventSchema.index({ runId: 1, ts: 1 });

export default mongoose.model('AnomalyEvent', anomalyEventSchema);
