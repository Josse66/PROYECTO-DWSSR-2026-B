import mongoose from 'mongoose';

// Cada calibración crea una versión nueva; nunca se sobrescribe una anterior
const detectorConfigSchema = new mongoose.Schema(
  {
    version: { type: Number, required: true, unique: true },
    descripcion: String,
    umbral: mongoose.Schema.Types.Mixed,
    mad: mongoose.Schema.Types.Mixed,
    ewma: mongoose.Schema.Types.Mixed,
    arranque: Number,
    calibracion: mongoose.Schema.Types.Mixed,
    // corridas de entrenamiento y estadísticas usadas para calibrar
    origen: {
      runIds: [String],
      muestras: Number,
      estadisticas: mongoose.Schema.Types.Mixed,
    },
  },
  { timestamps: true },
);

export default mongoose.model('DetectorConfig', detectorConfigSchema);
